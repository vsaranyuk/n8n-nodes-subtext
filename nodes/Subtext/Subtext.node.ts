import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

const BASE_URL = 'https://subtextapi.com/api/v1';
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

interface SubtextErrorPayload {
	error?: {
		code?: string;
		message?: string;
		status?: number;
		retryable?: boolean;
		request_id?: string;
		available_languages?: Array<{ code?: string; name?: string } | string>;
	};
}

interface ParsedSubtextError {
	message?: string;
	description?: string;
	code?: string;
	status?: number;
	retryable?: boolean;
	requestId?: string;
}

function parseSubtextError(error: unknown): ParsedSubtextError {
	if (!error || typeof error !== 'object') return {};
	const errObj = error as {
		response?: { body?: unknown; data?: unknown };
		cause?: { response?: { body?: unknown; data?: unknown } };
		context?: { data?: unknown };
		error?: unknown;
	};
	const rawBody =
		errObj.response?.body ??
		errObj.response?.data ??
		errObj.cause?.response?.body ??
		errObj.cause?.response?.data ??
		errObj.context?.data ??
		errObj.error;
	let parsed: SubtextErrorPayload | null = null;
	if (typeof rawBody === 'string') {
		try {
			parsed = JSON.parse(rawBody) as SubtextErrorPayload;
		} catch {
			return {};
		}
	} else if (rawBody && typeof rawBody === 'object') {
		parsed = rawBody as SubtextErrorPayload;
	}
	const detail = parsed?.error;
	if (!detail || (!detail.code && !detail.message)) return {};
	const codePrefix = detail.code ? `[${detail.code}] ` : '';
	const message = `${codePrefix}${detail.message ?? 'Subtext API request failed'}`;
	const parts: string[] = [];
	if (detail.code === 'timeout') {
		parts.push(
			'Retryable error. If the background fetch finishes, 1 credit is charged once and your retry is free.',
		);
	} else if (typeof detail.retryable === 'boolean') {
		parts.push(
			detail.retryable
				? 'Retryable error (0 credits charged).'
				: 'Non-retryable error (0 credits charged).',
		);
	}
	if (
		detail.code === 'language_not_available' &&
		Array.isArray(detail.available_languages) &&
		detail.available_languages.length > 0
	) {
		const codes = detail.available_languages
			.map((item) => (typeof item === 'string' ? item : item?.code))
			.filter(Boolean);
		if (codes.length > 0) {
			parts.push(`Available languages: ${codes.join(', ')}.`);
		}
	}
	if (detail.request_id) {
		parts.push(`Request ID: ${detail.request_id}`);
	}
	return {
		message,
		description: parts.length > 0 ? parts.join(' ') : undefined,
		code: detail.code,
		status: detail.status,
		retryable: detail.retryable,
		requestId: detail.request_id,
	};
}

export class Subtext implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Subtext',
		name: 'subtext',
		icon: { light: 'file:../../icons/subtext.svg', dark: 'file:../../icons/subtext.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle:
			'={{({"get":"Get transcript","listLanguages":"List languages","getMany":"Get comments","getBalance":"Get balance"})[$parameter["operation"]] || ($parameter["operation"] + ": " + $parameter["resource"])}}',
		description: 'Get YouTube transcripts, caption languages, and viewer comments via Subtext',
		defaults: {
			name: 'Subtext',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'subtextApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Account',
						value: 'account',
					},
					{
						name: 'Comment',
						value: 'comment',
					},
					{
						name: 'Transcript',
						value: 'transcript',
					},
				],
				default: 'transcript',
			},

			// Transcript operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['transcript'],
					},
				},
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Get captions for a public YouTube video (1 credit)',
						action: 'Get transcript',
					},
					{
						name: 'List Languages',
						value: 'listLanguages',
						description: 'List available caption languages and video metadata (0 credits)',
						action: 'List caption languages',
					},
				],
				default: 'get',
			},

			// Comment operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['comment'],
					},
				},
				options: [
					{
						name: 'Get Many',
						value: 'getMany',
						description:
							'Get a page of up to 100 public comments and optional replies for a YouTube video (1 credit per page, or 2 with replies)',
						action: 'Get comments',
					},
				],
				default: 'getMany',
			},

			// Account operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['account'],
					},
				},
				options: [
					{
						name: 'Get Balance',
						value: 'getBalance',
						description: 'Check remaining credits, plan, and rate limit (0 credits)',
						action: 'Get account balance',
					},
				],
				default: 'getBalance',
			},

			// Shared Video parameter (Transcript & Comment)
			{
				displayName: 'Video URL or ID',
				name: 'video',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://youtu.be/dQw4w9WgXcQ or dQw4w9WgXcQ',
				description:
					'Public YouTube URL (watch, Shorts, Live, youtu.be) or 11-character video ID',
				displayOptions: {
					show: {
						resource: ['transcript', 'comment'],
					},
				},
			},

			// Transcript: Get -> Format
			{
				displayName: 'Format',
				name: 'transcriptFormat',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['get'],
					},
				},
				options: [
					{
						name: 'JSON',
						value: 'json',
						description: 'Structured metadata and timed caption segments',
					},
					{
						name: 'Markdown',
						value: 'md',
						description: 'Heading, channel link, and paragraphs with clickable [m:ss] timestamps',
					},
					{
						name: 'Plain Text',
						value: 'text',
						description: 'Plain text paragraphs with optional [m:ss] timestamps',
					},
					{
						name: 'SRT',
						value: 'srt',
						description: 'SubRip subtitle format',
					},
					{
						name: 'WebVTT',
						value: 'vtt',
						description: 'Web Video Text Tracks subtitle format',
					},
				],
				default: 'json',
				description: 'Response format. Non-JSON formats are returned in the content field.',
			},

			// Transcript: Get -> Include Timestamps (shown only for Plain Text)
			{
				displayName: 'Include Timestamps',
				name: 'timestamps',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['get'],
						transcriptFormat: ['text'],
					},
				},
				description: 'Whether to prefix each paragraph with a [m:ss] timestamp',
			},

			// Transcript: Get -> Options
			{
				displayName: 'Options',
				name: 'transcriptOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcript'],
						operation: ['get'],
					},
				},
				options: [
					{
						displayName: 'End Time (Seconds)',
						name: 'end',
						type: 'number',
						typeOptions: { minValue: 0 },
						default: 0,
						description:
							'Inclusive end offset in seconds (must exceed Start Time). Leave at 0 to read to the end of the video.',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						placeholder: 'n8n-exec-123-dQw4w9WgXcQ',
						description:
							'Key (1 to 128 chars: letters, digits, _, ., :, -). Retries with the same key and parameters within 24 hours cost 0 credits.',
					},
					{
						displayName: 'Language',
						name: 'lang',
						type: 'string',
						default: '',
						placeholder: 'en',
						description:
							'Caption language code such as en or pt-BR (from List Languages). Uses the original audio language when empty.',
					},
					{
						displayName: 'Max Characters',
						name: 'maxChars',
						type: 'number',
						typeOptions: { minValue: 100, maxValue: 500000 },
						default: 15000,
						description: 'Character cap (100 to 500,000) to fit LLM context windows',
					},
					{
						displayName: 'Start Time (Seconds)',
						name: 'start',
						type: 'number',
						typeOptions: { minValue: 0 },
						default: 0,
						description: 'Inclusive start offset in seconds',
					},
					{
						displayName: 'Translate To',
						name: 'translate',
						type: 'string',
						default: '',
						placeholder: 'es',
						description:
							'Target language code for YouTube caption translation (best effort; YouTube may refuse)',
					},
				],
			},

			// Comment: Get Many -> Format
			{
				displayName: 'Format',
				name: 'commentFormat',
				type: 'options',
				displayOptions: {
					show: {
						resource: ['comment'],
						operation: ['getMany'],
					},
				},
				options: [
					{
						name: 'CSV',
						value: 'csv',
						description: 'UTF-8 CSV rows with header for Excel and spreadsheets',
					},
					{
						name: 'JSON',
						value: 'json',
						description: 'Structured threads, replies, like counts, and pagination cursors',
					},
					{
						name: 'Markdown',
						value: 'md',
						description: 'Markdown threads with author badges, likes, and replies',
					},
					{
						name: 'Plain Text',
						value: 'text',
						description: 'Plain text comment list',
					},
				],
				default: 'json',
				description: 'Response format. Non-JSON formats are returned in the content field.',
			},

			// Comment: Get Many -> Options
			{
				displayName: 'Options',
				name: 'commentOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['comment'],
						operation: ['getMany'],
					},
				},
				options: [
					{
						displayName: 'Cursor',
						name: 'cursor',
						type: 'string',
						default: '',
						placeholder: 'stxc_...',
						description:
							'Pagination token (next_cursor or replies_cursor) from a previous JSON response',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						placeholder: 'n8n-exec-123-comments',
						description:
							'Key (1 to 128 chars: letters, digits, _, ., :, -). Retries with the same key and parameters within 24 hours cost 0 credits.',
					},
					{
						displayName: 'Include Replies',
						name: 'includeReplies',
						type: 'boolean',
						default: false,
						description:
							'Whether to expand initial replies for up to 10 top threads on the page (costs 2 credits instead of 1)',
					},
					{
						displayName: 'Limit',
						name: 'limit',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 100 },
						default: 50,
						description: 'Max number of results to return',
					},
					{
						displayName: 'Max Characters',
						name: 'maxChars',
						type: 'number',
						typeOptions: { minValue: 100, maxValue: 500000 },
						default: 15000,
						description: 'Character cap (100 to 500,000) to fit LLM context windows',
					},
					{
						displayName: 'Search',
						name: 'search',
						type: 'string',
						default: '',
						placeholder: 'pricing',
						description:
							'Case-insensitive filter matched against comment text and author on the returned page (max 200 characters)',
					},
					{
						displayName: 'Sort',
						name: 'sort',
						type: 'options',
						options: [
							{
								name: 'Newest',
								value: 'newest',
							},
							{
								name: 'Top',
								value: 'top',
							},
						],
						default: 'top',
						description: 'Comment sort order',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'account' && operation === 'getBalance') {
					const response = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'subtextApi',
						{
							method: 'GET',
							url: `${BASE_URL}/account`,
							json: true,
						},
					)) as IDataObject;
					returnData.push({ json: response, pairedItem: { item: i } });
					continue;
				}

				const video = (this.getNodeParameter('video', i) as string).trim();
				if (!video) {
					throw new NodeOperationError(this.getNode(), 'Video URL or ID is required', {
						itemIndex: i,
					});
				}

				if (resource === 'transcript' && operation === 'listLanguages') {
					const response = (await this.helpers.httpRequestWithAuthentication.call(
						this,
						'subtextApi',
						{
							method: 'GET',
							url: `${BASE_URL}/languages`,
							qs: { video },
							json: true,
						},
					)) as IDataObject;
					returnData.push({ json: response, pairedItem: { item: i } });
					continue;
				}

				if (resource === 'transcript' && operation === 'get') {
					const format = this.getNodeParameter('transcriptFormat', i) as string;
					const timestamps =
						format === 'text' ? (this.getNodeParameter('timestamps', i, false) as boolean) : false;
					const opts = this.getNodeParameter('transcriptOptions', i, {}) as {
						lang?: string;
						translate?: string;
						start?: number;
						end?: number;
						maxChars?: number;
						idempotencyKey?: string;
					};

					const qs: IDataObject = { video, format };
					if (opts.lang && opts.lang.trim()) qs.lang = opts.lang.trim();
					if (opts.translate && opts.translate.trim()) qs.translate = opts.translate.trim();
					if (timestamps === true) qs.timestamps = 'true';

					if (typeof opts.start === 'number') {
						if (!Number.isFinite(opts.start) || opts.start < 0) {
							throw new NodeOperationError(
								this.getNode(),
								'Start Time (Seconds) must be 0 or greater',
								{ itemIndex: i },
							);
						}
						if (opts.start > 0) qs.start = opts.start;
					}
					if (typeof opts.end === 'number') {
						if (!Number.isFinite(opts.end) || opts.end < 0) {
							throw new NodeOperationError(
								this.getNode(),
								'End Time (Seconds) must be 0 or greater',
								{ itemIndex: i },
							);
						}
						if (opts.end > 0) {
							const startVal = typeof opts.start === 'number' ? opts.start : 0;
							if (opts.end <= startVal) {
								throw new NodeOperationError(
									this.getNode(),
									'End Time (Seconds) must be greater than Start Time (Seconds)',
									{ itemIndex: i },
								);
							}
							if (opts.start === 0) qs.start = 0;
							qs.end = opts.end;
						}
					}

					if (typeof opts.maxChars === 'number' && opts.maxChars !== 0) {
						if (!Number.isFinite(opts.maxChars) || opts.maxChars < 100 || opts.maxChars > 500000) {
							throw new NodeOperationError(
								this.getNode(),
								'Max Characters must be between 100 and 500,000',
								{ itemIndex: i },
							);
						}
						qs.max_chars = Math.trunc(opts.maxChars);
					}

					const headers: IDataObject = {};
					if (opts.idempotencyKey && opts.idempotencyKey.trim()) {
						const key = opts.idempotencyKey.trim();
						if (!IDEMPOTENCY_KEY_RE.test(key)) {
							throw new NodeOperationError(
								this.getNode(),
								'Idempotency Key must be 1 to 128 characters matching [A-Za-z0-9_.:-]',
								{ itemIndex: i },
							);
						}
						headers['Idempotency-Key'] = key;
					}

					const isJson = format === 'json';
					const requestOptions: IHttpRequestOptions = {
						method: 'GET',
						url: `${BASE_URL}/transcript`,
						qs,
						headers,
						json: isJson,
					};

					const response = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'subtextApi',
						requestOptions,
					);

					const out: IDataObject = isJson
						? (response as IDataObject)
						: {
								video,
								format,
								content: typeof response === 'string' ? response : JSON.stringify(response),
							};
					returnData.push({ json: out, pairedItem: { item: i } });
					continue;
				}

				if (resource === 'comment' && operation === 'getMany') {
					const format = this.getNodeParameter('commentFormat', i) as string;
					const opts = this.getNodeParameter('commentOptions', i, {}) as {
						sort?: string;
						limit?: number;
						cursor?: string;
						includeReplies?: boolean;
						search?: string;
						maxChars?: number;
						idempotencyKey?: string;
					};

					const qs: IDataObject = { video, format };
					if (opts.sort) qs.sort = opts.sort;
					if (typeof opts.limit === 'number') {
						if (!Number.isFinite(opts.limit) || opts.limit < 1 || opts.limit > 100) {
							throw new NodeOperationError(this.getNode(), 'Limit must be between 1 and 100', {
								itemIndex: i,
							});
						}
						qs.limit = Math.trunc(opts.limit);
					}
					if (opts.cursor && opts.cursor.trim()) qs.cursor = opts.cursor.trim();
					if (opts.includeReplies === true) qs.include_replies = 'true';
					if (opts.search && opts.search.trim()) {
						const search = opts.search.trim();
						if (search.length > 200) {
							throw new NodeOperationError(
								this.getNode(),
								'Search filter cannot exceed 200 characters',
								{ itemIndex: i },
							);
						}
						qs.search = search;
					}
					if (typeof opts.maxChars === 'number' && opts.maxChars !== 0) {
						if (!Number.isFinite(opts.maxChars) || opts.maxChars < 100 || opts.maxChars > 500000) {
							throw new NodeOperationError(
								this.getNode(),
								'Max Characters must be between 100 and 500,000',
								{ itemIndex: i },
							);
						}
						qs.max_chars = Math.trunc(opts.maxChars);
					}

					const headers: IDataObject = {};
					if (opts.idempotencyKey && opts.idempotencyKey.trim()) {
						const key = opts.idempotencyKey.trim();
						if (!IDEMPOTENCY_KEY_RE.test(key)) {
							throw new NodeOperationError(
								this.getNode(),
								'Idempotency Key must be 1 to 128 characters matching [A-Za-z0-9_.:-]',
								{ itemIndex: i },
							);
						}
						headers['Idempotency-Key'] = key;
					}

					const isJson = format === 'json';
					const response = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'subtextApi',
						{
							method: 'GET',
							url: `${BASE_URL}/comments`,
							qs,
							headers,
							json: isJson,
						},
					);

					const out: IDataObject = isJson
						? (response as IDataObject)
						: {
								video,
								format,
								content: typeof response === 'string' ? response : JSON.stringify(response),
							};
					returnData.push({ json: out, pairedItem: { item: i } });
					continue;
				}

				throw new NodeOperationError(
					this.getNode(),
					`Unsupported operation "${operation}" for resource "${resource}"`,
					{ itemIndex: i },
				);
			} catch (error) {
				const parsed = parseSubtextError(error);
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: parsed.message ?? (error instanceof Error ? error.message : String(error)),
							...(parsed.code ? { errorCode: parsed.code } : {}),
							...(typeof parsed.status === 'number' ? { statusCode: parsed.status } : {}),
							...(typeof parsed.retryable === 'boolean' ? { retryable: parsed.retryable } : {}),
							...(parsed.requestId ? { requestId: parsed.requestId } : {}),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error.message, { itemIndex: i });
				}
				throw new NodeApiError(
					this.getNode(),
					parsed.message
						? ({
								message: parsed.message,
								...(parsed.code ? { code: parsed.code } : {}),
								...(parsed.requestId ? { request_id: parsed.requestId } : {}),
							} as JsonObject)
						: (error as JsonObject),
					{
						itemIndex: i,
						message: parsed.message,
						description: parsed.description,
						httpCode: typeof parsed.status === 'number' ? String(parsed.status) : undefined,
					},
				);
			}
		}

		return [returnData];
	}
}
