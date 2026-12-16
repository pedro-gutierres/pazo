import { requireWorkspaceAuth, requireWorkspaceManager, assertModuleEnabled } from './route-auth';
import type { DispatchContext } from './dispatcher';
import {
  conversationCrmRoutes,
  conversionKey,
  crmRoutes,
  followupRoutes,
  FollowupProviderError,
  getCrmPipeline,
  getFollowupConfig,
  getFollowupJobs,
  listFollowupTemplates,
  saveCrmLostReasons,
  saveCrmStages,
  saveFollowupConfig,
  updateConversationCrm,
  type Actor,
} from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

function failure(error: unknown) {
  if (error instanceof AppError) throw error;
  if (error instanceof FollowupProviderError) {
    return jsonResponse(
      { error: error.message, code: error.code },
      error.disposition === 'retry' ? 502 : 409,
    );
  }
  if (String(error).includes('CRM_EDIT_CONFLICT')) {
    return jsonResponse(
      {
        error:
          'O funil mudou, a conexão foi alterada ou o estágio ocupado exige um destino. Atualize os dados e confira as alterações.',
      },
      409,
    );
  }
  logError('CRM_FOLLOWUP_API_FAILED', { error });
  return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
}

function disabled() {
  return jsonResponse({ error: 'Módulo desativado.', code: 'MODULE_DISABLED' }, 403);
}

export async function workspaceCrmRoutes({ request, env, url, portal }: DispatchContext) {
  const unmatched = unmatchedRoute([crmRoutes, followupRoutes], request, url);
  if (unmatched) return unmatched;
  const pipeline = matchRoute(crmRoutes.pipeline, request, url);
  const {
    tenant,
    access: { modules },
  } = pipeline
    ? await requireWorkspaceAuth(request, env, portal)
    : await requireWorkspaceManager(request, env, portal);
  const isCrm = Object.values(crmRoutes).some((route) => matchRoute(route, request, url));
  assertModuleEnabled(isCrm ? modules.crm : modules.followup, 'Módulo desativado.');
  try {
    if (pipeline) {
      const query = readRouteQuery(crmRoutes.pipeline, url);
      return routeResponse(
        crmRoutes.pipeline,
        await getCrmPipeline(env.DB, tenant.id, query, modules.tracking),
      );
    }
    if (matchRoute(crmRoutes.saveStages, request, url)) {
      const body = await readRouteBody(crmRoutes.saveStages, request);
      return routeResponse(crmRoutes.saveStages, await saveCrmStages(env.DB, tenant.id, body));
    }
    if (matchRoute(crmRoutes.saveLostReasons, request, url)) {
      const body = await readRouteBody(crmRoutes.saveLostReasons, request);
      return routeResponse(
        crmRoutes.saveLostReasons,
        await saveCrmLostReasons(env.DB, tenant.id, body),
      );
    }
    if (matchRoute(followupRoutes.config, request, url))
      return routeResponse(followupRoutes.config, await getFollowupConfig(env.DB, tenant.id));
    if (matchRoute(followupRoutes.saveConfig, request, url)) {
      const body = await readRouteBody(followupRoutes.saveConfig, request);
      return routeResponse(followupRoutes.saveConfig, await saveFollowupConfig(env, tenant, body));
    }
    if (matchRoute(followupRoutes.templates, request, url)) {
      const { channelAccountId } = readRouteQuery(followupRoutes.templates, url);
      return routeResponse(
        followupRoutes.templates,
        await listFollowupTemplates(env, tenant, channelAccountId),
      );
    }
    return routeResponse(followupRoutes.jobs, await getFollowupJobs(env.DB, tenant.id));
  } catch (error) {
    return failure(error);
  }
}

export async function patchConversationCrm(
  request: Request,
  env: Env,
  tenantId: string,
  id: string,
  channel: string,
  actor: Actor,
  modules: { crm: boolean; followup: boolean },
  ctx?: ExecutionContext,
) {
  if (!modules.crm && !modules.followup) return disabled();
  try {
    const body = await readRouteBody(conversationCrmRoutes.update, request);
    return routeResponse(
      conversationCrmRoutes.update,
      await updateConversationCrm(
        env,
        tenantId,
        id,
        channel,
        actor,
        body,
        modules,
        conversionKey(request),
        ctx,
      ),
    );
  } catch (error) {
    return failure(error);
  }
}
