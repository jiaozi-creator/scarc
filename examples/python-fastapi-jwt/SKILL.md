---
name: fastapi-jwt-dependency
description: "Enforce explicit algorithm whitelist and dependency injection in FastAPI JWT verification"
metadata:
  scarc_id: sk_ex_py_02
  category: bugfix
  status: verified
  confidence: 0.91
  updated_at: 2026-12-24T00:00:00.000Z
---

# fastapi-jwt-dependency

## When To Apply
- **Intent**: Validating bearer tokens or adding protected routes in FastAPI services
- **Keywords**: fastapi, jwt, auth, dependency, pyjwt
- **File Globs**: `backend/auth/**/*.py`, `backend/routes/**/*.py`

## Anti-Pattern (Avoid)
Calling `jwt.decode(token, SECRET)` without an explicit `algorithms=["HS256"]` allowlist or parsing `Authorization` headers manually inside route handlers.

## Verified Resolution
Inject `AuthService.verify_jwt_access_token` via `Depends(...)` and always pass `algorithms=[settings.jwt_algorithm]` with `options={"require": ["exp", "sub"]}`.

## Verification Command
```bash
pytest tests/test_auth_jwt.py -q
```

## Code Anchors (AST Verified)
- [symbol] `backend/auth/service.py#AuthService.verify_jwt_access_token` (`e71c92a4d01f38b6`)
- [dependency] `requirements.txt#fastapi` (`5f88d10c321b9a04`)
