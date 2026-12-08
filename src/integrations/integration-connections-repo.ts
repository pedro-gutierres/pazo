// `integration_connections`: a ligação de um negócio (ou de uma pessoa dele) com um serviço.
// Os tokens só passam por aqui já criptografados (enc:v1).
import type { ConnectionStatus, IntegrationProvider } from './integrations-contract';

export interface IntegrationConnectionRow {
  id: number;
  tenant_id: string;
  provider: IntegrationProvider;
  person_id: number | null;
  external_account_id: string;
  display_label: string | null;
  status: ConnectionStatus;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  token_expires_at: number | null;
  token_version: number;
  scopes: string | null;
  settings_json: string;
  last_ok_at: number | null;
  last_error_code: string | null;
  connected_by: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConnectionTokensInput {
  accessTokenEnc: string | null;
  refreshTokenEnc: string | null;
  tokenExpiresAt: number | null;
  scopes: string | null;
}

export interface SaveConnectionInput extends ConnectionTokensInput {
  tenantId: string;
  provider: IntegrationProvider;
  personId: number | null;
  externalAccountId: string;
  displayLabel: string | null;
  connectedBy: number | null;
}

export function getIntegrationConnection(db: D1Database, tenantId: string, id: number) {
  return db
    .prepare('SELECT * FROM integration_connections WHERE id=?1 AND tenant_id=?2')
    .bind(id, tenantId)
    .first<IntegrationConnectionRow>();
}

export function findIntegrationConnection(
  db: D1Database,
  tenantId: string,
  provider: IntegrationProvider,
  personId: number | null,
) {
  return db
    .prepare(`SELECT * FROM integration_connections
      WHERE tenant_id=?1 AND provider=?2 AND person_id IS ?3`)
    .bind(tenantId, provider, personId)
    .first<IntegrationConnectionRow>();
}

/**
 * Ligações ativas de uma conta do serviço (o aviso diz só a conta). Em geral uma; a mesma conta
 * do Mercado Pago pode estar ligada a mais de um negócio do mesmo dono.
 */
export async function connectionsForExternalAccount(
  db: D1Database,
  provider: IntegrationProvider,
  externalAccountId: string,
) {
  const { results } = await db
    .prepare(
      `SELECT * FROM integration_connections
      WHERE provider=?1 AND external_account_id=?2 AND status='connected'
      ORDER BY id LIMIT 20`,
    )
    .bind(provider, externalAccountId)
    .all<IntegrationConnectionRow>();
  return results;
}

/** Ajustes da ligação (JSON pequeno, validado por quem chama). */
export async function saveIntegrationSettings(
  db: D1Database,
  tenantId: string,
  id: number,
  settingsJson: string,
  now: number,
) {
  const result = await db
    .prepare(
      `UPDATE integration_connections SET settings_json=?3, updated_at=?4
      WHERE id=?1 AND tenant_id=?2`,
    )
    .bind(id, tenantId, settingsJson, now)
    .run();
  return result.meta.changes === 1;
}

/** Todas as ligações do negócio (uma por serviço e dono: o total é pequeno e fixo). */
export async function listIntegrationConnections(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(`SELECT * FROM integration_connections WHERE tenant_id=?1
      ORDER BY provider, person_id IS NOT NULL, person_id`)
    .bind(tenantId)
    .all<IntegrationConnectionRow>();
  return results;
}

/**
 * Peças de gravação da ligação (atualiza a existente ou cria). Vão num mesmo lote: a
 * atualização e a criação condicional nunca deixam duas ligações para o mesmo dono.
 */
export function saveIntegrationConnectionStatements(
  db: D1Database,
  input: SaveConnectionInput,
  now: number,
) {
  return [
    db
      .prepare(`UPDATE integration_connections SET external_account_id=?4,display_label=?5,
        status='connected',access_token_enc=?6,refresh_token_enc=?7,token_expires_at=?8,
        token_version=token_version+1,scopes=?9,last_ok_at=?10,last_error_code=NULL,
        connected_by=?11,updated_at=?10
        WHERE tenant_id=?1 AND provider=?2 AND person_id IS ?3`)
      .bind(
        input.tenantId,
        input.provider,
        input.personId,
        input.externalAccountId,
        input.displayLabel,
        input.accessTokenEnc,
        input.refreshTokenEnc,
        input.tokenExpiresAt,
        input.scopes,
        now,
        input.connectedBy,
      ),
    db
      .prepare(`INSERT INTO integration_connections(tenant_id,provider,person_id,
        external_account_id,display_label,status,access_token_enc,refresh_token_enc,
        token_expires_at,scopes,last_ok_at,connected_by,created_at,updated_at)
        SELECT ?1,?2,?3,?4,?5,'connected',?6,?7,?8,?9,?10,?11,?10,?10
        WHERE NOT EXISTS (SELECT 1 FROM integration_connections
          WHERE tenant_id=?1 AND provider=?2 AND person_id IS ?3)`)
      .bind(
        input.tenantId,
        input.provider,
        input.personId,
        input.externalAccountId,
        input.displayLabel,
        input.accessTokenEnc,
        input.refreshTokenEnc,
        input.tokenExpiresAt,
        input.scopes,
        now,
        input.connectedBy,
      ),
  ];
}

/** Grava a ligação junto com outras peças do mesmo lote (ex.: limpar o login pendente). */
export async function saveIntegrationConnection(
  db: D1Database,
  input: SaveConnectionInput,
  now: number,
  together: D1PreparedStatement[] = [],
) {
  await db.batch([...saveIntegrationConnectionStatements(db, input, now), ...together]);
}

/**
 * Troca os tokens só se ninguém renovou antes (`token_version`). Devolve `false` para quem
 * perdeu a corrida: ele relê a ligação e usa o token já renovado.
 */
export async function replaceIntegrationTokens(
  db: D1Database,
  connection: Pick<IntegrationConnectionRow, 'id' | 'tenant_id' | 'token_version'>,
  tokens: ConnectionTokensInput,
  now: number,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE integration_connections SET access_token_enc=?4,refresh_token_enc=?5,
      token_expires_at=?6,scopes=COALESCE(?7,scopes),token_version=token_version+1,
      last_ok_at=?8,last_error_code=NULL,updated_at=?8
      WHERE id=?1 AND tenant_id=?2 AND token_version=?3 AND status='connected'`)
    .bind(
      connection.id,
      connection.tenant_id,
      connection.token_version,
      tokens.accessTokenEnc,
      tokens.refreshTokenEnc,
      tokens.tokenExpiresAt,
      tokens.scopes,
      now,
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Token recusado pelo serviço: a ligação precisa de um novo login. */
export async function markIntegrationNeedsReconnect(
  db: D1Database,
  connection: Pick<IntegrationConnectionRow, 'id' | 'tenant_id' | 'token_version'>,
  errorCode: string,
  now: number,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE integration_connections SET status='needs_reconnect',access_token_enc=NULL,
      refresh_token_enc=NULL,token_expires_at=NULL,token_version=token_version+1,
      last_error_code=?4,updated_at=?5
      WHERE id=?1 AND tenant_id=?2 AND token_version=?3 AND status='connected'`)
    .bind(connection.id, connection.tenant_id, connection.token_version, errorCode, now)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Desliga: apaga os tokens e mantém a linha (o histórico de avisos aponta para ela). */
export async function markIntegrationDisconnected(
  db: D1Database,
  tenantId: string,
  id: number,
  now: number,
) {
  await db
    .prepare(`UPDATE integration_connections SET status='disconnected',access_token_enc=NULL,
      refresh_token_enc=NULL,token_expires_at=NULL,token_version=token_version+1,
      last_error_code=NULL,updated_at=?3
      WHERE id=?1 AND tenant_id=?2`)
    .bind(id, tenantId, now)
    .run();
}

/** Registra o último uso bem-sucedido, no máximo uma vez a cada 10 minutos. */
export async function touchIntegrationConnection(
  db: D1Database,
  tenantId: string,
  id: number,
  now: number,
) {
  await db
    .prepare(`UPDATE integration_connections SET last_ok_at=?3
      WHERE id=?1 AND tenant_id=?2 AND (last_ok_at IS NULL OR last_ok_at<?3-600000)`)
    .bind(id, tenantId, now)
    .run();
}
