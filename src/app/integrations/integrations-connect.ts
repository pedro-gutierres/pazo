// Ligar e desligar integrações: confere quem pode (dono/gestor do negócio, ou a própria pessoa
// na ligação por pessoa) e delega o login OAuth à base de integrações.
import { getBusinessPersonById, type RequestPortalContext } from '../../account';
import { listProfessionals } from '../../agenda';
import {
  configuredOAuthAdapter,
  disconnectIntegrationConnection,
  findIntegrationConnection,
  findPendingIntegrationOAuth,
  finishIntegrationOAuth,
  type IntegrationEnv,
  type IntegrationRuntime,
  listIntegrationConnections,
  type MercadoPagoSettingsInput,
  OAUTH_INTEGRATION_PROVIDERS,
  type OAuthIntegrationProvider,
  type OAuthProviderAdapter,
  providerAllowsPerson,
  saveIntegrationSettings,
  startIntegrationOAuth,
  type WorkspaceIntegration,
} from '../../integrations';
import { AppError } from '../../shared/errors';
import { queueUpcomingForCalendar } from './integrations-calendar';
import { readMercadoPagoSettings } from './online-payments';
import { authorizeWorkspace } from '../workspace/workspace-session';

interface ConnectingWorkspace {
  tenant: { id: string };
  canManageWorkspace: boolean;
}

/** Ligação do negócio: só quem gerencia. Ligação da pessoa: quem gerencia ou ela mesma. */
async function assertCanManageConnection(
  db: D1Database,
  provider: OAuthIntegrationProvider,
  workspace: ConnectingWorkspace,
  userId: number,
  personId: number | null,
) {
  if (personId === null) {
    if (!workspace.canManageWorkspace)
      throw new AppError(403, 'ACCESS_DENIED', 'Só quem cuida do negócio pode conectar isso.');
    return;
  }
  if (!providerAllowsPerson(provider))
    throw new AppError(400, 'PERSON_NOT_ALLOWED', 'Essa conexão é do negócio, não de uma pessoa.');
  const person = await getBusinessPersonById(db, workspace.tenant.id, personId);
  if (!person?.active)
    throw new AppError(404, 'PERSON_NOT_FOUND', 'Não achei essa pessoa na equipe.');
  if (!workspace.canManageWorkspace && person.user_id !== userId)
    throw new AppError(403, 'ACCESS_DENIED', 'Só a própria pessoa ou quem cuida do negócio.');
}

export async function startIntegrationConnect(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter,
  params: {
    workspace: ConnectingWorkspace;
    userId: number;
    personId: number | null;
    mainOrigin: string;
    finishOrigin: string;
    returnTo: string;
  },
): Promise<string> {
  await assertCanManageConnection(
    runtime.db,
    adapter.provider,
    params.workspace,
    params.userId,
    params.personId,
  );
  return startIntegrationOAuth(runtime, adapter, {
    tenantId: params.workspace.tenant.id,
    userId: params.userId,
    personId: params.personId,
    mainOrigin: params.mainOrigin,
    finishOrigin: params.finishOrigin,
    returnTo: params.returnTo,
  });
}

/**
 * Segunda perna do login, com a sessão do portal de quem começou. Devolve o endereço de
 * volta ao painel, ou `null` quando o login não serve mais.
 */
export async function finishIntegrationConnect(
  runtime: IntegrationRuntime,
  provider: OAuthIntegrationProvider,
  params: { state: string; userId: number; portal: RequestPortalContext },
): Promise<string | null> {
  const pending = await findPendingIntegrationOAuth(
    runtime.db,
    provider,
    params.state,
    runtime.now(),
  );
  if (!pending || pending.userId !== params.userId) return null;
  const workspace = await authorizeWorkspace(
    runtime.db,
    pending.tenantId,
    params.userId,
    params.portal,
  );
  await assertCanManageConnection(runtime.db, provider, workspace, params.userId, pending.personId);
  const finished = await finishIntegrationOAuth(runtime, provider, params);
  if (
    finished &&
    provider === 'google_calendar' &&
    new URL(finished.url).searchParams.get('integration_result') === 'connected'
  )
    await queueUpcomingForCalendar(runtime.db, finished.tenantId, finished.personId, runtime.now());
  return finished?.url ?? null;
}

export async function disconnectIntegration(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter | null,
  provider: OAuthIntegrationProvider,
  params: {
    workspace: ConnectingWorkspace;
    userId: number;
    personId: number | null;
  },
): Promise<void> {
  await assertCanManageConnection(
    runtime.db,
    provider,
    params.workspace,
    params.userId,
    params.personId,
  );
  const connection = await findIntegrationConnection(
    runtime.db,
    params.workspace.tenant.id,
    provider,
    params.personId,
  );
  if (!connection || connection.status === 'disconnected') return;
  await disconnectIntegrationConnection(runtime, adapter, connection);
}

type ConnectionRow = Awaited<ReturnType<typeof listIntegrationConnections>>[number];

const connectionView = (connection: ConnectionRow | undefined) => ({
  status: connection?.status ?? ('disconnected' as const),
  account: connection?.status === 'disconnected' ? null : (connection?.display_label ?? null),
});

/**
 * Serviços configurados neste ambiente, com a ligação do negócio (sem pessoa). No Google
 * Agenda, também cada pessoa ativa com agenda e a ligação dela.
 */
export async function listWorkspaceIntegrations(
  db: D1Database,
  env: IntegrationEnv,
  tenantId: string,
): Promise<WorkspaceIntegration[]> {
  const connections = await listIntegrationConnections(db, tenantId);
  const configured = OAUTH_INTEGRATION_PROVIDERS.filter((provider) =>
    configuredOAuthAdapter(env, provider),
  );
  const people = configured.includes('google_calendar')
    ? await listProfessionals(db, tenantId, true)
    : [];
  return configured.map((provider) => {
    const own = (personId: number | null) =>
      connections.find((row) => row.provider === provider && row.person_id === personId);
    return {
      provider,
      ...connectionView(own(null)),
      settings:
        provider === 'mercadopago' ? readMercadoPagoSettings(own(null)?.settings_json) : null,
      ...(provider === 'google_calendar'
        ? {
            people: people.map((person) => ({
              person_id: Number(person.id),
              name: person.name,
              ...connectionView(own(Number(person.id))),
            })),
          }
        : {}),
    };
  });
}

/** Parcelas e validade do link do pedido: só quem cuida do negócio, com o Mercado Pago ligado. */
export async function saveMercadoPagoSettings(
  db: D1Database,
  workspace: ConnectingWorkspace,
  settings: MercadoPagoSettingsInput,
  now: number,
): Promise<void> {
  if (!workspace.canManageWorkspace)
    throw new AppError(403, 'ACCESS_DENIED', 'Só quem cuida do negócio pode mudar isso.');
  const connection = await findIntegrationConnection(db, workspace.tenant.id, 'mercadopago', null);
  if (!connection || connection.status === 'disconnected')
    throw new AppError(409, 'INTEGRATION_NOT_CONNECTED', 'Conecte o Mercado Pago primeiro.');
  await saveIntegrationSettings(
    db,
    workspace.tenant.id,
    connection.id,
    JSON.stringify(settings),
    now,
  );
}
