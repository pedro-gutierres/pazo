import { requireWorkspaceAuth, requireWorkspaceManager, assertModuleEnabled } from './route-auth';
import type { DispatchContext } from './dispatcher';
import {
  conversationCrmBody,
  conversionKey,
  crmStagesBody,
  followupConfigBody,
  FollowupProviderError,
  getCrmPipeline,
  getFollowupConfig,
  getFollowupJobs,
  listFollowupTemplates,
  lostReasonsBody,
  saveCrmLostReasons,
  saveCrmStages,
  saveFollowupConfig,
  updateConversationCrm,
  type Actor,
} from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';

const crmBodyLimit = 32 * 1024;
const followupBodyLimit = 64 * 1024;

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
  const path = url.pathname;
  const crm = [
    '/api/workspace/crm/pipeline',
    '/api/workspace/crm/stages',
    '/api/workspace/crm/lost-reasons',
  ];
  const followup = [
    '/api/workspace/followup/config',
    '/api/workspace/followup/templates',
    '/api/workspace/followup/jobs',
  ];
  const isCrm = crm.includes(path);
  if (!isCrm && !followup.includes(path)) return null;
  const {
    tenant,
    access: { modules },
  } =
    path === crm[0] && request.method === 'GET'
      ? await requireWorkspaceAuth(request, env, portal)
      : await requireWorkspaceManager(request, env, portal);
  assertModuleEnabled(isCrm ? modules.crm : modules.followup, 'Módulo desativado.');
  try {
    if (path === crm[0] && request.method === 'GET') {
      return jsonResponse(
        await getCrmPipeline(env.DB, tenant.id, url.searchParams, modules.tracking),
      );
    }
    if (path === crm[1] && request.method === 'PUT') {
      return jsonResponse(
        await saveCrmStages(
          env.DB,
          tenant.id,
          await readJsonBody(request, crmStagesBody, crmBodyLimit),
        ),
      );
    }
    if (path === crm[2] && request.method === 'PUT') {
      return jsonResponse(
        await saveCrmLostReasons(
          env.DB,
          tenant.id,
          await readJsonBody(request, lostReasonsBody, crmBodyLimit),
        ),
      );
    }
    if (path === followup[0] && request.method === 'GET') {
      return jsonResponse(await getFollowupConfig(env.DB, tenant.id));
    }
    if (path === followup[0] && request.method === 'PUT') {
      return jsonResponse(
        await saveFollowupConfig(
          env,
          tenant,
          await readJsonBody(request, followupConfigBody, followupBodyLimit),
        ),
      );
    }
    if (path === followup[1] && request.method === 'GET') {
      const rawAccountId = url.searchParams.get('channelAccountId');
      const channelAccountId =
        rawAccountId && /^\d+$/.test(rawAccountId) ? Number(rawAccountId) : undefined;
      return jsonResponse(await listFollowupTemplates(env, tenant, channelAccountId));
    }
    if (path === followup[2] && request.method === 'GET') {
      return jsonResponse(await getFollowupJobs(env.DB, tenant.id));
    }
    return jsonResponse({ error: 'Método inválido.' }, 405);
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
    const body = await readJsonBody(request, conversationCrmBody, crmBodyLimit);
    return jsonResponse(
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
