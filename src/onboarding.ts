import type { Env, Tenant } from './types';
import { commercialAccess, tenantConfig } from './access';
import { createSessionToken, getSessionFromRequest, hashPassword, isClinicAdminRole, makeSessionCookie, isSuperAdminAuthorized } from './auth';
import { getTenantById, getUserByEmail, getUserById, isCrucialConfigComplete, listProfessionals } from './db';
import { jsonResponse } from './http';
import { generateUserSlug } from './slug';
import { registrationTokenValid, validRegistrationEmail } from './registration-verification';
import { resolveWorkspace } from './workspace';

export async function registerAccount(request: Request, env: Env) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonResponse({ error: 'Cadastro inválido.' }, 400);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const token = typeof body.verificationToken === 'string' ? body.verificationToken : '';
    if (!validRegistrationEmail(email) || password.length < 8 || password.length > 256 || (body.confirmPassword !== undefined && body.confirmPassword !== password)) {
      return jsonResponse({ error: 'Revise o e-mail e a senha.' }, 400);
    }
    if (!env.AUTH_SECRET) return jsonResponse({ error: 'Cadastro temporariamente indisponível.' }, 503);
    if (await getUserByEmail(env.DB, email)) return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);
    if (!await registrationTokenValid(env.DB, email, token, env.AUTH_SECRET)) {
      return jsonResponse({ error: 'Confirme seu e-mail com o código antes de criar a conta.' }, 403);
    }

    const userSlug = generateUserSlug();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,created_at) VALUES (?1,'',?2,?3,'','admin',1,'free','free',?4)")
        .bind(userSlug, email, hash, now),
      env.DB.prepare('DELETE FROM registration_verifications WHERE email = ?1').bind(email),
    ]);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');
    const session = await createSessionToken({
      userId: user.id, userSlug, tenantId: '', activeWorkspaceSlug: '',
      email, name: '', role: 'admin',
    }, env.AUTH_SECRET);
    return jsonResponse({
      success: true, redirect: `/${userSlug}/home`, userSlug,
      user: { name: '', email, role: 'admin', slug: userSlug, tenantId: '' },
    }, 201, { 'Set-Cookie': makeSessionCookie(session, new URL(request.url).protocol === 'https:') });
  } catch (error) {
    if (error instanceof SyntaxError) return jsonResponse({ error: 'JSON inválido.' }, 400);
    if (String(error).includes('UNIQUE')) return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
    console.error('[REGISTER]', String(error));
    return jsonResponse({ error: 'Não foi possível concluir o cadastro.' }, 500);
  }
}

export async function handleOnboarding(request: Request, env: Env, tenant: Tenant, canManage: boolean) {
  const path = new URL(request.url).pathname;
  const response = async () => {
    const updated = await getTenantById(env.DB, tenant.id);
    return jsonResponse({ access: commercialAccess(updated!), trial_enabled: env.OPERATIONAL_TRIAL_ENABLED === 'true' });
  };
  // authenticatedBusiness already loaded the current workspace and its owner's plan.
  // Polling must not repeat the heavier entitlement query on every refresh.
  if (path === '/api/onboarding' && request.method === 'GET') {
    return jsonResponse({ access: commercialAccess(tenant), trial_enabled: env.OPERATIONAL_TRIAL_ENABLED === 'true' });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!canManage) return jsonResponse({ error: 'Somente o responsável pode preparar ou ativar o atendimento.' }, 403);
  const access = commercialAccess(tenant);
  if (path === '/api/onboarding/prepare') {
    if (tenant.commercial_status === 'free' && !tenant.plan_tier) {
      await env.DB.prepare("UPDATE tenants SET commercial_status='preparing' WHERE id=?1 AND commercial_status='free'").bind(tenant.id).run();
    }
    return response();
  }
  if (path === '/api/onboarding/review-training') {
    if (!isCrucialConfigComplete(tenantConfig(tenant))) return jsonResponse({ error: 'Salve os dados essenciais em Configurações do Negócio antes de revisar.' }, 409);
    await env.DB.prepare('UPDATE tenants SET training_reviewed_at=?2 WHERE id=?1').bind(tenant.id, new Date().toISOString()).run();
    return response();
  }
  if (path === '/api/onboarding/agenda') {
    if (!access.can_prepare) return jsonResponse({ error: 'Inicie a preparação do teste antes de configurar a agenda.' }, 403);
    let body: any;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'JSON inválido.' }, 400);
    }
    if (!['pazo', 'dedicated', 'external_manual'].includes(body?.mode)) return jsonResponse({ error: 'Escolha como a agenda será utilizada.' }, 400);
    if (['dedicated', 'external_manual'].includes(body.mode) && body.maintenanceAcknowledged !== true) {
      return jsonResponse({ error: 'Confirme como manterá os horários externos atualizados ou reservados.' }, 400);
    }
    const professionals = await listProfessionals(env.DB, tenant.id, true);
    if (!professionals.length) return jsonResponse({ error: 'Cadastre pelo menos um profissional e seu expediente na Agenda.' }, 409);
    const minutes = (time: string | null) => {
      if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
      return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    };
    for (const professional of professionals) {
      let days: unknown;
      try {
        days = JSON.parse(professional.working_days);
      } catch {
        days = null;
      }
      const start = minutes(professional.start_hour),
        end = minutes(professional.end_hour);
      const pauseStart = minutes(professional.break_start),
        pauseEnd = minutes(professional.break_end);
      if (
        !Array.isArray(days) ||
        !days.length ||
        !days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ||
        start === null ||
        end === null ||
        start >= end ||
        ((professional.break_start || professional.break_end) && (pauseStart === null || pauseEnd === null || pauseStart >= pauseEnd || pauseStart < start || pauseEnd > end))
      )
        return jsonResponse({ error: `Revise dias, expediente e intervalo de ${professional.name}.` }, 409);
    }
    await env.DB.prepare('UPDATE tenants SET schedule_mode=?2,agenda_ready_at=?3 WHERE id=?1').bind(tenant.id, body.mode, new Date().toISOString()).run();
    return response();
  }
  if (path === '/api/onboarding/start-paid') {
    const canActivate = access.status === 'active' || (access.status === 'free' && access.tiered) || (access.status === 'preparing' && tenant.plan_tier === 'free');
    if (!canActivate || !Object.values(access.readiness).every(Boolean)) return jsonResponse({ error: 'Conclua a preparação e confirme a validade do plano.' }, 409);
    await env.DB.prepare("UPDATE tenants SET operational_enabled=1,commercial_status=CASE WHEN commercial_status='preparing' AND plan_tier='free' THEN 'free' ELSE commercial_status END WHERE id=?1").bind(tenant.id).run();
    return response();
  }
  if (path === '/api/onboarding/activate') {
    if (tenant.trial_started_at) return response(); // idempotent: never grant another trial
    if (tenant.plan_tier) return jsonResponse({ error: 'Ative o atendimento do seu plano na preparação.' }, 409);
    if (env.OPERATIONAL_TRIAL_ENABLED !== 'true') return jsonResponse({ error: 'Ativação do teste ainda não disponível.' }, 503);
    if (tenant.commercial_status !== 'preparing' || !Object.values(access.readiness).every(Boolean)) {
      return jsonResponse({ error: 'Conclua os dados do negócio, diagnóstico do WhatsApp e preparação da agenda.', access }, 409);
    }
    const now = new Date();
    const end = new Date(now.getTime() + 168 * 60 * 60 * 1000);
    await env.DB.prepare(`UPDATE tenants SET commercial_status='trial',plan_status='trial',trial_started_at=?2,
      trial_ends_at=?3,trial_messages_used=0,trial_messages_limit=100,operational_enabled=1
      WHERE id=?1 AND commercial_status='preparing' AND trial_started_at IS NULL`)
      .bind(tenant.id, now.toISOString(), end.toISOString())
      .run();
    return response();
  }
  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}

export async function authenticatedBusiness(request: Request, env: Env) {
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) return { response: jsonResponse({ error: 'Não autenticado.' }, 401) };
  const user = await getUserById(env.DB, session.userId);
  if (!user || user.active === 0) return { response: jsonResponse({ error: 'Sessão encerrada ou usuário pausado.' }, 401) };
  if (isSuperAdminAuthorized(user.email, user.role, env)) return { response: jsonResponse({ error: 'Acesso exclusivo aos relatórios da plataforma.' }, 403) };

  const url = new URL(request.url);
  // Determinar o workspace solicitado via query, header ou sessão
  const requestedWorkspace =
    url.searchParams.get('w') ||
    url.searchParams.get('workspace') ||
    request.headers.get('X-Workspace-Id') ||
    request.headers.get('X-Workspace-Slug') ||
    session.activeWorkspaceSlug ||
    session.tenantId ||
    user.tenant_id;

  if (!requestedWorkspace) {
    return { response: jsonResponse({ error: 'Nenhum workspace selecionado.', code: 'NO_WORKSPACE' }, 400) };
  }

  const workspace = await resolveWorkspace(env.DB, requestedWorkspace);
  if (!workspace || workspace.active !== 1) {
    return { response: jsonResponse({ error: 'Workspace inativo ou não encontrado.', code: 'WORKSPACE_NOT_FOUND' }, 404) };
  }

  // Verificar associação em workspace_members
  const member = await env.DB.prepare(
    'SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2'
  ).bind(workspace.id, user.id).first<{ role: string }>();

  const isOwner = workspace.owner_user_id === user.id || member?.role === 'owner';
  const hasAccess = Boolean(isOwner || member || user.tenant_id === workspace.id);

  if (!hasAccess) {
    return { response: jsonResponse({ error: 'Você não possui acesso a este workspace.', code: 'ACCESS_DENIED' }, 403) };
  }

  // Carregar dados de assinatura e cotas da conta do criador do workspace
  const ownerUser = workspace.owner_user_id ? await getUserById(env.DB, workspace.owner_user_id) : user;
  const effectiveTenant: Tenant = {
    ...workspace,
    plan_tier: ownerUser?.plan_tier && ownerUser.plan_tier !== 'free'
      ? ownerUser.plan_tier
      : (workspace.plan_tier === 'pro' || workspace.plan_tier === 'ultra')
      ? workspace.plan_tier
      : (workspace.commercial_status === 'legacy' && !workspace.plan_tier) || workspace.plan_tier === null
      ? null
      : workspace.plan_tier || ownerUser?.plan_tier || 'free',
    plan_offer_id: (workspace.plan_tier === 'pro' || workspace.plan_tier === 'ultra' || (ownerUser?.plan_tier && ownerUser.plan_tier !== 'free'))
      ? (ownerUser?.plan_offer_id && ownerUser.plan_offer_id !== 'free-v1'
          ? ownerUser.plan_offer_id
          : workspace.plan_offer_id && workspace.plan_offer_id !== 'free-v1'
          ? workspace.plan_offer_id
          : `${(ownerUser?.plan_tier && ownerUser.plan_tier !== 'free') ? ownerUser.plan_tier : workspace.plan_tier}-v1`)
      : (ownerUser?.plan_offer_id || workspace.plan_offer_id || 'free-v1'),
    paddle_customer_id: workspace.paddle_customer_id ?? ownerUser?.paddle_customer_id,
    paddle_subscription_id: workspace.paddle_subscription_id ?? ownerUser?.paddle_subscription_id,
    subscription_starts_at: workspace.subscription_starts_at ?? ownerUser?.subscription_starts_at,
    subscription_ends_at: workspace.subscription_ends_at ?? ownerUser?.subscription_ends_at,
    billing_cycle: workspace.billing_cycle ?? ownerUser?.billing_cycle,
    auto_renew: workspace.auto_renew ?? ownerUser?.auto_renew ?? 1,
    commercial_status: ownerUser?.commercial_status === 'active' || workspace.commercial_status === 'active'
      ? 'active'
      : workspace.commercial_status === 'legacy'
      ? 'legacy'
      : workspace.commercial_status === 'trial'
      ? 'trial'
      : workspace.commercial_status === 'preparing'
      ? 'preparing'
      : (ownerUser?.commercial_status as any) || workspace.commercial_status || 'free',
    quota_anchor_at: workspace.quota_anchor_at ?? ownerUser?.quota_anchor_at,
    quota_bridge_at: workspace.quota_bridge_at ?? ownerUser?.quota_bridge_at,
    plan_price_id: workspace.plan_price_id ?? ownerUser?.plan_price_id,
    paid_transaction_id: workspace.paid_transaction_id ?? ownerUser?.paid_transaction_id,
    paid_access_revoked: workspace.paid_access_revoked ?? ownerUser?.paid_access_revoked ?? 0,
    billing_status: workspace.billing_status ?? ownerUser?.billing_status,
    billing_event_at: workspace.billing_event_at ?? ownerUser?.billing_event_at,
    billing_next_at: workspace.billing_next_at ?? ownerUser?.billing_next_at,
    renewal_canceled_at: workspace.renewal_canceled_at ?? ownerUser?.renewal_canceled_at,
    plan_status: workspace.plan_status ?? ownerUser?.plan_status,
  };

  const canManage = isClinicAdminRole(user.email, user.role, env);

  return {
    tenant: effectiveTenant,
    user,
    isOwner,
    canManage,
    access: commercialAccess(effectiveTenant),
  };
}
