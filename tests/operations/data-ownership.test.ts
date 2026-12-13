import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Dono de cada tabela (e, nas tabelas largas, de cada grupo de colunas). Só o dono grava:
// INSERT e DELETE pertencem ao dono da linha; UPDATE pertence ao dono de cada coluna alterada.
// Outro domínio que precisa gravar junto, no mesmo lote do D1, usa uma peça de gravação
// (função que devolve o D1PreparedStatement) exportada pelo `index.ts` do dono.
type Owner = { row: string; columns?: Record<string, readonly string[]> };

const BILLING_ACCOUNT_COLUMNS = [
  'plan_tier',
  'plan_offer_id',
  'subscription_starts_at',
  'subscription_ends_at',
  'billing_cycle',
  'auto_renew',
  'commercial_status',
  'quota_anchor_at',
  'quota_bridge_at',
  'plan_price_id',
  'billing_status',
  'billing_event_at',
  'billing_next_at',
  'billing_recheck_at',
  'billing_lock_until',
  'billing_lock_token',
  'renewal_canceled_at',
  'paid_transaction_id',
  'paid_access_revoked',
  'plan_status',
  'stripe_customer_id',
  'stripe_subscription_id',
] as const;

export const TABLE_OWNERS: Record<string, Owner> = {
  users: { row: 'account', columns: { billing: BILLING_ACCOUNT_COLUMNS } },
  tenants: { row: 'account' },
  business_addons: { row: 'account' },
  business_people: { row: 'account' },
  auth_rate_limits: { row: 'account' },
  password_resets: { row: 'account' },
  registration_verifications: { row: 'account' },
  account_teams: { row: 'account' },
  team_members: { row: 'account' },
  team_member_workspaces: { row: 'account' },
  team_invites: { row: 'account' },
  team_invite_password_limits: { row: 'account' },
  oauth_states: { row: 'integrations' },
  integration_connections: { row: 'integrations' },
  integration_events: { row: 'integrations' },
  integration_jobs: { row: 'integrations' },
  integration_calendar_events: { row: 'integrations' },
  plan_offers: { row: 'billing' },
  plan_offer_prices: { row: 'billing' },
  plan_usage: { row: 'billing' },
  plan_changes: { row: 'billing' },
  plan_offer_migrations: { row: 'billing' },
  checkout_intents: { row: 'billing' },
  billing_events: { row: 'billing' },
  billing_payments: { row: 'billing' },
  billing_adjustments: { row: 'billing' },
  billing_reviews: { row: 'billing' },
  stripe_webhook_inbox: { row: 'billing' },
  channel_accounts: { row: 'channels', columns: { attendance: ['ai_enabled', 'ai_version'] } },
  channel_settings: { row: 'channels' },
  consultive_attendance_rules: { row: 'rules' },
  attendance_assert: { row: 'attendance' },
  attendance_profiles: { row: 'attendance' },
  attendance_bindings: { row: 'attendance' },
  contacts: { row: 'contacts' },
  contact_addresses: { row: 'contacts' },
  whatsapp_health_alerts: { row: 'channels' },
  rules: { row: 'rules' },
  catalog_items: { row: 'catalog' },
  agenda_service_details: { row: 'agenda' },
  store_product_details: { row: 'store' },
  attendance_settings: { row: 'attendance' },
  agenda_config: { row: 'agenda' },
  agenda_attendance: { row: 'agenda' },
  store_attendance: { row: 'store' },
  orders_attendance: { row: 'orders' },
  order_option_groups: { row: 'orders' },
  order_options: { row: 'orders' },
  order_delivery_zones: { row: 'orders' },
  orders: { row: 'orders' },
  order_items: { row: 'orders' },
  order_drafts: { row: 'orders' },
  quotes_attendance: { row: 'quotes' },
  quote_service_details: { row: 'quotes' },
  quotes: { row: 'quotes' },
  quote_options: { row: 'quotes' },
  quote_media: { row: 'quotes' },
  attendance_simulation_requests: { row: 'attendance' },
  attendance_simulation_attempts: { row: 'attendance' },
  attendance_milestones: { row: 'attendance' },
  attendance_product_requests: { row: 'attendance' },
  attendance_owner_questions: { row: 'attendance' },
  attendance_grave_cases: { row: 'attendance' },
  agenda_returns: { row: 'agenda' },
  attendance_qualification_evidence: { row: 'attendance' },
  attendance_claude_circuits: { row: 'attendance' },
  agenda_schedules: { row: 'agenda' },
  appointments: { row: 'agenda' },
  appointment_blocks: { row: 'agenda' },
  agenda_external_busy: { row: 'agenda' },
  agenda_calendar_changes: { row: 'agenda' },
  crm_settings: { row: 'crm' },
  crm_stages: { row: 'crm' },
  crm_tags: { row: 'crm' },
  conversation_tags: { row: 'crm' },
  conversation_conversions: { row: 'crm' },
  conversation_attributions: { row: 'crm' },
  charges: { row: 'payments' },
  followup_rules: { row: 'crm' },
  followup_jobs: { row: 'crm' },
  connection_tracking_configs: { row: 'crm' },
  workspace_tracking_configs: { row: 'crm' },
  workspace_webhooks: { row: 'crm' },
  integration_deliveries: { row: 'crm' },
  conversations: {
    row: 'channels',
    columns: {
      crm: [
        'crm_stage_id',
        'deal_value_cents',
        'lost_reason',
        'lost_notes',
        'stage_updated_at',
        'crm_entered_at',
        'crm_ai_replied',
        'crm_cycle_started_at',
        'followup_anchor_msg_id',
        'followup_paused',
        'followup_opt_out',
        'followup_consent_at',
        'followup_consent_source',
        'followup_consent_by',
        'followup_consent_waba_id',
      ],
      attendance: ['attendance_voice'],
    },
  },
  messages: { row: 'channels' },
  message_attachments: { row: 'channels' },
  whatsapp_reply_runs: { row: 'channels' },
  whatsapp_signup_attempts: { row: 'channels' },
  whatsapp_registration_pins: { row: 'channels' },
  whatsapp_pin_limits: { row: 'channels' },
  whatsapp_sync: { row: 'channels' },
  whatsapp_contacts: { row: 'channels' },
  whatsapp_import_batches: { row: 'channels' },
  whatsapp_history_media: { row: 'channels' },
  queue_dead_letters: { row: 'channels' },
  support_threads: { row: 'support' },
  support_messages: { row: 'support' },
  support_chat_requests: { row: 'support' },
  support_chat_attempts: { row: 'support' },
  maintenance_checkpoints: { row: 'app' },
  // Views com gatilhos INSTEAD OF: gravar nelas grava nas tabelas do dono.
  crm_assert: { row: 'crm' },
  crm_effective_stages: { row: 'crm' },
  crm_seed_stages: { row: 'crm' },
  crm_workspaces: { row: 'crm' },
  tracking_events: { row: 'crm' },
  tracking_inbound: { row: 'crm' },
  tracking_workspaces: { row: 'crm' },
  whatsapp_accounts: { row: 'channels' },
};

// Gravações fora do dono que ainda existem. Só desce: ao mover uma gravação para o dono,
// baixe o número no mesmo commit.
const MAX_FOREIGN_WRITES = 0;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'client' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Colunas do SET de um UPDATE ou ON CONFLICT DO UPDATE, no nível de topo. */
function setColumns(sql: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let braceDepth = 0;
  let current = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === '$' && sql[i + 1] === '{') {
      braceDepth++;
      current += '${';
      i++;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      current += ch;
      continue;
    }
    if (braceDepth === 0) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (depth < 0) break;
      if (depth === 0 && /^\s+WHERE\b/i.test(sql.slice(i))) break;
      if (depth === 0 && /^\s+RETURNING\b/i.test(sql.slice(i))) break;
      if (depth === 0 && ch === '`') break;
      if (depth === 0 && ch === ',') {
        parts.push(current);
        current = '';
        continue;
      }
    }
    current += ch;
  }
  parts.push(current);
  const cols: string[] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    const match = /^\s*(?:\w+\.)?(\w+)\s*=/.exec(part);
    if (!match) return null;
    cols.push(match[1]!);
  }
  return cols;
}

export function foreignWrites() {
  const found: string[] = [];
  const unknown: string[] = [];
  for (const file of walk('src')) {
    const parts = path.relative('src', file).split(path.sep);
    const domain = parts[0] === 'verticals' ? parts[1]! : parts[0]!;
    const source = fs.readFileSync(file, 'utf8');
    const re = /\b(INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE|DELETE\s+FROM)\s+(\w+)(?:\s+AS\s+\w+)?/gi;
    for (const match of source.matchAll(re)) {
      const table = match[2]!;
      const owner = TABLE_OWNERS[table];
      const at = `${file.replaceAll(path.sep, '/')}:${source.slice(0, match.index).split('\n').length}`;
      if (!owner) {
        if (/^[a-z_]+$/.test(table) && !/^(?:set|of|or)$/i.test(table))
          unknown.push(`${at} ${table}`);
        continue;
      }
      const ownerOf = (column: string) =>
        Object.entries(owner.columns ?? {}).find(([, cols]) => cols.includes(column))?.[0] ??
        owner.row;
      const verb = match[1]!.split(/\s/)[0]!.toUpperCase();
      const rest = source.slice(match.index + match[0].length);
      if (verb !== 'UPDATE') {
        if (owner.row !== domain) found.push(`${at} ${verb} ${table} (dono: ${owner.row})`);
        if (verb === 'INSERT') {
          const quoteEnd = rest.indexOf('`');
          const stmtBody = quoteEnd === -1 ? rest : rest.slice(0, quoteEnd);
          const conflictUpdate = /\bON\s+CONFLICT\b[\s\S]*?\bDO\s+UPDATE\s+SET\b/i.exec(stmtBody);
          if (conflictUpdate) {
            const cols = setColumns(
              stmtBody.slice(conflictUpdate.index + conflictUpdate[0].length),
            );
            if (cols === null) {
              if (owner.columns)
                found.push(`${at} UPSERT ${table} (dinâmico em tabela com colunas divididas)`);
            } else {
              const outside = cols.filter((column) => ownerOf(column) !== domain);
              if (outside.length)
                found.push(
                  `${at} UPSERT ${table} (${outside.map((c) => `${c} → ${ownerOf(c)}`).join(', ')})`,
                );
            }
          }
        }
        continue;
      }
      const set = /^\s+SET\b/i.exec(rest);
      if (!set) continue;
      const columns = setColumns(rest.slice(set[0].length));
      if (columns === null) {
        const domains = new Set([owner.row, ...Object.keys(owner.columns ?? {})]);
        if (!domains.has(domain))
          found.push(`${at} UPDATE ${table} (dinâmico; dono: ${owner.row})`);
        continue;
      }
      const outside = columns.filter((column) => ownerOf(column) !== domain);
      if (outside.length)
        found.push(
          `${at} UPDATE ${table} (${outside.map((c) => `${c} → ${ownerOf(c)}`).join(', ')})`,
        );
    }
  }
  return { found, unknown };
}

test('Dados: toda tabela do schema tem dono declarado', () => {
  const schema = fs.readFileSync('migrations/0001_schema.sql', 'utf8');
  const tables = [...schema.matchAll(/CREATE (?:TABLE|VIEW) (?:IF NOT EXISTS )?(\w+)/g)].map(
    (m) => m[1]!,
  );
  assert.deepEqual(
    tables.filter((table) => !TABLE_OWNERS[table]),
    [],
    'Declare o domínio dono da tabela nova em TABLE_OWNERS.',
  );
  assert.deepEqual(
    Object.keys(TABLE_OWNERS).filter((table) => !tables.includes(table)),
    [],
    'Tire de TABLE_OWNERS a tabela que saiu do schema.',
  );
});

test('Dados: toda gravação SQL cita uma tabela conhecida', () => {
  assert.deepEqual(foreignWrites().unknown, []);
});

test(`Dados: gravações fora do dono não passam de ${MAX_FOREIGN_WRITES}`, () => {
  const { found } = foreignWrites();
  assert.ok(found.length <= MAX_FOREIGN_WRITES, found.join('\n'));
  if (found.length < MAX_FOREIGN_WRITES)
    assert.fail(`Melhorou: baixe MAX_FOREIGN_WRITES para ${found.length}.\n${found.join('\n')}`);
});
