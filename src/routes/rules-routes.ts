import { catalogSelection } from '../catalog';
import type { RequestPortalContext } from '../account';
import {
  attendanceSnapshot,
  liveRuleImpact,
  sameAttendanceSnapshot,
} from '../app/attendance-snapshot';
import { requireSession } from '../app/workspace-session';
import { channelConfig } from '../channels';
import { attendanceChannels, ruleConfirmation } from '../rules';
import type { ResolvedRule, RuleChannel, RuleDetailResponse, RulesListResponse } from '../rules';
import {
  qualificationSteps,
  RuleInputError,
  validateRuleBehavior,
  validateRuleDefinition,
  validRuleName,
} from '../rules';
import { ruleDeleteBody, ruleSaveBody } from '../rules';
import { jsonResponse, readJsonBody } from '../shared/http';
import {
  createRule,
  deleteRuleAndUnlink,
  findRule,
  ruleVersion,
  listRules,
  updateRuleAndPause,
  validateEffectiveRule,
} from '../rules';
import { instagramAccountForWorkspace } from '../channels';
import type { Env } from '../shared/types';
import { verticalUsesChannelRules } from '../shared/vertical-contract';

// Regras com muitas perguntas frequentes e objeções passam de 32 KiB.
const ruleBodyLimit = 600_000;

export async function handleRuleRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const match = url.pathname.match(/^\/api\/rules(?:\/([a-zA-Z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env, portal);
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  const { tenant } = auth;
  const db = env.DB;
  const id = match[1];
  const method = request.method;
  if (!verticalUsesChannelRules(tenant.vertical))
    return jsonResponse(
      { error: 'Edite as preferências do atendimento na página Atendimento.' },
      409,
    );
  if (!(id ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST']).includes(method)) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  const previous = id ? await findRule(db, tenant.id, id) : null;
  if (id && !previous) return jsonResponse({ error: 'Regra não encontrada.' }, 404);

  const instagram = await instagramAccountForWorkspace(db, tenant.id);
  function uses(ruleId: string): RuleChannel[] {
    return attendanceChannels
      .filter((channel) => channelConfig(tenant.channels, channel).rule_id === ruleId)
      .map((channel) => ({
        channel,
        enabled:
          channel === 'whatsapp'
            ? tenant.whatsapp?.ai_enabled === 1
            : instagram?.status === 'connected' && instagram.ai_enabled === 1,
        allow_catalog_actions:
          channelConfig(tenant.channels, channel).allow_catalog_actions === true,
      }));
  }
  const detail = (rule: ResolvedRule) => ({
    steps: rule.steps,
    behavior: rule.behavior,
    id: rule.id,
    name: rule.name,
    updated_at: rule.updated_at,
    ...(rule.catalog_ready === undefined ? {} : { catalog_ready: rule.catalog_ready }),
    channels: uses(rule.id),
  });
  if (method === 'GET') {
    if (previous) return jsonResponse({ rule: detail(previous) } satisfies RuleDetailResponse);
    const rules = await listRules(db, tenant.id);
    return jsonResponse({
      rules: rules.map((rule) => ({ ...rule, channels: uses(rule.id) })),
    } satisfies RulesListResponse);
  }

  const conflict = () =>
    jsonResponse(
      { error: 'A regra ou os canais mudaram. Atualize os dados antes de salvar.' },
      409,
    );

  if (method === 'DELETE' && previous) {
    const input = await readJsonBody(request, ruleDeleteBody, ruleBodyLimit);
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
    const deleted = await deleteRuleAndUnlink(
      db,
      tenant.id,
      previous,
      snapshot,
      sameAttendanceSnapshot(4),
      {
        whatsapp: channels.some((item) => item.channel === 'whatsapp'),
        instagram: channels.some((item) => item.channel === 'instagram'),
      },
    );
    return deleted ? jsonResponse({ success: true }) : conflict();
  }

  const input = await readJsonBody(request, ruleSaveBody, ruleBodyLimit);
  if (previous && input.updated_at !== previous.updated_at) return conflict();
  const definition = validateRuleDefinition(input.steps ?? previous?.steps);
  if (!qualificationSteps(definition)) {
    throw new RuleInputError('Inclua as perguntas de qualificação da regra.');
  }
  const rule: ResolvedRule = {
    steps: definition.steps,
    behavior:
      input.behavior === undefined ? previous?.behavior : validateRuleBehavior(input.behavior),
    id: previous?.id ?? crypto.randomUUID(),
    name: validRuleName(input.name ?? previous?.name),
    updated_at: ruleVersion(previous?.updated_at),
    professional_active: false,
  };
  await validateEffectiveRule(db, tenant, rule, input.steps !== undefined);
  if (!previous) {
    await createRule(
      db,
      tenant.id,
      rule,
      catalogSelection(rule) ? tenant.catalog_snapshot : undefined,
    );
    return jsonResponse({ rule: detail(rule) }, 201);
  }

  const channels = uses(previous.id);
  if (
    rule.name === previous.name &&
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

  const saved = await updateRuleAndPause(
    db,
    tenant.id,
    previous,
    rule,
    snapshot,
    sameAttendanceSnapshot(8),
    {
      stepsChanged: input.steps !== undefined,
      pauseWhatsApp: impact.some((item) => item.channel === 'whatsapp' && item.pauses),
      pauseInstagramAccountId: impact.some((item) => item.channel === 'instagram' && item.pauses)
        ? (instagram?.id ?? null)
        : null,
    },
  );
  if (!saved) return conflict();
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
}
