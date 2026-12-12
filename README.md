# n8n-nodes-subtext

Community node for [Subtext](https://subtextapi.com) in [n8n](https://n8n.io). Fetch YouTube transcripts, list available caption languages, and read public viewer comments with replies inside workflows or AI Agent nodes.

Sets `usableAsTool: true`, so you can attach it directly to an n8n AI Agent node as a tool.

## Installation

In a self-hosted n8n instance, open **Settings > Community Nodes > Install** and enter:

```text
n8n-nodes-subtext
```

On n8n Cloud, if community nodes are unavailable on your workspace, you can call the same endpoints with n8n's built-in HTTP Request node. See the workflow JSON at [subtextapi.com/n8n-youtube-transcript](https://subtextapi.com/n8n-youtube-transcript).

## Credentials

1. Sign up at [subtextapi.com/account](https://subtextapi.com/account) to create an API key (starts with `stx_`). New accounts include 25 free credits with no credit card required.
2. In n8n, create a **Subtext API** credential and paste the key.
3. Click **Save**. n8n verifies the key against `GET /api/v1/account` (0 credits).

## Operations

| Resource | Operation | Endpoint | Credits | Notes |
| --- | --- | --- | --- | --- |
| Transcript | Get | `GET /api/v1/transcript` | 1 | Formats: `json`, `md`, `text` (optional `[m:ss]` timestamps), `srt`, `vtt`. Supports `lang`, `translate`, `start`/`end` slicing, `max_chars` (100 to 500,000), and `Idempotency-Key` (free retries with the same parameters for 24 hours). |
| Transcript | List Languages | `GET /api/v1/languages` | 0 | Returns available caption tracks, translation targets, title, and channel metadata. |
| Comment | Get Many | `GET /api/v1/comments` | 1 per page (2 with replies) | Formats: `json`, `md`, `text`, `csv`. Supports `top`/`newest` sort, `limit` (1 to 100 top-level comments), `cursor` pagination (pages or thread replies), `search` filter (up to 200 chars), `max_chars` (100 to 500,000), `include_replies` (up to 10 top threads per page), and `Idempotency-Key`. |
| Account | Get Balance | `GET /api/v1/account` | 0 | Returns remaining credits, current plan, rate limit per minute, and optional key spending cap. |

Refused requests (such as `no_captions`, `comments_disabled`, `language_not_available`, or `video_unavailable`) cost 0 credits. With **Continue On Fail** enabled, the node outputs `error`, `errorCode`, `statusCode`, `retryable`, and `requestId` so downstream nodes can branch on the error code.

## Output shape

- When **Format** is `json`, the node outputs the Subtext JSON response directly (`video_id`, `title`, and `segments` for transcripts; `threads` and `next_cursor` for comments; plus `truncated: true` if `max_chars` trimmed the output).
- When **Format** is `md`, `text`, `srt`, `vtt`, or `csv`, the node outputs `{ "video": "...", "format": "...", "content": "..." }` so downstream nodes can read `{{ $json.content }}`.

## Compatibility

- Requires Node.js 20.15+ and targets n8n nodes API v1.
- Zero external runtime dependencies.

## Resources

- [n8n setup guide & workflow JSON](https://subtextapi.com/n8n-youtube-transcript)
- [Subtext API documentation](https://subtextapi.com/api) ([Markdown](https://subtextapi.com/api.md) / [OpenAPI 3.1](https://subtextapi.com/api/openapi.json))
- [Remote MCP server & 5 Agent Skills](https://github.com/vsaranyuk/youtube-transcript-mcp)

## License

[MIT](LICENSE)
