import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class SubtextApi implements ICredentialType {
	name = 'subtextApi';

	displayName = 'Subtext API';

	icon: Icon = { light: 'file:../icons/subtext.svg', dark: 'file:../icons/subtext.dark.svg' };

	documentationUrl = 'https://subtextapi.com/api#auth';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'stx_...',
			description:
				'Your Subtext API key (starts with stx_). Create a free key with 25 credits at <a href="https://subtextapi.com/account" target="_blank">subtextapi.com/account</a>.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials?.apiKey?.trim()}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://subtextapi.com',
			url: '/api/v1/account',
			method: 'GET',
		},
	};
}
