import { normalizedTag } from './followup-contract';
import { startIntegrationDeliveries } from './integration-deliveries';
import { findSale, insertSale } from './tracking-repo';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';

export type StageKind = 'open' | 'won' | 'lost';
export interface CrmStage {
  id: string;
  name: string;
  position: number;
  kind: StageKind;
  color: string;
  is_default_initial: number;
  is_system_booking: number;
  is_system_qualifying: number;
}
export class CrmInputError extends AppError {
  constructor(message: string, status = 400) {
    super(status, undefined, message);
  }
}
export type Actor = { id: number; name: string };
export type Input = Record<string, unknown>;

export function object(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new CrmInputError('Dados inválidos.');
  return value as Input;
}
export async function readInput(request: Request) {
  try {
    return object(await request.json());
  } catch {
    throw new CrmInputError('JSON inválido.');
  }
}
export function requiredText(value: unknown, limit: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
    throw new CrmInputError(label + ' inválido.');
  return value.trim();
}
export function booleanInput(value: unknown, label: string) {
  if (typeof value !== 'boolean') throw new CrmInputError(label + ' inválido.');
  return value;
}

export async function crmStages(db: D1Database, tenantId: string) {
  return (
    await db
      .prepare(`SELECT id,name,position,kind,color,is_default_initial,is_system_booking,is_system_qualifying
    FROM crm_stages WHERE tenant_id=?1 ORDER BY position,id`)
      .bind(tenantId)
      .all<CrmStage>()
  ).results;
}

export async function crmSettings(db: D1Database, tenantId: string) {
  const row = await db
    .prepare('SELECT revision,lost_reasons_json FROM crm_settings WHERE tenant_id=?1')
    .bind(tenantId)
    .first<{ revision: string; lost_reasons_json: string }>();
  return {
    revision: row?.revision ?? '',
    lost_reasons: JSON.parse(row?.lost_reasons_json ?? '[]') as string[],
  };
}

export async function replaceStages(db: D1Database, tenantId: string, input: Input) {
  if (
    !Array.isArray(input.stages) ||
    input.stages.length < 3 ||
    input.stages.length > 30 ||
    typeof input.revision !== 'string'
  ) {
    throw new CrmInputError('Informe entre 3 e 30 estágios e a revisão do funil.');
  }
  const previous = await crmStages(db, tenantId);
  const byId = new Map(previous.map((stage) => [stage.id, stage]));
  const stages = input.stages.map((value, position): CrmStage => {
    const row = object(value);
    const id =
      row.id === undefined ? crypto.randomUUID() : requiredText(row.id, 100, 'ID do estágio');
    if (row.id !== undefined && !byId.has(id))
      throw new CrmInputError('Estágio não encontrado.', 404);
    if (row.kind !== 'open' && row.kind !== 'won' && row.kind !== 'lost')
      throw new CrmInputError('Tipo de estágio inválido.');
    if (byId.has(id) && byId.get(id)!.kind !== row.kind)
      throw new CrmInputError('O tipo de um estágio existente é fixo.');
    const color = requiredText(row.color, 7, 'Cor');
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new CrmInputError('Cor inválida.');
    const initial = booleanInput(row.is_default_initial ?? false, 'Estágio inicial');
    const booking = booleanInput(row.is_system_booking ?? false, 'Estágio de agendamento');
    const qualifying = booleanInput(row.is_system_qualifying ?? false, 'Estágio de qualificação');
    if ((initial || booking || qualifying) && row.kind !== 'open')
      throw new CrmInputError(
        'Os estágios inicial, de qualificação e de agendamento precisam estar abertos.',
      );
    return {
      id,
      position,
      kind: row.kind,
      color,
      name: requiredText(row.name, 70, 'Nome'),
      is_default_initial: +initial,
      is_system_booking: +booking,
      is_system_qualifying: +qualifying,
    };
  });
  if (
    new Set(stages.map((stage) => stage.id)).size !== stages.length ||
    new Set(stages.map((stage) => stage.name.toLocaleLowerCase('pt-BR'))).size !== stages.length ||
    new Set(stages.map((stage) => stage.kind)).size !== 3 ||
    stages.filter((stage) => stage.is_default_initial).length !== 1 ||
    stages.filter((stage) => stage.is_system_booking).length > 1 ||
    stages.filter((stage) => stage.is_system_qualifying).length > 1
  ) {
    throw new CrmInputError(
      'Use nomes únicos, um estágio inicial, até um estágio de qualificação, até um de agendamento e ao menos um estágio de cada tipo.',
    );
  }
  const desired = new Map(stages.map((stage) => [stage.id, stage]));
  const removed = previous.filter((stage) => !desired.has(stage.id));
  const replacements = input.target_stage_ids === undefined ? {} : object(input.target_stage_ids);
  for (const [source, target] of Object.entries(replacements)) {
    if (!byId.has(source) || (typeof target === 'string' && target.trim() && !byId.has(target)))
      throw new CrmInputError('Estágio não encontrado.', 404);
  }
  const revision = crypto.randomUUID();
  const statements = [
    db
      .prepare(
        'INSERT INTO crm_assert(ok) SELECT EXISTS (SELECT 1 FROM crm_settings WHERE tenant_id=?1 AND revision=?2) AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=?1)',
      )
      .bind(tenantId, input.revision),
    db
      .prepare(
        'UPDATE crm_stages SET is_default_initial=0,is_system_booking=0,is_system_qualifying=0 WHERE tenant_id=?1',
      )
      .bind(tenantId),
  ];
  for (const stage of stages)
    statements.push(
      db
        .prepare(`INSERT INTO crm_stages(id,tenant_id,name,slug,position,kind,color,is_default_initial,is_system_booking,is_system_qualifying)
      VALUES(?1,?2,?3,?1,?4,?5,?6,?7,?8,?9) ON CONFLICT(id) DO UPDATE SET name=excluded.name,position=excluded.position,
      color=excluded.color,is_default_initial=excluded.is_default_initial,is_system_booking=excluded.is_system_booking,
      is_system_qualifying=excluded.is_system_qualifying`)
        .bind(
          stage.id,
          tenantId,
          stage.name,
          stage.position,
          stage.kind,
          stage.color,
          stage.is_default_initial,
          stage.is_system_booking,
          stage.is_system_qualifying,
        ),
    );
  for (const stage of removed) {
    const replacement = Object.hasOwn(replacements, stage.id) ? replacements[stage.id] : undefined;
    const occupants = 'tenant_id=?1 AND (crm_stage_id=?2 OR (?3=1 AND crm_stage_id IS NULL))';
    if (replacement !== undefined) {
      const target = typeof replacement === 'string' ? desired.get(replacement) : undefined;
      if (!target || target.kind !== stage.kind)
        throw new CrmInputError('Selecione um destino do mesmo tipo para o estágio removido.');
      statements.push(
        db
          .prepare(
            `UPDATE conversations SET crm_stage_id=?4,stage_updated_at=datetime('now') WHERE ${occupants}`,
          )
          .bind(tenantId, stage.id, stage.is_default_initial, target.id),
      );
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO crm_assert(ok) SELECT NOT EXISTS (SELECT 1 FROM conversations WHERE ${occupants})`,
          )
          .bind(tenantId, stage.id, stage.is_default_initial),
      );
    }
    statements.push(
      db.prepare('DELETE FROM crm_stages WHERE tenant_id=?1 AND id=?2').bind(tenantId, stage.id),
    );
  }
  if (removed.length)
    statements.push(
      db
        .prepare(`UPDATE followup_rules SET enabled=0 WHERE tenant_id=?1 AND EXISTS(
      SELECT 1 FROM json_each(followup_rules.allowed_stage_ids_json) WHERE value IN (SELECT value FROM json_each(?2)))`)
        .bind(tenantId, JSON.stringify(removed.map((stage) => stage.id))),
    );
  statements.push(
    db
      .prepare(`UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
      stop_after_send=1,cancel_reason='stage_ineligible',updated_at=?2 WHERE tenant_id=?1 AND status IN ('pending','processing')
      AND NOT EXISTS(SELECT 1 FROM crm_effective_stages s JOIN followup_rules r ON r.id=followup_jobs.rule_id
        WHERE s.conversation_id=followup_jobs.conversation_id AND s.kind='open' AND r.enabled=1
        AND (json_array_length(r.allowed_stage_ids_json)=0 OR s.stage_id IN (SELECT value FROM json_each(r.allowed_stage_ids_json))))`)
      .bind(tenantId, Date.now()),
    db.prepare('UPDATE crm_settings SET revision=?2 WHERE tenant_id=?1').bind(tenantId, revision),
  );
  await db.batch(statements);
  return { stages, revision };
}

export async function replaceLostReasons(db: D1Database, tenantId: string, value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30)
    throw new CrmInputError('Informe de 1 a 30 motivos de perda.');
  const reasons = value.map((item) => requiredText(item, 80, 'Motivo'));
  if (new Set(reasons.map((item) => item.toLocaleLowerCase('pt-BR'))).size !== reasons.length)
    throw new CrmInputError('Remova os motivos repetidos.');
  const result = await db
    .prepare(
      'UPDATE crm_settings SET lost_reasons_json=?2 WHERE tenant_id=?1 AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=?1)',
    )
    .bind(tenantId, JSON.stringify(reasons))
    .run();
  if (!result.meta.changes) throw new CrmInputError('O módulo CRM está desativado.', 403);
  return reasons;
}

// Vendas do ciclo atual do lead e, à parte, as de ciclos anteriores (cliente que voltou).
const saleFields = `coalesce(sales.count,0) AS sale_count,coalesce(sales.total,0) AS sales_total_cents,
  coalesce(sales.previous_count,0) AS previous_sale_count,coalesce(sales.previous_total,0) AS previous_sales_cents`;
const currentCycle = `v.created_at>=coalesce(x.crm_cycle_started_at,'')`;
const salesSql = (filter: string) => `SELECT v.conversation_id,sum(${currentCycle}) AS count,
    sum(CASE WHEN ${currentCycle} THEN v.value_cents ELSE 0 END) AS total,
    sum(NOT ${currentCycle}) AS previous_count,
    sum(CASE WHEN ${currentCycle} THEN 0 ELSE v.value_cents END) AS previous_total
  FROM conversation_conversions v JOIN conversations x ON x.id=v.conversation_id AND x.tenant_id=v.tenant_id
  WHERE v.tenant_id=?1${filter} GROUP BY v.conversation_id`;
const cardsSql = `WITH sales AS (${salesSql('')}), cards AS (
  SELECT c.id,c.channel,c.contact_name,c.external_contact_id,c.crm_stage_id,c.deal_value_cents,c.lost_reason,c.lost_notes,c.stage_updated_at,
    coalesce(c.crm_entered_at,c.updated_at) AS entered_at,s.stage_id,s.kind AS stage_kind,
    CASE WHEN ?7=1 THEN c.attribution_source END AS attribution_source,CASE WHEN ?7=1 THEN c.attribution_campaign END AS attribution_campaign,
    ${saleFields},CASE WHEN s.kind='won' THEN coalesce(sales.total,0) ELSE coalesce(c.deal_value_cents,0) END AS display_value_cents
  FROM conversations c JOIN crm_effective_stages s ON s.conversation_id=c.id LEFT JOIN sales ON sales.conversation_id=c.id
  WHERE c.tenant_id=?1 AND (?2='' OR instr(lower(coalesce(c.contact_name,'')),?2)>0 OR instr(lower(c.external_contact_id),?2)>0)
    AND (?3='' OR EXISTS (SELECT 1 FROM conversation_tags x WHERE x.tenant_id=?1 AND x.conversation_id=c.id AND x.tag_id=?3))
    AND (?4='' OR (?7=1 AND coalesce(c.attribution_source,'unattributed')=?4))
    AND (?5 IS NULL OR unixepoch(coalesce(c.crm_entered_at,c.updated_at))>=?5)
    AND (?6 IS NULL OR unixepoch(coalesce(c.crm_entered_at,c.updated_at))<?6)
)`;

export async function crmPipeline(
  db: D1Database,
  tenantId: string,
  filters: {
    search: string;
    tag: string;
    source: string;
    from: number | null;
    to: number | null;
    tracking: boolean;
    page: number;
    stage: string;
    kanban?: Record<string, number>;
  },
) {
  const args = [
    tenantId,
    filters.search.toLowerCase(),
    filters.tag,
    filters.source,
    filters.from,
    filters.to,
    +filters.tracking,
  ];
  const pageSize = filters.kanban ? 20 : 50;
  const selection = filters.kanban
    ? `SELECT ranked.* FROM (SELECT cards.*,row_number() OVER(PARTITION BY stage_id ORDER BY entered_at DESC,id DESC) AS rank FROM cards) ranked
       LEFT JOIN json_each(?8) pages ON pages.key=ranked.stage_id
       WHERE rank BETWEEN (coalesce(pages.value,1)-1)*?9+1 AND coalesce(pages.value,1)*?9`
    : "SELECT * FROM cards WHERE (?8='' OR stage_id=?8) ORDER BY entered_at DESC,id DESC LIMIT 50 OFFSET ?9";
  const pages = filters.kanban
    ? [JSON.stringify(filters.kanban), pageSize]
    : [filters.stage, (filters.page - 1) * pageSize];
  const [data, totals, tags, stages, settings] = await Promise.all([
    db
      .prepare(`${cardsSql} SELECT selected.*,coalesce((SELECT json_group_array(json_object('id',t.id,'name',t.name,'color',t.color,'applied_by',x.applied_by))
      FROM conversation_tags x JOIN crm_tags t ON t.id=x.tag_id AND t.tenant_id=x.tenant_id WHERE x.conversation_id=selected.id),'[]') AS tags_json
      FROM (${selection}) selected ORDER BY entered_at DESC,id DESC`)
      .bind(...args, ...pages)
      .all<Record<string, unknown> & { tags_json: string }>(),
    db
      .prepare(
        `${cardsSql} SELECT stage_id,count(*) AS count,sum(display_value_cents) AS value_cents FROM cards GROUP BY stage_id`,
      )
      .bind(...args)
      .all(),
    db
      .prepare('SELECT id,name,color,source FROM crm_tags WHERE tenant_id=?1 ORDER BY name,id')
      .bind(tenantId)
      .all(),
    crmStages(db, tenantId),
    crmSettings(db, tenantId),
  ]);
  return {
    stages,
    ...settings,
    tags: tags.results,
    totals: totals.results,
    page: filters.page,
    page_size: pageSize,
    cards: data.results.map(({ tags_json, ...card }) => ({ ...card, tags: JSON.parse(tags_json) })),
  };
}

export async function conversationCrm(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  modules: { crm: boolean; followup: boolean },
) {
  const crm = modules.crm
    ? db
        .prepare(`SELECT s.stage_id,s.kind AS stage_kind,c.deal_value_cents,c.lost_reason,c.lost_notes,c.stage_updated_at,
      ${saleFields}
      FROM conversations c JOIN crm_effective_stages s ON s.conversation_id=c.id
      LEFT JOIN (${salesSql(' AND v.conversation_id=?2')}) sales ON sales.conversation_id=c.id
      WHERE c.tenant_id=?1 AND c.id=?2`)
        .bind(tenantId, conversationId)
        .first()
    : null;
  const followup = modules.followup
    ? db
        .prepare(`SELECT c.followup_paused,c.followup_opt_out,c.followup_consent_at,c.followup_consent_source,
      c.followup_consent_by,(c.followup_consent_at IS NOT NULL AND c.followup_opt_out=0
        AND c.followup_consent_waba_id=t.waba_id AND a.external_account_id=t.phone_number_id) AS consent_active,
      (SELECT min(max(scheduled_for,next_attempt_at)) FROM followup_jobs j WHERE j.conversation_id=c.id AND j.tenant_id=c.tenant_id
        AND j.status IN ('pending','processing') AND j.stop_after_send=0) AS next_scheduled_at
      FROM conversations c JOIN tenants t ON t.id=c.tenant_id JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id
      WHERE c.tenant_id=?1 AND c.id=?2 AND c.channel='whatsapp'`)
        .bind(tenantId, conversationId)
        .first()
    : null;
  const [card, cadence, stages, settings, tags, claims] = await Promise.all([
    crm,
    followup,
    modules.crm ? crmStages(db, tenantId) : [],
    modules.crm ? crmSettings(db, tenantId) : null,
    modules.crm
      ? db
          .prepare(`SELECT t.id,t.name,t.color,x.applied_by FROM conversation_tags x JOIN crm_tags t
      ON t.id=x.tag_id AND t.tenant_id=x.tenant_id WHERE x.tenant_id=?1 AND x.conversation_id=?2 ORDER BY t.name`)
          .bind(tenantId, conversationId)
          .all()
      : null,
    modules.crm
      ? db
          .prepare(`SELECT product_name,value_cents FROM payment_claims
      WHERE tenant_id=?1 AND conversation_id=?2 AND status='pending' ORDER BY created_at`)
          .bind(tenantId, conversationId)
          .all<{ product_name: string; value_cents: number | null }>()
      : null,
  ]);
  return {
    ...(modules.crm
      ? {
          crm: card
            ? {
                ...card,
                stages,
                lost_reasons: settings?.lost_reasons ?? [],
                tags: tags?.results ?? [],
                payment_claims: claims?.results ?? [],
              }
            : null,
        }
      : {}),
    ...(modules.followup ? { followup: cadence } : {}),
  };
}

export async function editCrmConversation(
  env: Env,
  tenantId: string,
  conversationId: string,
  channel: string,
  actor: Actor,
  data: Input,
  modules: { crm: boolean; followup: boolean },
  sale?: { cents: number; notes: string; key: string },
  ctx?: ExecutionContext,
) {
  const crmFields = [
    'stage_id',
    'deal_value_cents',
    'lost_reason',
    'lost_notes',
    'tags',
    'record_sale',
    'sale_value',
    'sale_notes',
  ];
  const cadenceFields = ['followup_paused', 'followup_opt_out', 'followup_consent_source'];
  const hasCrm = crmFields.some((key) => key in data);
  const hasCadence = cadenceFields.some((key) => key in data);
  if ((hasCrm && !modules.crm) || (hasCadence && (!modules.followup || channel !== 'whatsapp')))
    throw new CrmInputError('Módulo desativado.', 403);
  const db = env.DB;
  const [current, stages, settings] = await Promise.all([
    db
      .prepare(`SELECT s.stage_id,s.kind,c.lost_reason,c.lost_notes FROM conversations c
      JOIN crm_effective_stages s ON s.conversation_id=c.id WHERE c.tenant_id=?1 AND c.id=?2 AND c.channel=?3`)
      .bind(tenantId, conversationId, channel)
      .first<{
        stage_id: string;
        kind: StageKind;
        lost_reason: string | null;
        lost_notes: string | null;
      }>(),
    hasCrm ? crmStages(db, tenantId) : [],
    hasCrm ? crmSettings(db, tenantId) : null,
  ]);
  if (!current) throw new CrmInputError('Conversa não encontrada.', 404);
  const target =
    'stage_id' in data ? stages.find((stage) => stage.id === data.stage_id) : undefined;
  if ('stage_id' in data && !target) throw new CrmInputError('Estágio não encontrado.', 404);
  const kind = target?.kind ?? current.kind;
  if (sale && kind !== 'won')
    throw new CrmInputError('Escolha um estágio ganho para registrar a venda.');
  const sets: string[] = [];
  const values: (number | string | null)[] = [tenantId, conversationId, channel];
  const set = (field: string, value: number | string | null) => {
    sets.push(field + '=?' + values.push(value));
  };
  const guard = ['tenant_id=?1', 'id=?2', 'channel=?3'];
  const statements: D1PreparedStatement[] = [];
  if (hasCrm) {
    statements.push(
      db
        .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?1)
      AND EXISTS(SELECT 1 FROM crm_settings WHERE tenant_id=?1 AND revision=?2 AND lost_reasons_json=?3)
      AND EXISTS(SELECT 1 FROM crm_effective_stages WHERE conversation_id=?4 AND stage_id=?5)`)
        .bind(
          tenantId,
          settings!.revision,
          JSON.stringify(settings!.lost_reasons),
          conversationId,
          current.stage_id,
        ),
    );
    const stageId = target?.id ?? current.stage_id;
    const position = values.push(stageId);
    sets.push(
      `stage_updated_at=CASE WHEN crm_stage_id IS NOT ?${position} THEN datetime('now') ELSE stage_updated_at END`,
      `crm_stage_id=?${position}`,
    );
    if (kind === 'lost') {
      const reason =
        'lost_reason' in data
          ? requiredText(data.lost_reason, 80, 'Motivo de perda')
          : current.lost_reason;
      if (!reason || (reason !== current.lost_reason && !settings?.lost_reasons.includes(reason)))
        throw new CrmInputError('Selecione um motivo de perda.');
      set('lost_reason', reason);
      if ('lost_notes' in data)
        set(
          'lost_notes',
          data.lost_notes === '' || data.lost_notes === null
            ? null
            : requiredText(data.lost_notes, 500, 'Observação'),
        );
    } else {
      set('lost_reason', null);
      set('lost_notes', null);
    }
    if ('deal_value_cents' in data) {
      const value = data.deal_value_cents;
      if (
        kind === 'won' ||
        (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0))
      ) {
        throw new CrmInputError(
          'Informe um valor estimado válido em centavos para o negócio aberto.',
        );
      }
      set('deal_value_cents', value as number | null);
    }
  }
  if (hasCadence) {
    statements.push(
      db
        .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND active=1
      AND coalesce(json_extract(modules_json,'$.followup'),0)=1)`)
        .bind(tenantId),
    );
    if ('followup_paused' in data)
      set('followup_paused', +booleanInput(data.followup_paused, 'Pausa'));
    if ('followup_consent_source' in data) {
      const source = requiredText(data.followup_consent_source, 160, 'Origem da autorização');
      if (data.followup_opt_out === true)
        throw new CrmInputError('Registre autorização ou descadastro em operações separadas.');
      statements.push(
        db
          .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS(SELECT 1 FROM tenants t
        JOIN channel_accounts a ON a.tenant_id=t.id AND a.external_account_id=t.phone_number_id AND a.channel='whatsapp'
        JOIN conversations c ON c.channel_account_id=a.id AND c.tenant_id=t.id
        WHERE t.id=?1 AND c.id=?2 AND t.waba_id IS NOT NULL AND t.access_token_enc IS NOT NULL)`)
          .bind(tenantId, conversationId),
      );
      set('followup_consent_source', source);
      set('followup_consent_by', actor.id);
      sets.push(
        "followup_consent_at=datetime('now')",
        'followup_consent_waba_id=(SELECT waba_id FROM tenants WHERE id=?1)',
        'followup_opt_out=0',
      );
    } else if ('followup_opt_out' in data) {
      if (data.followup_opt_out !== true)
        throw new CrmInputError('Registre nova autorização para revogar o descadastro.');
      set('followup_opt_out', 1);
    }
  }
  if (sale) {
    statements.push(
      db
        .prepare(`INSERT INTO crm_assert(ok) SELECT NOT EXISTS (SELECT 1 FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2 AND idempotency_key=?3 AND (value_cents<>?4 OR notes<>?5))`)
        .bind(tenantId, conversationId, sale.key, sale.cents, sale.notes),
    );
  }
  if (sets.length)
    statements.push(
      db
        .prepare(`UPDATE conversations SET ${sets.join(',')} WHERE ${guard.join(' AND ')}`)
        .bind(...values),
    );
  if ('tags' in data) {
    if (!Array.isArray(data.tags) || data.tags.length > 30)
      throw new CrmInputError('Informe até 30 tags.');
    const tags = data.tags.map((value) => normalizedTag(value));
    if (tags.some((tag) => tag === null)) throw new CrmInputError('Tag inválida.');
    const json = JSON.stringify([...new Set(tags)]);
    statements.push(
      db
        .prepare(`DELETE FROM conversation_tags WHERE tenant_id=?1 AND conversation_id=?2
        AND tag_id NOT IN(SELECT id FROM crm_tags WHERE tenant_id=?1 AND name IN (SELECT value FROM json_each(?3)))`)
        .bind(tenantId, conversationId, json),
      db
        .prepare(`INSERT INTO crm_tags(id,tenant_id,name,source)
        SELECT lower(hex(randomblob(16))),?1,value,'manual' FROM json_each(?2) WHERE true ON CONFLICT(tenant_id,name) DO NOTHING`)
        .bind(tenantId, json),
      db
        .prepare(`INSERT INTO conversation_tags(tenant_id,conversation_id,tag_id,applied_by)
        SELECT ?1,?2,id,'user' FROM crm_tags WHERE tenant_id=?1 AND name IN(SELECT value FROM json_each(?3))
        ON CONFLICT(conversation_id,tag_id) DO NOTHING`)
        .bind(tenantId, conversationId, json),
    );
  }
  const saleId = sale ? crypto.randomUUID() : null;
  if (sale && saleId)
    statements.push(
      insertSale(db, {
        id: saleId,
        tenantId,
        conversationId,
        channel,
        actor,
        ...sale,
        firstOnly: true,
      }),
    );
  const results = statements.length ? await db.batch(statements) : [];
  if (sale && results.at(-1)?.meta.changes) startIntegrationDeliveries(env, ctx, tenantId);
  return {
    ...(await conversationCrm(db, tenantId, conversationId, modules)),
    ...(sale ? { conversion: await findSale(db, tenantId, conversationId, saleId, sale.key) } : {}),
  };
}
