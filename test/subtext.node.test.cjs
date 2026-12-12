const assert = require('node:assert/strict');
const test = require('node:test');
const { NodeApiError } = require('n8n-workflow');
const { Subtext } = require('../dist/nodes/Subtext/Subtext.node.js');
const { SubtextApi } = require('../dist/credentials/SubtextApi.credentials.js');

function createContext({ params, response, error, continueOnFail = false }) {
	const calls = [];
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNode: () => ({ name: 'Subtext', type: 'n8n-nodes-subtext.subtext', typeVersion: 1 }),
		getNodeParameter: (name, _index, fallback) => {
			if (Object.prototype.hasOwnProperty.call(params, name)) {
				return params[name];
			}
			return fallback;
		},
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async function (credName, options) {
				calls.push({ credName, options });
				if (error) throw error;
				return response;
			},
		},
	};
	return { ctx, calls };
}

test('SubtextApi credentials trim API key and test /api/v1/account with Bearer auth', () => {
	const creds = new SubtextApi();
	assert.equal(creds.name, 'subtextApi');
	assert.equal(creds.authenticate.type, 'generic');
	assert.equal(
		creds.authenticate.properties.headers.Authorization,
		'=Bearer {{$credentials?.apiKey?.trim()}}',
	);
	assert.equal(creds.test.request.baseURL, 'https://subtextapi.com');
	assert.equal(creds.test.request.url, '/api/v1/account');
	assert.equal(creds.test.request.method, 'GET');
});

test('Subtext node metadata enables AI Agent usableAsTool and valid defaults', () => {
	const node = new Subtext();
	assert.equal(node.description.usableAsTool, true);
	assert.equal(node.description.name, 'subtext');
	assert.equal(node.description.credentials[0].name, 'subtextApi');

	for (const propName of ['transcriptOptions', 'commentOptions']) {
		const prop = node.description.properties.find((p) => p.name === propName);
		const maxChars = prop.options.find((o) => o.name === 'maxChars');
		assert.ok(maxChars.default >= 100 && maxChars.default <= 500000);
	}

	const tsProp = node.description.properties.find((p) => p.name === 'timestamps');
	assert.deepEqual(tsProp.displayOptions.show.transcriptFormat, ['text']);
});

test('Transcript: Get (JSON) forwards slicing, max_chars, and Idempotency-Key', async () => {
	const node = new Subtext();
	const mockResponse = {
		video_id: 'dQw4w9WgXcQ',
		segments: [{ start: 0, duration: 3, text: 'Hello' }],
	};
	const { ctx, calls } = createContext({
		params: {
			resource: 'transcript',
			operation: 'get',
			video: ' https://youtu.be/dQw4w9WgXcQ ',
			transcriptFormat: 'json',
			timestamps: true,
			transcriptOptions: {
				lang: 'en',
				start: 0,
				end: 300,
				maxChars: 15000,
				idempotencyKey: 'n8n-exec-42',
			},
		},
		response: mockResponse,
	});

	const [items] = await node.execute.call(ctx);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].credName, 'subtextApi');
	assert.equal(calls[0].options.url, 'https://subtextapi.com/api/v1/transcript');
	assert.deepEqual(calls[0].options.qs, {
		video: 'https://youtu.be/dQw4w9WgXcQ',
		format: 'json',
		lang: 'en',
		start: 0,
		end: 300,
		max_chars: 15000,
	});
	assert.deepEqual(calls[0].options.headers, { 'Idempotency-Key': 'n8n-exec-42' });
	assert.equal(calls[0].options.json, true);
	assert.deepEqual(items[0].json, mockResponse);
});

test('Transcript: Get (Plain Text) sends timestamps=true and wraps response in content', async () => {
	const node = new Subtext();
	const { ctx, calls } = createContext({
		params: {
			resource: 'transcript',
			operation: 'get',
			video: 'dQw4w9WgXcQ',
			transcriptFormat: 'text',
			timestamps: true,
			transcriptOptions: {},
		},
		response: '[0:00] Clean transcript text.',
	});

	const [items] = await node.execute.call(ctx);
	assert.equal(calls[0].options.json, false);
	assert.equal(calls[0].options.qs.timestamps, 'true');
	assert.deepEqual(items[0].json, {
		video: 'dQw4w9WgXcQ',
		format: 'text',
		content: '[0:00] Clean transcript text.',
	});
});

test('Transcript: List Languages calls /api/v1/languages', async () => {
	const node = new Subtext();
	const payload = {
		video_id: 'dQw4w9WgXcQ',
		default_language: 'en',
		languages: [{ code: 'en', name: 'English' }],
	};
	const { ctx, calls } = createContext({
		params: {
			resource: 'transcript',
			operation: 'listLanguages',
			video: 'dQw4w9WgXcQ',
		},
		response: payload,
	});

	const [items] = await node.execute.call(ctx);
	assert.equal(calls[0].options.url, 'https://subtextapi.com/api/v1/languages');
	assert.deepEqual(calls[0].options.qs, { video: 'dQw4w9WgXcQ' });
	assert.deepEqual(items[0].json, payload);
});

test('Comment: Get Many forwards options including Idempotency-Key and wraps Markdown', async () => {
	const node = new Subtext();
	const { ctx, calls } = createContext({
		params: {
			resource: 'comment',
			operation: 'getMany',
			video: 'TitZV6k8zfA',
			commentFormat: 'md',
			commentOptions: {
				sort: 'newest',
				limit: 50,
				includeReplies: true,
				search: 'battery',
				cursor: 'stxc_abc123',
				maxChars: 20000,
				idempotencyKey: 'n8n-comments-1',
			},
		},
		response: '# Comments\n\n- Great battery test',
	});

	const [items] = await node.execute.call(ctx);
	assert.equal(calls[0].options.url, 'https://subtextapi.com/api/v1/comments');
	assert.deepEqual(calls[0].options.qs, {
		video: 'TitZV6k8zfA',
		format: 'md',
		sort: 'newest',
		limit: 50,
		include_replies: 'true',
		search: 'battery',
		cursor: 'stxc_abc123',
		max_chars: 20000,
	});
	assert.deepEqual(calls[0].options.headers, { 'Idempotency-Key': 'n8n-comments-1' });
	assert.equal(items[0].json.content, '# Comments\n\n- Great battery test');
});

test('Account: Get Balance calls /api/v1/account with zero extra params', async () => {
	const node = new Subtext();
	const payload = { credits_remaining: 25, plan: 'free', rate_limit_per_minute: 60 };
	const { ctx, calls } = createContext({
		params: {
			resource: 'account',
			operation: 'getBalance',
		},
		response: payload,
	});

	const [items] = await node.execute.call(ctx);
	assert.equal(calls[0].options.url, 'https://subtextapi.com/api/v1/account');
	assert.deepEqual(items[0].json, payload);
});

test('Validation rejects negative numbers, NaN, invalid end <= start, and bad Idempotency-Key', async () => {
	const node = new Subtext();
	const cases = [
		{
			params: {
				resource: 'transcript',
				operation: 'get',
				video: 'dQw4w9WgXcQ',
				transcriptFormat: 'json',
				transcriptOptions: { start: 120, end: 60 },
			},
			pattern: /End Time.*greater than Start Time/,
		},
		{
			params: {
				resource: 'transcript',
				operation: 'get',
				video: 'dQw4w9WgXcQ',
				transcriptFormat: 'json',
				transcriptOptions: { start: -5 },
			},
			pattern: /Start Time.*0 or greater/,
		},
		{
			params: {
				resource: 'transcript',
				operation: 'get',
				video: 'dQw4w9WgXcQ',
				transcriptFormat: 'json',
				transcriptOptions: { maxChars: -100 },
			},
			pattern: /Max Characters/,
		},
		{
			params: {
				resource: 'comment',
				operation: 'getMany',
				video: 'dQw4w9WgXcQ',
				commentFormat: 'json',
				commentOptions: { limit: Number.NaN },
			},
			pattern: /Limit must be between 1 and 100/,
		},
		{
			params: {
				resource: 'transcript',
				operation: 'get',
				video: 'dQw4w9WgXcQ',
				transcriptFormat: 'json',
				transcriptOptions: { idempotencyKey: 'bad key with spaces!' },
			},
			pattern: /Idempotency Key/,
		},
	];

	for (const { params, pattern } of cases) {
		const { ctx, calls } = createContext({ params, response: {} });
		await assert.rejects(() => node.execute.call(ctx), pattern);
		assert.equal(calls.length, 0);
	}
});

test('Structured Subtext errors preserve code/status/retryable/requestId in continueOnFail mode', async () => {
	const node = new Subtext();
	const { ctx } = createContext({
		params: {
			resource: 'transcript',
			operation: 'get',
			video: 'dQw4w9WgXcQ',
			transcriptFormat: 'json',
			transcriptOptions: {},
		},
		continueOnFail: true,
		error: {
			response: {
				data: {
					error: {
						code: 'no_captions',
						message: 'This video has no captions available.',
						status: 404,
						retryable: false,
						request_id: 'req_123',
					},
				},
			},
		},
	});

	const [items] = await node.execute.call(ctx);
	assert.deepEqual(items[0].json, {
		error: '[no_captions] This video has no captions available.',
		errorCode: 'no_captions',
		statusCode: 404,
		retryable: false,
		requestId: 'req_123',
	});
});

test('Structured Subtext errors enrich NodeApiError even when axios throws NodeApiError (incl. 504 timeout)', async () => {
	const node = new Subtext();
	const upstreamErr = new NodeApiError(
		{ name: 'Subtext', type: 'n8n-nodes-subtext.subtext', typeVersion: 1 },
		{
			error: {
				code: 'timeout',
				message: 'Transcript is still being fetched.',
				status: 504,
				retryable: true,
				request_id: 'req_504',
			},
		},
	);
	upstreamErr.cause = {
		response: {
			data: {
				error: {
					code: 'timeout',
					message: 'Transcript is still being fetched.',
					status: 504,
					retryable: true,
					request_id: 'req_504',
				},
			},
		},
	};
	const { ctx } = createContext({
		params: {
			resource: 'transcript',
			operation: 'get',
			video: 'dQw4w9WgXcQ',
			transcriptFormat: 'json',
			transcriptOptions: {},
		},
		error: upstreamErr,
	});

	await assert.rejects(
		() => node.execute.call(ctx),
		(err) => {
			assert.ok(err instanceof NodeApiError);
			assert.match(err.message, /\[timeout\] Transcript is still being fetched\./);
			assert.match(err.description ?? '', /background fetch finishes/);
			assert.doesNotMatch(err.description ?? '', /0 credits charged/);
			return true;
		},
	);
});
