import type { WhatsAppAccount } from '../../shared/types';

export type WhatsAppHealthConnection = Pick<
  WhatsAppAccount,
  'tenant_id' | 'phone_number_id' | 'access_token_enc'
>;
export type WhatsAppHealthSignal =
  | 'connected'
  | 'inbound'
  | 'disconnected'
  | 'transient'
  | 'configuration';

export async function updateTenantWhatsAppHealth(
  db: D1Database,
  connection: WhatsAppHealthConnection,
  signal: WhatsAppHealthSignal,
  now: string,
  reason?: string,
): Promise<boolean> {
  // Só a conexão atual (mesmo número e mesmo token) de um negócio ativo recebe o sinal.
  const current = `channel='whatsapp' AND status='connected'
    AND external_account_id=?2 AND access_token_enc IS ?3
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1)`;
  const timestamp = 'AND (health_updated_at IS NULL OR health_updated_at<=?4)';
  const sql =
    signal === 'connected' || signal === 'inbound'
      ? `UPDATE channel_accounts SET health_status='connected',health_error=NULL,health_failures=0,
          alert_sent_at=NULL,health_updated_at=?4 WHERE tenant_id=?1 AND ${current} ${timestamp}
          AND ${
            signal === 'inbound'
              ? "health_status='unknown' AND access_token_enc IS NOT NULL"
              : "(health_status<>'connected' OR health_failures>0)"
          }`
      : signal === 'transient'
        ? `UPDATE channel_accounts SET health_failures=health_failures+1,
            health_status=CASE WHEN health_failures>=2 THEN 'error' ELSE health_status END,
            health_error=CASE WHEN health_failures>=2 THEN ?5 ELSE health_error END,
            health_updated_at=CASE WHEN health_failures>=2 THEN ?4 ELSE health_updated_at END
            WHERE tenant_id=?1 AND ${current} ${timestamp} AND health_status<>'disconnected' AND health_failures<3`
        : `UPDATE channel_accounts SET health_status='${signal === 'configuration' ? 'error' : 'disconnected'}',
            health_error=?5,health_updated_at=?4,health_failures=0,alert_sent_at=NULL
            WHERE tenant_id=?1 AND ${current} ${timestamp} AND ${
              signal === 'configuration'
                ? "health_status<>'disconnected' AND (health_status<>'error' OR health_error IS NOT ?5)"
                : "(health_status<>'disconnected' OR health_error IS NULL)"
            }`;
  const statement = db.prepare(sql);
  const args = [
    connection.tenant_id,
    connection.phone_number_id,
    connection.access_token_enc ?? null,
    now,
  ];
  const result = await (sql.includes('?5')
    ? statement.bind(...args, reason)
    : statement.bind(...args)
  ).run();
  return Boolean(result.meta.changes);
}
