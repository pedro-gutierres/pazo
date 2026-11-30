import {
  instagramAccountForWorkspace,
  type InstagramAccount,
} from '../channels/instagram/instagram-accounts-repo';
import type { Env, Tenant } from '../shared/types';
import { commercialAccess, tenantConfig } from './access';
import { createSessionToken, hasAuthSecret, hashPassword, makeSessionCookie } from './auth';
import { getTenantById, getUserByEmail } from '../db';
import { jsonResponse } from '../shared/http';
import { generateUserSlug } from '../shared/slug';
import { accountOverviewPath } from '../shared/dashboard-navigation';
import { registrationTokenValid, validRegistrationEmail } from './registration-verification';
import { requireSession } from './api-auth';
import type { RequestPortalContext } from './portal-host';
import { parseWorkspaceModules } from './workspace-modules';
import { validAgendaAvailability } from '../agenda/readiness';
import { ruleSummary, loadWorkspaceRules } from '../rules/repository';

export async function registerAccount(request: Request, env: Env) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return jsonResponse({ error: 'Cadastro inválido.' }, 400);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const token = typeof body.verificationToken === 'string' ? body.verificationToken : '';
    if (
      !validRegistrationEmail(email) ||
      password.length < 8 ||
      password.length > 256 ||
      (body.confirmPassword !== undefined && body.confirmPassword !== password)
    ) {
      return jsonResponse({ error: 'Revise o e-mail e a senha.' }, 400);
    }
    if (!hasAuthSecret(env.AUTH_SECRET))
      return jsonResponse({ error: 'Cadastro temporariamente indisponível.' }, 503);
    const authSecret = env.AUTH_SECRET!.trim();
    if (await getUserByEmail(env.DB, email))
      return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);
    if (!(await registrationTokenValid(env.DB, email, token, authSecret))) {
      return jsonResponse(
        { error: 'Confirme seu e-mail com o código antes de criar a conta.' },
        403,
      );
    }

    const userSlug = generateUserSlug();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,plan_status,created_at) VALUES (?1,'',?2,?3,'','user',1,'free','free','active',?4)",
      ).bind(userSlug, email, hash, now),
      env.DB.prepare('DELETE FROM registration_verifications WHERE email = ?1').bind(email),
    ]);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');
    const session = await createSessionToken(
      {
        userId: user.id,
        userSlug,
        tenantId: '',
        activeWorkspaceSlug: '',
        email,
        name: '',
        role: 'user',
        sessionVersion: user.session_version ?? 1,
      },
      env.AUTH_SECRET,
    );
    return jsonResponse(
      {
        success: true,
        redirect: accountOverviewPath(userSlug),
        userSlug,
        user: { name: '', email, role: 'user', slug: userSlug, tenantId: '' },
      },
      201,
      { 'Set-Cookie': makeSessionCookie(session, new URL(request.url).protocol === 'https:') },
    );
  } catch (error) {
    if (error instanceof SyntaxError)
      return jsonResponse({ error: 'Não foi possível ler os dados enviados.' }, 400);
    if (String(error).includes('UNIQUE'))
      return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
    console.error('[REGISTER]', String(error));
    return jsonResponse({ error: 'Não foi possível concluir o cadastro.' }, 500);
  }
}

export async function handleOnboarding(
  request: Request,
  env: Env,
  tenant: Tenant,
  canManage: boolean,
) {
  const path = new URL(request.url).pathname;
  if (path === '/api/onboarding' && request.method === 'GET') {
    return jsonResponse({ access: await loadWorkspaceAccess(env.DB, tenant) });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!canManage)
    return jsonResponse({ error: 'Acesso exclusivo à administração do workspace.' }, 403);
  if (path === '/api/onboarding/agenda') {
    if (!parseWorkspaceModules(tenant).agenda)
      return jsonResponse({ error: 'A Agenda está desativada.' }, 403);
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonResponse({ error: 'Não foi possível ler os dados enviados.' }, 400);
    }
    const body =
      rawBody && typeof rawBody === 'object'
        ? (rawBody as { mode?: unknown; maintenanceAcknowledged?: unknown })
        : null;
    if (
      typeof body?.mode !== 'string' ||
      !['pazo', 'dedicated', 'external_manual'].includes(body.mode)
    )
      return jsonResponse({ error: 'Escolha como a agenda será utilizada.' }, 400);
    if (
      ['dedicated', 'external_manual'].includes(body.mode) &&
      body.maintenanceAcknowledged !== true
    ) {
      return jsonResponse(
        { error: 'Confirme como manterá os horários externos atualizados ou reservados.' },
        400,
      );
    }
    const result =
      await env.DB.prepare(`UPDATE tenants SET schedule_mode=?2,agenda_reviewed_at=?3,agenda_ready_at=?3
      WHERE id=?1 AND (${validAgendaAvailability})`)
        .bind(tenant.id, body.mode, new Date().toISOString())
        .run();
    if (!result.meta.changes)
      return jsonResponse(
        { error: 'Confira os dias e expedientes dos profissionais ativos na Agenda.' },
        409,
      );
    const updated = await getTenantById(env.DB, tenant.id);
    return jsonResponse({ access: await loadWorkspaceAccess(env.DB, updated ?? tenant) });
  }
  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}

export function publicWorkspaceAccess(
  tenant: Tenant,
  instagramAccount: InstagramAccount | null,
  rules: Awaited<ReturnType<typeof loadWorkspaceRules>>,
) {
  const now = Date.now();
  const whatsapp = commercialAccess(tenant, now, 'whatsapp', null, rules.whatsapp);
  const instagram = commercialAccess(tenant, now, 'instagram', instagramAccount, rules.instagram);
  const channelState = (access: typeof whatsapp, account_label: string | null) => ({
    ready: access.ready,
    enabled: access.enabled,
    can_operate: access.can_operate,
    connected: access.connected,
    account_label,
    rule: access.rule ? ruleSummary(access.rule) : null,
    requires_catalog: access.requires_catalog,
    can_simulate: access.can_simulate,
    requires_agenda: access.requires_agenda,
    blockers: access.blockers,
    readiness: access.readiness,
  });
  return {
    can_prepare: whatsapp.can_prepare,
    can_read_history: whatsapp.can_read_history,
    can_operate: whatsapp.can_operate || instagram.can_operate,
    readiness: whatsapp.readiness,
    modules: whatsapp.modules,
    team_structure: whatsapp.team_structure,
    settings_missing: whatsapp.settings_missing,
    schedule_mode: whatsapp.schedule_mode,
    setup: whatsapp.setup,
    channels: {
      whatsapp: channelState(
        whatsapp,
        whatsapp.connected
          ? tenant.wa_display_phone || tenant.wa_verified_name || 'Número ' + tenant.phone_number_id
          : null,
      ),
      instagram: channelState(
        instagram,
        instagram.connected && instagramAccount
          ? instagramAccount.username
            ? '@' + instagramAccount.username
            : instagramAccount.display_name || 'Conta ' + instagramAccount.external_account_id
          : null,
      ),
    },
  };
}

export async function loadWorkspaceAccess(db: D1Database, tenant: Tenant) {
  const [instagram, rules] = await Promise.all([
    instagramAccountForWorkspace(db, tenant.id),
    loadWorkspaceRules(db, tenant.id, tenantConfig(tenant)),
  ]);
  return publicWorkspaceAccess(tenant, instagram, rules);
}

export async function authenticatedBusiness(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
) {
  const context = await requireSession(request, env, portal);
  if ('response' in context) return context;
  return { ...context, access: commercialAccess(context.tenant) };
}
