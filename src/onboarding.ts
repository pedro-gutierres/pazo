import type { Env, Tenant } from './types';
import { commercialAccess, tenantConfig } from './access';
import { createSessionToken, getSessionFromRequest, hashPassword, isClinicAdminRole, makeSessionCookie, isSuperAdminAuthorized } from './auth';
import { getTenantById, getUserByEmail, getUserById, isCrucialConfigComplete, listProfessionals } from './db';
import { jsonResponse } from './http';
import { sendWelcomeEmail } from './email';
import { generateUserSlug, generateWorkspaceSlug } from './slug';
import { resolveWorkspace } from './workspace';

export async function registerAccount(request: Request, env: Env) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonResponse({ error: 'Cadastro inválido.' }, 400);
    const field = (key: string) => (typeof body[key] === 'string' ? String(body[key]).trim() : '');
    const adminName = field('adminName'),
      email = field('email').toLowerCase();
    const rawKind = body.businessKind;
    const kind = typeof rawKind === 'string' ? rawKind.trim() : 'solo';
    const rawSector = body.businessSectors ?? body.businessSector;
    const selected = Array.isArray(rawSector) ? [...new Set(rawSector)] : rawSector !== undefined ? [rawSector] : [];
    const sector =
      selected.length === 2 && selected.includes('dentistry') && selected.includes('aesthetics')
        ? 'both'
        : selected.length === 1 && typeof selected[0] === 'string'
          ? selected[0]
          : '';
    const clinicName = field('clinicName') || (kind === 'solo' ? adminName : ('Clínica ' + adminName.split(' ')[0]).slice(0, 120));
    const shouldCreateInitialWorkspace = Boolean(
      body.clinicName || body.businessKind || body.businessSectors || body.businessSector || body.createInitialWorkspace
    );
    const external = body.usesExternalSchedule ?? false,
      system = field('existingSystem');
    const password = typeof body.password === 'string' ? body.password : '';
    const phone = field('phone');

    if (
      adminName.length < 2 ||
      adminName.length > 120 ||
      clinicName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      password.length < 8 ||
      password.length > 256 ||
      (body.confirmPassword !== undefined && body.confirmPassword !== password) ||
      (phone && !/^\d{10,15}$/.test(phone.replace(/\D/g, ''))) ||
      typeof external !== 'boolean' ||
      (external && !system) ||
      system.length > 120
    ) {
      return jsonResponse({ error: 'Revise seu nome, e-mail e confirmação da senha.' }, 400);
    }

    if (shouldCreateInitialWorkspace) {
      if (!['solo', 'clinic'].includes(kind) || !['dentistry', 'aesthetics', 'both'].includes(sector)) {
        return jsonResponse({ error: 'Revise seu perfil e área de atuação.' }, 400);
      }
    }
    if (await getUserByEmail(env.DB, email)) return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);

    const userSlug = generateUserSlug();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();

    const workspaceId = shouldCreateInitialWorkspace ? `negocio-${crypto.randomUUID()}` : '';
    const workspaceSlug = shouldCreateInitialWorkspace ? generateWorkspaceSlug() : '';

    const batchStatements: any[] = [];

    if (shouldCreateInitialWorkspace) {
      const dentistry = ['Limpeza e Profilaxia', 'Clareamento Dental', 'Avaliação de Implante'];
      const aesthetics = ['Toxina Botulínica (Botox)', 'Preenchimento Labial', 'Bioestimulador de Colágeno'];
      const items = [
        ...(sector !== 'aesthetics' ? dentistry.map((name) => ({ name, category: 'odonto' })) : []),
        ...(sector !== 'dentistry' ? aesthetics.map((name) => ({ name, category: 'estetica' })) : []),
      ];
      const config = JSON.stringify({
        clinic_name: clinicName,
        doctor_name: adminName,
        hours: 'Segunda a Sexta, das 08:00 às 18:00',
        initial_consultation: { duration: '30 min', price: 'A confirmar na clínica', details: 'Avaliação inicial completa' },
        procedures: items.map((p) => p.name),
        procedure_items: items.map((p) => ({ ...p, checked: true, duration: '45 min' })),
      });

      batchStatements.push(
        env.DB.prepare(`INSERT INTO tenants (id, slug, name, phone_number_id, contact_email, admin_phone, responsible_name,
          bot_config, active, commercial_status, business_kind, business_sector, uses_external_schedule, existing_system,
          trial_ends_at, trial_messages_used, trial_messages_limit, billing_cycle, training_reviewed_at, schedule_mode, agenda_ready_at, business_sectors, plan_tier, created_at)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,1,'preparing',?9,?10,?11,?12,NULL,0,100,NULL,?13,?14,?15,?16,'free',?13)`)
          .bind(
            workspaceId,
            workspaceSlug,
            clinicName,
            `unconfigured:${workspaceId}`,
            email,
            phone || null,
            adminName,
            config,
            kind,
            sector === 'both' ? 'dentistry' : sector,
            external ? 1 : 0,
            external ? system : null,
            now,
            external ? 'external_manual' : 'pazo',
            external ? null : now,
            sector
          ),
        env.DB.prepare("INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,created_at) VALUES (?1,?2,?3,?4,?5,'admin',1,'free','free',?6)")
          .bind(userSlug, workspaceId, email, hash, adminName, now),
        env.DB.prepare(`INSERT INTO professionals (tenant_id,name,specialty,working_days,start_hour,end_hour,break_start,break_end,procedures_json,color,active)
          VALUES (?1,?2,?3,'[1,2,3,4,5]','08:00','18:00','12:00','13:00','[]','#10b981',1)`)
          .bind(workspaceId, adminName, sector === 'both' ? 'Odontologia e Estética' : sector === 'dentistry' ? 'Odontologia Geral' : 'Estética Avançada'),
        ...(!external ? [env.DB.prepare('UPDATE tenants SET agenda_ready_at=?2 WHERE id=?1').bind(workspaceId, now)] : [])
      );
    } else {
      batchStatements.push(
        env.DB.prepare("INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,created_at) VALUES (?1,'',?2,?3,?4,'admin',1,'free','free',?5)")
          .bind(userSlug, email, hash, adminName, now)
      );
    }

    await env.DB.batch(batchStatements);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');

    if (shouldCreateInitialWorkspace) {
      await env.DB.batch([
        env.DB.prepare('UPDATE tenants SET owner_user_id = ?1 WHERE id = ?2').bind(user.id, workspaceId),
        env.DB.prepare("INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, 'owner', ?3)").bind(workspaceId, user.id, now),
      ]);
    }

    // Processar convites pendentes caso alguém tenha liberado acesso prévio para este e-mail
    const { results: pendingInvites } = await env.DB.prepare(
      'SELECT id, workspace_id, role FROM workspace_invites WHERE email = ?1'
    ).bind(email).all<{ id: string; workspace_id: string; role: string }>();

    if (pendingInvites && pendingInvites.length > 0) {
      const inviteStatements = pendingInvites.flatMap((inv) => [
        env.DB.prepare(
          'INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4)'
        ).bind(inv.workspace_id, user.id, inv.role, now),
        env.DB.prepare('DELETE FROM workspace_invites WHERE id = ?1').bind(inv.id),
      ]);
      await env.DB.batch(inviteStatements);
    }

    try {
      const emailRes = await sendWelcomeEmail(env, email, adminName);
      if (!emailRes.success) {
        console.error('[WELCOME_EMAIL_FAILED]', email, emailRes.error);
      }
    } catch (err) {
      console.error('[WELCOME_EMAIL_EXCEPTION]', email, String(err));
    }

    const token = await createSessionToken(
      {
        userId: user.id,
        userSlug,
        tenantId: workspaceId,
        activeWorkspaceSlug: workspaceSlug,
        email,
        name: adminName,
        role: 'admin',
      },
      env.AUTH_SECRET
    );

    const redirectUrl = `/${userSlug}/home`;

    return jsonResponse(
      {
        success: true,
        redirect: redirectUrl,
        userSlug,
        tenantId: workspaceId || undefined,
        workspaceSlug: workspaceSlug || undefined,
        user: { name: adminName, email, role: 'admin', slug: userSlug, tenantId: workspaceId },
      },
      201,
      { 'Set-Cookie': makeSessionCookie(token, new URL(request.url).protocol === 'https:') }
    );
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
  if (path === '/api/onboarding' && request.method === 'GET') return response();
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
    if (!isCrucialConfigComplete(tenantConfig(tenant))) return jsonResponse({ error: 'Salve os campos obrigatórios do treinamento antes de revisar.' }, 409);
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
      return jsonResponse({ error: 'Conclua treinamento, diagnóstico do WhatsApp e preparação da agenda.', access }, 409);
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
    plan_tier: workspace.plan_tier !== undefined ? workspace.plan_tier : ownerUser?.plan_tier,
    plan_offer_id: workspace.plan_offer_id !== undefined ? workspace.plan_offer_id : ownerUser?.plan_offer_id,
    paddle_customer_id: workspace.paddle_customer_id ?? ownerUser?.paddle_customer_id,
    paddle_subscription_id: workspace.paddle_subscription_id ?? ownerUser?.paddle_subscription_id,
    subscription_starts_at: workspace.subscription_starts_at ?? ownerUser?.subscription_starts_at,
    subscription_ends_at: workspace.subscription_ends_at ?? ownerUser?.subscription_ends_at,
    billing_cycle: workspace.billing_cycle ?? ownerUser?.billing_cycle,
    auto_renew: workspace.auto_renew ?? ownerUser?.auto_renew,
    commercial_status: workspace.commercial_status !== undefined ? workspace.commercial_status : (ownerUser?.commercial_status as any),
    quota_anchor_at: workspace.quota_anchor_at ?? ownerUser?.quota_anchor_at,
    quota_bridge_at: workspace.quota_bridge_at ?? ownerUser?.quota_bridge_at,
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
