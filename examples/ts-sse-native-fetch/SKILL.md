---
name: sse-native-fetch
description: "Use native fetch + ReadableStream instead of Axios for SSE streaming endpoints in frontend/src/api/**"
metadata:
  scarc_id: sk_ex_ts_01
  category: tooling
  status: verified
  confidence: 0.94
  updated_at: 2026-12-24T00:00:00.000Z
---

# sse-native-fetch

## When To Apply
- **Intent**: Streaming LLM responses or Server-Sent Events (SSE) from backend APIs in the browser
- **Keywords**: sse, fetch, stream, axios, react
- **File Globs**: `frontend/src/api/**/*.ts`, `frontend/src/hooks/**/*.ts`

## Anti-Pattern (Avoid)
Using `axios` with `responseType: 'stream'` in browser bundles. Axios buffers the full HTTP response in XHR, causing multi-second TTFT stalls and breaking incremental token rendering.

## Verified Resolution
Always use native `fetch()` with `response.body.getReader()` and `TextDecoder` to parse `event: citations` / `event: delta` / `event: done` SSE frames incrementally, and pass an `AbortController` signal for clean cancellation on component unmount.

## Verification Command
```bash
pnpm --filter frontend test -- stream.test.ts
```

## Code Anchors (AST Verified)
- [symbol] `frontend/src/api/stream.ts#streamChatCompletion` (`9c1f4a20b81e3d11`)
- [dependency] `package.json#react` (`a4d91c0f82b511e2`)
