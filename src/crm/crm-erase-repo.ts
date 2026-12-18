/**
 * Apaga o que o Funil, o Follow-up e o Tráfego guardam de um negócio excluído de vez. As etapas
 * saem por último: antes, as conversas deixam de apontar para elas.
 */
export function eraseCrmBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM conversation_tags WHERE tenant_id=?1',
    'DELETE FROM conversation_conversions WHERE tenant_id=?1',
    'DELETE FROM conversation_attributions WHERE tenant_id=?1',
    'DELETE FROM followup_jobs WHERE tenant_id=?1',
    'DELETE FROM followup_rules WHERE tenant_id=?1',
    'DELETE FROM integration_deliveries WHERE tenant_id=?1',
    'DELETE FROM workspace_webhooks WHERE tenant_id=?1',
    'DELETE FROM connection_tracking_configs WHERE tenant_id=?1',
    'DELETE FROM workspace_tracking_configs WHERE tenant_id=?1',
    'DELETE FROM crm_tags WHERE tenant_id=?1',
    'UPDATE conversations SET crm_stage_id=NULL WHERE tenant_id=?1 AND crm_stage_id IS NOT NULL',
    'DELETE FROM crm_stages WHERE tenant_id=?1',
    'DELETE FROM crm_settings WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
