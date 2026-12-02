import { catalogSelection } from '../catalog';
import { tenantConfig } from '../account/access';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { channelConfig } from '../channels';
import {
  attendanceChannels,
  attendanceSnapshot,
  liveRuleImpact,
  ruleConfirmation,
} from '../rules/changes';
import type { RuleChannel, ResolvedRule } from '../rules/contract';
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
        allow_catalog_actions: channelConfig(config, channel).allow_catalog_actions === true,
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
      const deleted = await deleteRuleAndUnlink(db, tenant.id, previous, snapshot, {
        whatsapp: channels.some((item) => item.channel === 'whatsapp'),
        instagram: channels.some((item) => item.channel === 'instagram'),
      });
      return deleted ? jsonResponse({ success: true }) : conflict();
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
    await validateEffectiveRule(db, tenant, config, rule, input.steps !== undefined);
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

    const saved = await updateRuleAndPause(db, tenant.id, previous, rule, snapshot, {
      stepsChanged: input.steps !== undefined,
      pauseWhatsApp: impact.some((item) => item.channel === 'whatsapp' && item.pauses),
      pauseInstagramAccountId: impact.some((item) => item.channel === 'instagram' && item.pauses)
        ? (instagram?.id ?? null)
        : null,
    });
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
  } catch (error) {
    if (error instanceof RuleInputError)
      return jsonResponse({ error: error.message }, error.status);
    throw error;
  }
}
