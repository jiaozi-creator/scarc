---
name: spring-pgvector-acl-pushdown
description: "Push tenant_id and ACL filters into SQL before pgvector HNSW top-K ranking"
metadata:
  scarc_id: sk_ex_java_03
  category: architecture
  status: verified
  confidence: 0.95
  updated_at: 2026-12-24T00:00:00.000Z
---

# spring-pgvector-acl-pushdown

## When To Apply
- **Intent**: Querying multi-tenant embeddings with pgvector HNSW indexes in Spring Boot / MyBatis-Plus
- **Keywords**: pgvector, postgres, acl, hnsw, spring, tenant
- **File Globs**: `backend/src/main/java/**/retrieval/**/*.java`

## Anti-Pattern (Avoid)
Fetching global `ORDER BY embedding <=> ? LIMIT 20` vectors first and filtering `tenantId` / document ACLs in Java memory—this leaks recall budget and causes empty results for smaller tenants.

## Verified Resolution
Push `WHERE tenant_id = #{tenantId} AND kb_id = ANY(#{allowedKbIds})` directly into the SQL query and execute `SET LOCAL hnsw.iterative_scan = strict_order;` inside the read transaction on pgvector 0.8+.

## Verification Command
```bash
mvn test -Dtest=TenantAclVectorSearchTest
```

## Code Anchors (AST Verified)
- [symbol] `backend/src/main/java/com/app/retrieval/VectorSearchService.searchChunks` (`4b2e88a9c102f77d`)
- [dependency] `pom.xml#spring-boot-starter-web` (`1d0c7e55a9304f12`)
