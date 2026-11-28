import {
  catalogReady,
  catalogSelection,
  professionalOffersService,
  serviceIds,
} from '../catalog/catalog';
import { listProfessionals } from '../agenda/repository';
import { parseWorkspaceModules } from '../account/workspace-modules';
import { tenantConfig } from '../account/access';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { channelConfig } from '../channels/config';
import {
  attendanceChannels,
  attendanceSnapshot,
  liveRuleImpact,
  ruleConfirmation,
  sameAttendanceSnapshot,
} from '../rules/changes';
import { ruleMeeting, type RuleChannel, type ResolvedRule } from '../rules/contract';
import {
  expectFields,
  RuleInputError,
  inputObject,
  validateRuleBehavior,
  validateRuleDefinition,
  validRuleName,
} from '../rules/validation';
import { jsonResponse, readBounded } from '../shared/http';
import {
  allRuleClosersActiveSql,
  createRule,
  findRule,
  ruleVersion,
  listRules,
} from '../rules/repository';
import { instagramAccountForWorkspace } from '../channels/instagram-accounts-repo';
import type { Env } from '../shared/types';

export async function handleRuleRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const match = url.pathname.match(/^\/api\/rules(?:\/([a-zA-Z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env, portal);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  const { tenant } = auth;
  const db = env.DB;
  const id = match[1];
  const method = request.method;
  if (!(id ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST']).includes(method)) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  const previous = id ? await findRule(db, tenant.id, id) : null;
  if (id && !previous) return jsonResponse({ error: 'Regra não encontrada.' }, 404);

  const config = tenantConfig(tenant);
  const instagram = await instagramAccountForWorkspace(db, tenant.id);
  function uses(ruleId: string): RuleChannel[] {
    return attendanceChannels
      .filter((channel) => channelConfig(config, channel).rule_id === ruleId)
      .map((channel) => ({
        channel,
        enabled:
          channel === 'whatsapp'
            ? tenant.whatsapp_ai_enabled === 1
            : instagram?.status === 'connected' && instagram.ai_enabled === 1,
      }));
  }
  const detail = ({ professional_active: _, ...rule }: ResolvedRule) => ({
    ...rule,
    channels: uses(rule.id),
  });
  if (method === 'GET') {
    if (previous) return jsonResponse({ rule: detail(previous) });
    const rules = await listRules(db, tenant.id);
    return jsonResponse({ rules: rules.map((rule) => ({ ...rule, channels: uses(rule.id) })) });
  }

  const conflict = () =>
    jsonResponse(
      { error: 'A regra ou os canais mudaram. Atualize os dados antes de salvar.' },
      409,
    );

  try {
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(await readBounded(request.body, 600_000)));
    } catch {
      throw new RuleInputError('Configuração inválida ou maior que o limite permitido.');
    }
    const input = inputObject(payload, 'Configuração');
    if (method === 'DELETE' && previous) {
      expectFields(input, ['updated_at', 'confirmation']);
      if (input.updated_at !== previous.updated_at) return conflict();
      const channels = uses(previous.id);
      const snapshot = attendanceSnapshot(tenant, instagram);
      const confirmation = channels.length
        ? await ruleConfirmation(['delete', previous.id, previous.updated_at, snapshot, channels])
        : null;
      if (confirmation && input.confirmation !== confirmation)
        return jsonResponse(
          {
            error: 'A exclusão vai desvincular a regra e pausar o atendimento automático.',
            code: 'RULE_DELETE_CONFIRMATION',
            confirmation,
            channels,
          },
          409,
        );
      if (!confirmation && input.confirmation) return conflict();
      const whatsapp = channels.some((item) => item.channel === 'whatsapp');
      const ig = channels.some((item) => item.channel === 'instagram');
      const deleted = db
        .prepare(`DELETE FROM rules WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(4)})`)
        .bind(tenant.id, previous.id, previous.updated_at, ...snapshot);
      const paths = [
        whatsapp && "'$.channels.whatsapp.rule_id'",
        ig && "'$.channels.instagram.rule_id'",
      ].filter(Boolean);
      const configUpdate = paths.length
        ? `json_remove(bot_config,${paths.join(',')})`
        : 'bot_config';
      const update = db
        .prepare(`UPDATE tenants SET bot_config=${configUpdate},
        whatsapp_ai_enabled=CASE WHEN ?2 THEN 0 ELSE whatsapp_ai_enabled END,
        whatsapp_ai_version=whatsapp_ai_version + CASE WHEN ?2 THEN 1 ELSE 0 END
        WHERE id=?1 AND changes()=1`)
        .bind(tenant.id, whatsapp ? 1 : 0);
      const statements = [deleted, update];
      if (ig)
        statements.push(
          db
            .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
        WHERE tenant_id=?1 AND channel='instagram' AND changes()=1`)
            .bind(tenant.id),
        );
      const [result] = await db.batch(statements);
      return result.meta.changes ? jsonResponse({ success: true }) : conflict();
    }

    expectFields(input, [
      'name',
      'objective_type',
      'steps',
      'behavior',
      'updated_at',
      'confirmation',
    ]);
    if (previous && input.updated_at !== previous.updated_at) return conflict();
    const definition = validateRuleDefinition(
      input.objective_type ?? previous?.objective_type,
      input.steps ?? previous?.steps,
    );
    const rule: ResolvedRule = {
      ...definition,
      behavior:
        input.behavior === undefined ? previous?.behavior : validateRuleBehavior(input.behavior),
      id: previous?.id ?? crypto.randomUUID(),
      name: validRuleName(input.name ?? previous?.name),
      updated_at: ruleVersion(previous?.updated_at),
      professional_active: false,
    };
    const meeting = ruleMeeting(rule);
    if (catalogSelection(rule)) {
      const agenda = Boolean(serviceIds(rule));
      const professionals = agenda ? await listProfessionals(db, tenant.id, true) : undefined;
      const invalidCloser =
        input.steps !== undefined &&
        meeting?.professional_ids.some(
          (closerId) =>
            !professionals?.some(
              (professional) =>
                professional.id === closerId &&
                professionalOffersService(professional, config, meeting.service_id),
            ),
        );
      if (
        invalidCloser ||
        (agenda && !parseWorkspaceModules(tenant).agenda) ||
        !catalogReady(config, rule, professionals)
      ) {
        throw new RuleInputError(
          meeting
            ? 'Escolha um serviço disponível no catálogo e closers ativos vinculados a ele.'
            : 'Selecione somente itens disponíveis do catálogo deste negócio.',
        );
      }
      rule.catalog_ready = true;
    }
    rule.professional_active = Boolean(meeting && rule.catalog_ready === true);
    if (!previous) {
      await createRule(db, tenant.id, rule, catalogSelection(rule) ? tenant.bot_config : undefined);
      return jsonResponse({ rule: detail(rule) }, 201);
    }

    const channels = uses(previous.id);
    if (
      rule.name === previous.name &&
      rule.objective_type === previous.objective_type &&
      JSON.stringify(rule.steps) === JSON.stringify(previous.steps) &&
      JSON.stringify(rule.behavior ?? {}) === JSON.stringify(previous.behavior ?? {})
    ) {
      return jsonResponse({ rule: detail(previous) });
    }
    const impact = channels.flatMap(({ channel }) =>
      liveRuleImpact(tenant, instagram, channel, rule),
    );
    const snapshot = attendanceSnapshot(tenant, instagram);
    const confirmation = impact.length
      ? await ruleConfirmation([
          previous.id,
          previous.updated_at,
          snapshot,
          rule.name,
          rule.objective_type,
          rule.steps,
          rule.behavior,
          impact,
        ])
      : null;
    if (input.confirmation && !confirmation) return conflict();
    if (confirmation && input.confirmation !== confirmation)
      return jsonResponse(
        {
          error: 'Revise os canais afetados antes de salvar.',
          code: 'RULE_CONFIRMATION',
          confirmation,
          impact,
        },
        409,
      );

    const pauseWhatsApp = impact.some((item) => item.channel === 'whatsapp' && item.pauses);
    const pauseInstagram = impact.some((item) => item.channel === 'instagram' && item.pauses);
    const statements = [
      db
        .prepare(`UPDATE rules SET name=?4,objective_type=?5,steps_json=?6,active=?7,updated_at=?8,behavior_json=?9
      WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
      ${input.steps !== undefined ? `AND ${allRuleClosersActiveSql('?6', '?1')}` : ''}
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(10)}
)`)
        .bind(
          tenant.id,
          previous.id,
          previous.updated_at,
          rule.name,
          rule.objective_type,
          JSON.stringify(rule.steps),
          1,
          rule.updated_at,
          JSON.stringify(rule.behavior ?? {}),
          ...snapshot,
        ),
    ];
    if (pauseWhatsApp)
      statements.push(
        db
          .prepare(`UPDATE tenants SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1
      WHERE id=?1 AND changes()=1`)
          .bind(tenant.id),
      );
    if (pauseInstagram)
      statements.push(
        db
          .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND id=?2 AND changes()=1`)
          .bind(tenant.id, instagram?.id ?? null),
      );
    const [result] = await db.batch(statements);
    if (!result.meta.changes) return conflict();
    return jsonResponse({
      rule: {
        ...detail(rule),
        channels: channels.map((item) => ({
          ...item,
          enabled:
            item.enabled &&
            !impact.some((change) => change.channel === item.channel && change.pauses),
        })),
      },
    });
  } catch (error) {
    if (error instanceof RuleInputError)
      return jsonResponse({ error: error.message }, error.status);
    throw error;
  }
}
