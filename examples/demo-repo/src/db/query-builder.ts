export interface TenantQuery {
  tenantId: string;
  sql: string;
  params: unknown[];
}

export function buildPoolQuery(tenantId: string, kbIds: string[]): TenantQuery {
  if (!tenantId) {
    throw new Error('tenantId is required for isolated queries');
  }
  return {
    tenantId,
    sql: 'SELECT id, content FROM doc_chunks WHERE tenant_id = $1 AND kb_id = ANY($2)',
    params: [tenantId, kbIds],
  };
}
