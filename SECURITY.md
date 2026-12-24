# Security & Privacy Policy

## Local-First Guarantee

- **100% local by default**: `scarc scan`, `scarc compile`, `scarc diff`, `scarc doctor`, `scarc ui`, `scarc mcp`, and `scarc eval` execute locally on your machine with **zero network requests** unless you explicitly pass `--llm` with an API key.
- **No telemetry**: scarc does not phone home or upload session logs.
- **Git safety**: `.scarc/` and `.env` are excluded via `.gitignore` by default. Never commit API keys or raw session logs when opening issues or pull requests.

## Reporting a Vulnerability

If you discover a security issue (such as command injection in eval runners, path traversal in the local Studio server, or accidental secret leakage), please open a private security advisory on GitHub rather than posting exploit details publicly.
