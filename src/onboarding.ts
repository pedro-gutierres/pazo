import { instagramAccountForWorkspace, type InstagramAccount } from './repositories/instagram-accounts';
import type { Env, Tenant } from './types';
import { commercialAccess, tenantConfig } from './access';
import { createSessionToken, hashPassword, makeSessionCookie } from './auth';
import { getTenantById, getUserByEmail, isConfiguredPhoneNumberId, listProfessionals } from './db';
import { jsonResponse } from './http';
import { generateUserSlug } from './slug';
import { accountOverviewPath } from './dashboard-navigation';
import { registrationTokenValid, validRegistrationEmail } from './registration-verification';
import { requireSession } from './api-auth';
import { parseWorkspaceModules } from './workspace-modules';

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
      env.DB.prepare("INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,plan_status,created_at) VALUES (?1,'',?2,?3,'','user',1,'free','free','active',?4)")
        .bind(userSlug, email, hash, now),
      env.DB.prepare('DELETE FROM registration_verifications WHERE email = ?1').bind(email),
    ]);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');
    const session = await createSessionToken({
      userId: user.id, userSlug, tenantId: '', activeWorkspaceSlug: '',
      email, name: '', role: 'user',
    }, env.AUTH_SECRET);
    return jsonResponse({
      success: true, redirect: accountOverviewPath(userSlug), userSlug,
      user: { name: '', email, role: 'user', slug: userSlug, tenantId: '' },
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
  if (path === '/api/onboarding' && request.method === 'GET') {
    return jsonResponse({ access: await loadWorkspaceAccess(env.DB,tenant) });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!canManage) return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
  if (path === '/api/onboarding/agenda') {
    if (!parseWorkspaceModules(tenant).agenda) return jsonResponse({ error: 'A Agenda está desativada.' }, 403);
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
    const updated = await getTenantById(env.DB, tenant.id);
    return jsonResponse({ access: await loadWorkspaceAccess(env.DB,updated ?? tenant) });
  }
  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}

export function publicWorkspaceAccess(tenant: Tenant, instagramAccount?: InstagramAccount | null) {
  const now = Date.now();
  const config = tenantConfig(tenant);
  const instagramConnected = instagramAccount?.status === 'connected' && Boolean(instagramAccount.access_token_enc);
  const { plan, status, ready, objective, requires_agenda, blockers, ...access } = commercialAccess(tenant,now);
  const instagram = commercialAccess(tenant,now,'instagram',instagramConnected);
  const whatsappConnected = isConfiguredPhoneNumberId(tenant.phone_number_id) && Boolean(tenant.access_token_enc?.trim())
    && (tenant.wa_health_status === 'connected' || ((tenant.wa_health_status ?? 'unknown') === 'unknown' && access.readiness.whatsapp));
  return {
    ...access,
    can_activate: ready || instagram.ready,
    can_operate: access.can_operate || instagram.can_operate,
    setup: {
      has_offer: Array.isArray(config.procedure_items) && config.procedure_items.some(offer =>
        offer && offer.checked !== false && typeof offer.name === 'string' && !!offer.name.trim()
        && typeof offer.note === 'string' && !!offer.note.trim()),
      has_business_info: [config.hours, config.address, config.payment_methods, config.extra].some(
        value => typeof value === 'string' && !!value.trim()),
    },
    channels: {
      whatsapp: { ready, can_operate: access.can_operate, connected: whatsappConnected,
        account_label: tenant.wa_display_phone || tenant.wa_verified_name || null,
        objective, objective_configured: Boolean(config.channels?.whatsapp?.objective),
        requires_agenda, blockers, readiness: access.readiness },
      instagram: { ready: instagram.ready, can_operate: instagram.can_operate, connected: instagramConnected,
        account_label: instagramAccount?.username ? '@' + instagramAccount.username : instagramAccount?.display_name || null,
        conversion: instagram.readiness.conversion, objective: instagram.objective,
        objective_configured: Boolean(config.channels?.instagram?.objective), requires_agenda: instagram.requires_agenda,
        blockers: instagram.blockers, readiness: instagram.readiness },
    },
  };
}

export async function loadWorkspaceAccess(db: D1Database, tenant: Tenant) {
  const instagram = await instagramAccountForWorkspace(db,tenant.id);
  return publicWorkspaceAccess(tenant, instagram);
}

export async function authenticatedBusiness(request: Request, env: Env) {
  const context = await requireSession(request, env);
  if ('response' in context) return context;
  return { ...context, access: commercialAccess(context.tenant) };
}
