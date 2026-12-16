import { catalogSelection } from '../catalog';
import type { RequestPortalContext } from '../account';
import {
  attendanceSnapshot,
  liveRuleAccountImpact,
  ruleChannelUses,
  sameAttendanceSnapshot,
} from '../app/attendance/attendance-snapshot';
import { listBoundAccountsForTenant } from '../attendance';
import {
  createRule,
  deleteRuleAndUnlink,
  findRule,
  listConsultiveProfileRulesForTenant,
  listRules,
  qualificationSteps,
  ruleConfirmation,
  RuleInputError,
  ruleRoutes,
  ruleVersion,
  updateRuleAndPause,
  validateEffectiveRule,
  validateRuleBehavior,
  validateRuleDefinition,
  validRuleName,
  type ResolvedRule,
  type RuleDeleteReview,
  type RuleSaveReview,
} from '../rules';
import { jsonResponse } from '../shared/http';
import type { Env } from '../shared/types';
import { verticalUsesChannelRules } from '../shared/vertical-contract';
import { requireWorkspaceManager } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleRuleRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const unmatched = unmatchedRoute(ruleRoutes, request, url);
  if (unmatched) return unmatched;
  const { tenant } = await requireWorkspaceManager(request, env, portal);
  const db = env.DB;
  const removing = matchRoute(ruleRoutes.remove, request, url);
  const updating = matchRoute(ruleRoutes.update, request, url);
  const reading = matchRoute(ruleRoutes.read, request, url);
  const id = (removing ?? updating ?? reading)?.id;
  if (!verticalUsesChannelRules(tenant.vertical))
    return jsonResponse(
      { error: 'Edite as preferências do atendimento na página Atendimento.' },
      409,
    );
  const previous = id ? await findRule(db, tenant.id, id) : null;
  if (id && !previous) return jsonResponse({ error: 'Regra não encontrada.' }, 404);

  const [profileRules, boundAccounts] = await Promise.all([
    listConsultiveProfileRulesForTenant(db, tenant.id),
    listBoundAccountsForTenant(db, tenant.id),
  ]);
  const profilesUsing = (ruleId: string) =>
    profileRules.filter((entry) => entry.rule_id === ruleId);
  const uses = (ruleId: string, pausedIds?: ReadonlySet<number>) =>
    ruleChannelUses(ruleId, profileRules, boundAccounts, pausedIds);
  const detail = (rule: ResolvedRule, pausedIds?: ReadonlySet<number>) => ({
    steps: rule.steps,
    behavior: rule.behavior,
    id: rule.id,
    name: rule.name,
    updated_at: rule.updated_at,
    ...(rule.catalog_ready === undefined ? {} : { catalog_ready: rule.catalog_ready }),
    channels: uses(rule.id, pausedIds),
  });
  if (reading && previous) return routeResponse(ruleRoutes.read, { rule: detail(previous) });
  if (matchRoute(ruleRoutes.list, request, url)) {
    const rules = await listRules(db, tenant.id);
    return routeResponse(ruleRoutes.list, {
      rules: rules.map((rule) => ({ ...rule, channels: uses(rule.id) })),
    });
  }

  const conflict = () =>
    jsonResponse(
      { error: 'A regra ou os canais mudaram. Atualize os dados antes de salvar.' },
      409,
    );

  if (removing && previous) {
    const input = await readRouteBody(ruleRoutes.remove, request);
    if (input.updated_at !== previous.updated_at) return conflict();
    const affectedProfiles = new Set(profilesUsing(previous.id).map((e) => e.attendance_id));
    const affectedAccounts = boundAccounts.filter(
      (acc) =>
        acc.status === 'connected' &&
        acc.attendance_id !== null &&
        affectedProfiles.has(acc.attendance_id),
    );
    const channels = uses(previous.id);
    const snapshot = await attendanceSnapshot(db, tenant);
    const confirmation =
      affectedProfiles.size > 0
        ? await ruleConfirmation([
            'delete',
            previous.id,
            previous.updated_at,
            snapshot,
            [...affectedProfiles].sort(),
            affectedAccounts.map((a) => [a.channel_account_id, a.ai_enabled, a.ai_version]),
          ])
        : null;
    if (confirmation && input.confirmation !== confirmation)
      return jsonResponse(
        {
          error: 'A exclusão vai desvincular a regra e pausar o atendimento automático.',
          code: 'RULE_DELETE_CONFIRMATION',
          confirmation,
          channels,
        } satisfies RuleDeleteReview,
        409,
      );
    if (!confirmation && input.confirmation) return conflict();
    const pauseIds = affectedAccounts
      .filter((acc) => acc.ai_enabled === 1)
      .map((acc) => acc.channel_account_id);
    const deleted = await deleteRuleAndUnlink(
      db,
      tenant.id,
      previous,
      snapshot,
      sameAttendanceSnapshot(4),
      pauseIds,
    );
    return deleted ? routeResponse(ruleRoutes.remove, { success: true }) : conflict();
  }

  const input = await readRouteBody(updating ? ruleRoutes.update : ruleRoutes.create, request);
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
    return routeResponse(ruleRoutes.create, { rule: detail(rule) }, 201);
  }

  const affectedProfiles = new Set(profilesUsing(previous.id).map((e) => e.attendance_id));
  if (
    rule.name === previous.name &&
    JSON.stringify(rule.steps) === JSON.stringify(previous.steps) &&
    JSON.stringify(rule.behavior ?? {}) === JSON.stringify(previous.behavior ?? {})
  ) {
    return routeResponse(ruleRoutes.update, { rule: detail(previous) });
  }
  const impact = await liveRuleAccountImpact(db, tenant, affectedProfiles, rule);
  const snapshot = await attendanceSnapshot(db, tenant);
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
      } satisfies RuleSaveReview,
      409,
    );

  const pauseAccountIds = impact.filter((item) => item.pauses).map((item) => item.channelAccountId);
  const saved = await updateRuleAndPause(
    db,
    tenant.id,
    previous,
    rule,
    snapshot,
    sameAttendanceSnapshot(8),
    { stepsChanged: input.steps !== undefined, pauseAccountIds },
  );
  if (!saved) return conflict();
  return routeResponse(ruleRoutes.update, { rule: detail(rule, new Set(pauseAccountIds)) });
}
