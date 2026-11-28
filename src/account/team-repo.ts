// Repositório e regras de negócio da gestão de equipes e convites por link mágico.
import type {
  AccountTeamRecord,
  Env,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamRole,
} from '../shared/types';
import { getUserByEmail, type UserRecord } from '../db';
import { generateUserSlug } from '../shared/slug';
import { hashPassword, verifyPassword } from './auth';
import { sendTeamInviteEmail } from './email';
import { resolveBaseDomain, teamPortalOrigin } from './portal-host';
import { validateTeamSlug } from './team-slug';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class TeamError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'TeamError';
  }
}

export function teamRoleLabel(role: TeamRole): string {
  return role === 'admin' ? 'Gestor' : 'Atendente';
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateInviteToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashInviteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getTeamByOwner(
  db: D1Database,
  ownerUserId: number,
): Promise<AccountTeamRecord | null> {
  return db
    .prepare(
      'SELECT id, owner_user_id, name, slug, created_at, updated_at FROM account_teams WHERE owner_user_id = ?1',
    )
    .bind(ownerUserId)
    .first<AccountTeamRecord>();
}

export async function getTeamBySlug(
  db: D1Database,
  slug: string,
): Promise<AccountTeamRecord | null> {
  return db
    .prepare(
      'SELECT id, owner_user_id, name, slug, created_at, updated_at FROM account_teams WHERE slug = ?1',
    )
    .bind(slug.trim().toLowerCase())
    .first<AccountTeamRecord>();
}

export async function checkTeamSlugAvailability(
  db: D1Database,
  ownerUserId: number,
  rawSlug: string,
): Promise<{ available: boolean; slug: string; error?: string }> {
  const validation = validateTeamSlug(rawSlug);
  if (!validation.valid) {
    return { available: false, slug: validation.slug, error: validation.error };
  }
  const existing = await db
    .prepare('SELECT owner_user_id FROM account_teams WHERE slug = ?1')
    .bind(validation.slug)
    .first<{ owner_user_id: number }>();
  if (existing && existing.owner_user_id !== ownerUserId) {
    return {
      available: false,
      slug: validation.slug,
      error: 'Este endereço já está em uso por outra equipe.',
    };
  }
  return { available: true, slug: validation.slug };
}

export async function upsertAccountTeam(
  db: D1Database,
  ownerUserId: number,
  input: { name?: unknown; slug?: unknown; confirmSlugChange?: unknown },
): Promise<{ team: AccountTeamRecord; created: boolean; slugChanged: boolean }> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new TeamError('O nome da equipe deve ter entre 2 e 80 caracteres.', 400);
  }
  const rawSlug = typeof input.slug === 'string' ? input.slug : '';
  const validation = validateTeamSlug(rawSlug);
  if (!validation.valid) {
    throw new TeamError(validation.error, 400);
  }
  const slug = validation.slug;

  const existing = await getTeamByOwner(db, ownerUserId);
  const slugChanged = Boolean(existing && existing.slug !== slug);
  if (slugChanged && input.confirmSlugChange !== true) {
    throw new TeamError(
      'Ao alterar o subdomínio, o endereço anterior deixará de funcionar imediatamente. Confirme para continuar.',
      409,
      'SLUG_CHANGE_CONFIRM_REQUIRED',
    );
  }

  const taken = await db
    .prepare('SELECT owner_user_id FROM account_teams WHERE slug = ?1')
    .bind(slug)
    .first<{ owner_user_id: number }>();
  if (taken && taken.owner_user_id !== ownerUserId) {
    throw new TeamError('Este endereço já está em uso por outra equipe.', 409, 'SLUG_TAKEN');
  }

  const now = new Date().toISOString();
  try {
    if (existing) {
      await db
        .prepare(
          'UPDATE account_teams SET name = ?1, slug = ?2, updated_at = ?3 WHERE id = ?4 AND owner_user_id = ?5',
        )
        .bind(name, slug, now, existing.id, ownerUserId)
        .run();
      const updated = await getTeamByOwner(db, ownerUserId);
      if (!updated) throw new TeamError('Equipe não encontrada.', 404);
      return { team: updated, created: false, slugChanged };
    }

    const teamId = `team-${crypto.randomUUID()}`;
    await db
      .prepare(
        'INSERT INTO account_teams (id, owner_user_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)',
      )
      .bind(teamId, ownerUserId, name, slug, now)
      .run();
    const created = await getTeamByOwner(db, ownerUserId);
    if (!created) throw new TeamError('Não foi possível criar a equipe.', 500);
    return { team: created, created: true, slugChanged: false };
  } catch (err) {
    if (err instanceof TeamError) throw err;
    if (String(err).includes('UNIQUE')) {
      throw new TeamError('Este endereço já está em uso por outra equipe.', 409, 'SLUG_TAKEN');
    }
    throw err;
  }
}

function parseWorkspaceIdArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

async function listOwnerWorkspaces(db: D1Database, ownerUserId: number) {
  const { results } = await db
    .prepare(
      'SELECT id, slug, name, created_at FROM tenants WHERE owner_user_id = ?1 AND active = 1 ORDER BY created_at DESC, id',
    )
    .bind(ownerUserId)
    .all<{ id: string; slug: string | null; name: string; created_at: string }>();
  return results.map((w) => ({
    id: w.id,
    slug: w.slug || w.id,
    name: w.name,
    created_at: w.created_at,
  }));
}

async function validateWorkspaceScope(
  db: D1Database,
  ownerUserId: number,
  allWorkspacesRaw: unknown,
  workspaceIdsRaw: unknown,
): Promise<{ allWorkspaces: boolean; workspaceIds: string[] }> {
  const allWorkspaces = allWorkspacesRaw === true;
  if (allWorkspaces) return { allWorkspaces: true, workspaceIds: [] };

  if (!Array.isArray(workspaceIdsRaw)) {
    throw new TeamError('Selecione pelo menos um negócio ou marque "Todos os negócios".', 400);
  }
  const uniqueIds = Array.from(
    new Set(
      workspaceIdsRaw
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim()),
    ),
  );
  if (uniqueIds.length === 0) {
    throw new TeamError('Selecione pelo menos um negócio ou marque "Todos os negócios".', 400);
  }
  const owned = await listOwnerWorkspaces(db, ownerUserId);
  const ownedSet = new Set(owned.map((w) => w.id));
  const invalid = uniqueIds.find((id) => !ownedSet.has(id));
  if (invalid) {
    throw new TeamError('Um ou mais negócios selecionados não pertencem à sua conta.', 400);
  }
  return { allWorkspaces: false, workspaceIds: uniqueIds };
}

export async function listTeamDetails(
  db: D1Database,
  env: Pick<Env, 'APP_BASE_DOMAIN'>,
  url: URL,
  ownerUserId: number,
) {
  const [team, workspaces] = await Promise.all([
    getTeamByOwner(db, ownerUserId),
    listOwnerWorkspaces(db, ownerUserId),
  ]);
  const baseDomain = resolveBaseDomain(env);
  const activeWsIds = new Set(workspaces.map((w) => w.id));

  if (!team) {
    return {
      team: null,
      portalUrl: null,
      baseDomain,
      workspaces,
      members: [] as TeamMemberSummary[],
      invites: [] as (TeamInviteSummary & { expired: boolean })[],
    };
  }

  const [{ results: memberRows }, { results: wsLinkRows }, { results: inviteRows }] =
    await Promise.all([
      db
        .prepare(`
      SELECT tm.id, tm.user_id, u.name, u.email, tm.role, tm.all_workspaces, tm.created_at
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ?1
      ORDER BY tm.created_at ASC
    `)
        .bind(team.id)
        .all<{
          id: string;
          user_id: number;
          name: string;
          email: string;
          role: TeamRole;
          all_workspaces: number;
          created_at: string;
        }>(),
      db
        .prepare(`
      SELECT tmw.team_member_id, tmw.workspace_id
      FROM team_member_workspaces tmw
      JOIN team_members tm ON tm.id = tmw.team_member_id
      WHERE tm.team_id = ?1
    `)
        .bind(team.id)
        .all<{ team_member_id: string; workspace_id: string }>(),
      db
        .prepare(`
      SELECT id, name, email, role, all_workspaces, workspace_ids_json, expires_at, created_at
      FROM team_invites
      WHERE team_id = ?1
      ORDER BY created_at DESC
    `)
        .bind(team.id)
        .all<{
          id: string;
          name: string;
          email: string;
          role: TeamRole;
          all_workspaces: number;
          workspace_ids_json: string;
          expires_at: string;
          created_at: string;
        }>(),
    ]);

  const wsByMember = new Map<string, string[]>();
  for (const link of wsLinkRows) {
    if (!activeWsIds.has(link.workspace_id)) continue;
    const list = wsByMember.get(link.team_member_id) ?? [];
    list.push(link.workspace_id);
    wsByMember.set(link.team_member_id, list);
  }

  const members: TeamMemberSummary[] = memberRows.map((row) => ({
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    email: row.email,
    role: row.role,
    all_workspaces: row.all_workspaces === 1,
    workspace_ids: row.all_workspaces === 1 ? [] : (wsByMember.get(row.id) ?? []),
    created_at: row.created_at,
  }));

  const now = Date.now();
  const invites = inviteRows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    all_workspaces: row.all_workspaces === 1,
    workspace_ids:
      row.all_workspaces === 1
        ? []
        : parseWorkspaceIdArray(row.workspace_ids_json).filter((id) => activeWsIds.has(id)),
    expires_at: row.expires_at,
    created_at: row.created_at,
    expired: new Date(row.expires_at).getTime() <= now,
  }));

  return {
    team,
    portalUrl: teamPortalOrigin(url, env, team.slug),
    baseDomain,
    workspaces,
    members,
    invites,
  };
}

export async function createTeamInvite(
  db: D1Database,
  env: Env,
  url: URL,
  owner: Pick<UserRecord, 'id' | 'name' | 'email'>,
  body: {
    name?: unknown;
    email?: unknown;
    role?: unknown;
    all_workspaces?: unknown;
    workspace_ids?: unknown;
  },
) {
  const team = await getTeamByOwner(db, owner.id);
  if (!team) {
    throw new TeamError(
      'Configure o nome e o endereço do portal da equipe antes de enviar convites.',
      400,
      'TEAM_NOT_CONFIGURED',
    );
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new TeamError('Informe o nome do convidado (entre 2 e 80 caracteres).', 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new TeamError('Informe um e-mail válido.', 400);
  }
  if (email === owner.email.trim().toLowerCase()) {
    throw new TeamError('Você já é o titular desta conta.', 400);
  }

  const role = body.role === 'admin' || body.role === 'member' ? body.role : null;
  if (!role) {
    throw new TeamError('Escolha o papel do membro: Atendente ou Gestor.', 400);
  }

  const existingUser = await getUserByEmail(db, email);
  if (existingUser) {
    const alreadyMember = await db
      .prepare('SELECT id FROM team_members WHERE team_id = ?1 AND user_id = ?2')
      .bind(team.id, existingUser.id)
      .first();
    if (alreadyMember) {
      throw new TeamError('Este usuário já faz parte da sua equipe.', 409, 'ALREADY_MEMBER');
    }
  }

  const scope = await validateWorkspaceScope(db, owner.id, body.all_workspaces, body.workspace_ids);
  const rawToken = generateInviteToken();
  const tokenHash = await hashInviteToken(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
  const inviteId = `inv-${crypto.randomUUID()}`;

  await db
    .prepare(`
    INSERT INTO team_invites (id, team_id, name, email, role, all_workspaces, workspace_ids_json, token_hash, invited_by_user_id, expires_at, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
    ON CONFLICT(team_id, email) DO UPDATE SET
      name = excluded.name,
      role = excluded.role,
      all_workspaces = excluded.all_workspaces,
      workspace_ids_json = excluded.workspace_ids_json,
      token_hash = excluded.token_hash,
      invited_by_user_id = excluded.invited_by_user_id,
      expires_at = excluded.expires_at,
      created_at = excluded.created_at
  `)
    .bind(
      inviteId,
      team.id,
      name,
      email,
      role,
      scope.allWorkspaces ? 1 : 0,
      JSON.stringify(scope.workspaceIds),
      tokenHash,
      owner.id,
      expiresAt,
      nowIso,
    )
    .run();

  const saved = await db
    .prepare(
      'SELECT id, name, email, role, all_workspaces, workspace_ids_json, expires_at, created_at FROM team_invites WHERE team_id = ?1 AND email = ?2',
    )
    .bind(team.id, email)
    .first<{
      id: string;
      name: string;
      email: string;
      role: TeamRole;
      all_workspaces: number;
      workspace_ids_json: string;
      expires_at: string;
      created_at: string;
    }>();

  const portalUrl = teamPortalOrigin(url, env, team.slug);
  const inviteUrl = `${portalUrl}/convite/${rawToken}`;
  const emailRes = await sendTeamInviteEmail(env, {
    to: email,
    inviteeName: name,
    teamName: team.name,
    inviterName: owner.name || owner.email,
    roleLabel: teamRoleLabel(role),
    inviteUrl,
    portalUrl,
  });

  return {
    invite: {
      id: saved?.id ?? inviteId,
      name,
      email,
      role,
      all_workspaces: scope.allWorkspaces,
      workspace_ids: scope.workspaceIds,
      expires_at: expiresAt,
      created_at: saved?.created_at ?? nowIso,
      expired: false,
    },
    inviteUrl,
    emailSent: emailRes.success,
  };
}

export async function resendTeamInvite(
  db: D1Database,
  env: Env,
  url: URL,
  owner: Pick<UserRecord, 'id' | 'name' | 'email'>,
  inviteId: string,
) {
  const team = await getTeamByOwner(db, owner.id);
  if (!team) throw new TeamError('Equipe não encontrada.', 404);

  const invite = await db
    .prepare(
      'SELECT id, name, email, role, all_workspaces, workspace_ids_json FROM team_invites WHERE id = ?1 AND team_id = ?2',
    )
    .bind(inviteId, team.id)
    .first<{
      id: string;
      name: string;
      email: string;
      role: TeamRole;
      all_workspaces: number;
      workspace_ids_json: string;
    }>();
  if (!invite) throw new TeamError('Convite não encontrado.', 404);

  const rawToken = generateInviteToken();
  const tokenHash = await hashInviteToken(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();

  await db
    .prepare(
      'UPDATE team_invites SET token_hash = ?1, expires_at = ?2, created_at = ?3 WHERE id = ?4 AND team_id = ?5',
    )
    .bind(tokenHash, expiresAt, nowIso, invite.id, team.id)
    .run();

  const portalUrl = teamPortalOrigin(url, env, team.slug);
  const inviteUrl = `${portalUrl}/convite/${rawToken}`;
  const emailRes = await sendTeamInviteEmail(env, {
    to: invite.email,
    inviteeName: invite.name,
    teamName: team.name,
    inviterName: owner.name || owner.email,
    roleLabel: teamRoleLabel(invite.role),
    inviteUrl,
    portalUrl,
  });

  return {
    invite: {
      id: invite.id,
      name: invite.name,
      email: invite.email,
      role: invite.role,
      all_workspaces: invite.all_workspaces === 1,
      workspace_ids:
        invite.all_workspaces === 1 ? [] : parseWorkspaceIdArray(invite.workspace_ids_json),
      expires_at: expiresAt,
      created_at: nowIso,
      expired: false,
    },
    inviteUrl,
    emailSent: emailRes.success,
  };
}

export async function cancelTeamInvite(
  db: D1Database,
  ownerUserId: number,
  inviteId: string,
): Promise<void> {
  const team = await getTeamByOwner(db, ownerUserId);
  if (!team) throw new TeamError('Equipe não encontrada.', 404);
  const res = await db
    .prepare('DELETE FROM team_invites WHERE id = ?1 AND team_id = ?2')
    .bind(inviteId, team.id)
    .run();
  if (!res.meta.changes) throw new TeamError('Convite não encontrado.', 404);
}

export async function updateTeamMember(
  db: D1Database,
  ownerUserId: number,
  memberId: string,
  body: { role?: unknown; all_workspaces?: unknown; workspace_ids?: unknown },
): Promise<void> {
  const team = await getTeamByOwner(db, ownerUserId);
  if (!team) throw new TeamError('Equipe não encontrada.', 404);

  const member = await db
    .prepare('SELECT id FROM team_members WHERE id = ?1 AND team_id = ?2')
    .bind(memberId, team.id)
    .first<{ id: string }>();
  if (!member) throw new TeamError('Membro não encontrado.', 404);

  const role = body.role === 'admin' || body.role === 'member' ? body.role : null;
  if (!role) throw new TeamError('Papel inválido. Escolha Atendente ou Gestor.', 400);

  const scope = await validateWorkspaceScope(
    db,
    ownerUserId,
    body.all_workspaces,
    body.workspace_ids,
  );
  const now = new Date().toISOString();

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        'UPDATE team_members SET role = ?1, all_workspaces = ?2, updated_at = ?3 WHERE id = ?4 AND team_id = ?5',
      )
      .bind(role, scope.allWorkspaces ? 1 : 0, now, member.id, team.id),
    db.prepare('DELETE FROM team_member_workspaces WHERE team_member_id = ?1').bind(member.id),
  ];
  for (const wsId of scope.workspaceIds) {
    statements.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO team_member_workspaces (team_member_id, workspace_id) VALUES (?1, ?2)',
        )
        .bind(member.id, wsId),
    );
  }
  await db.batch(statements);
}

export async function revokeTeamMember(
  db: D1Database,
  ownerUserId: number,
  memberId: string,
): Promise<void> {
  const team = await getTeamByOwner(db, ownerUserId);
  if (!team) throw new TeamError('Equipe não encontrada.', 404);
  const res = await db
    .prepare('DELETE FROM team_members WHERE id = ?1 AND team_id = ?2')
    .bind(memberId, team.id)
    .run();
  if (!res.meta.changes) throw new TeamError('Membro não encontrado.', 404);
}

export async function inspectTeamInvite(db: D1Database, team: AccountTeamRecord, rawToken: string) {
  const cleanToken = rawToken.trim();
  if (!cleanToken || cleanToken.length > 200) {
    return { valid: false as const, reason: 'not_found' as const };
  }
  const tokenHash = await hashInviteToken(cleanToken);
  const invite = await db
    .prepare(`
    SELECT i.id, i.name, i.email, i.role, i.all_workspaces, i.expires_at,
      u.name AS inviter_name, u.email AS inviter_email
    FROM team_invites i
    JOIN users u ON u.id = i.invited_by_user_id
    WHERE i.team_id = ?1 AND i.token_hash = ?2
  `)
    .bind(team.id, tokenHash)
    .first<{
      id: string;
      name: string;
      email: string;
      role: TeamRole;
      all_workspaces: number;
      expires_at: string;
      inviter_name: string;
      inviter_email: string;
    }>();

  if (!invite) {
    return { valid: false as const, reason: 'not_found' as const };
  }
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return { valid: false as const, reason: 'expired' as const };
  }
  const existingUser = await getUserByEmail(db, invite.email);
  return {
    valid: true as const,
    teamName: team.name,
    teamSlug: team.slug,
    inviterName: invite.inviter_name || invite.inviter_email,
    hasExistingAccount: Boolean(existingUser),
    invite: {
      name: invite.name,
      email: invite.email,
      role: invite.role,
      roleLabel: teamRoleLabel(invite.role),
      all_workspaces: invite.all_workspaces === 1,
      expires_at: invite.expires_at,
    },
  };
}

export async function acceptTeamInvite(
  db: D1Database,
  team: AccountTeamRecord,
  rawToken: string,
  body: { password?: unknown; name?: unknown },
): Promise<{ user: UserRecord; role: TeamRole }> {
  const cleanToken = rawToken.trim();
  if (!cleanToken || cleanToken.length > 200) {
    throw new TeamError('Convite inválido ou expirado.', 404);
  }
  const tokenHash = await hashInviteToken(cleanToken);
  const invite = await db
    .prepare(`
    SELECT id, team_id, name, email, role, all_workspaces, workspace_ids_json, expires_at
    FROM team_invites
    WHERE team_id = ?1 AND token_hash = ?2
  `)
    .bind(team.id, tokenHash)
    .first<{
      id: string;
      team_id: string;
      name: string;
      email: string;
      role: TeamRole;
      all_workspaces: number;
      workspace_ids_json: string;
      expires_at: string;
    }>();

  if (!invite) {
    throw new TeamError('Convite não encontrado ou já utilizado.', 404);
  }
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    throw new TeamError(
      'Este convite expirou. Peça ao administrador para reenviar.',
      410,
      'INVITE_EXPIRED',
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    throw new TeamError('Informe a senha para continuar.', 400);
  }

  const ownerWorkspaces = await listOwnerWorkspaces(db, team.owner_user_id);
  const ownedSet = new Set(ownerWorkspaces.map((w) => w.id));
  const targetWorkspaceIds =
    invite.all_workspaces === 1
      ? []
      : parseWorkspaceIdArray(invite.workspace_ids_json).filter((id) => ownedSet.has(id));

  let user = await getUserByEmail(db, invite.email);
  const now = new Date().toISOString();

  if (user) {
    if (user.active === 0) {
      throw new TeamError('Sua conta está pausada. Fale com o suporte.', 403);
    }
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      throw new TeamError('Senha incorreta. Informe a senha da sua conta Pazo existente.', 401);
    }
    if (!user.slug) {
      const nextSlug = generateUserSlug();
      await db.prepare('UPDATE users SET slug = ?1 WHERE id = ?2').bind(nextSlug, user.id).run();
      user = { ...user, slug: nextSlug };
    }
  } else {
    if (password.length < 8 || password.length > 256) {
      throw new TeamError('A senha deve ter no mínimo 8 caracteres.', 400);
    }
    const customName = typeof body.name === 'string' ? body.name.trim() : '';
    const displayName =
      customName.length >= 2 && customName.length <= 80 ? customName : invite.name;
    const userSlug = generateUserSlug();
    const passwordHash = await hashPassword(password);
    await db
      .prepare(`
      INSERT INTO users (slug, tenant_id, email, password_hash, name, role, account_kind, active, plan_tier, commercial_status, plan_status, created_at)
      VALUES (?1, '', ?2, ?3, ?4, 'user', 'team_only', 1, 'free', 'free', 'active', ?5)
    `)
      .bind(userSlug, invite.email, passwordHash, displayName, now)
      .run();
    const created = await getUserByEmail(db, invite.email);
    if (!created) throw new TeamError('Não foi possível criar seu acesso.', 500);
    user = created;
  }

  const existingMember = await db
    .prepare('SELECT id FROM team_members WHERE team_id = ?1 AND user_id = ?2')
    .bind(team.id, user.id)
    .first<{ id: string }>();

  const memberId = existingMember?.id ?? `tm-${crypto.randomUUID()}`;
  const statements: D1PreparedStatement[] = [];
  if (existingMember) {
    statements.push(
      db
        .prepare(
          'UPDATE team_members SET role = ?1, all_workspaces = ?2, updated_at = ?3 WHERE id = ?4',
        )
        .bind(invite.role, invite.all_workspaces, now, memberId),
      db.prepare('DELETE FROM team_member_workspaces WHERE team_member_id = ?1').bind(memberId),
    );
  } else {
    statements.push(
      db
        .prepare(
          'INSERT INTO team_members (id, team_id, user_id, role, all_workspaces, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)',
        )
        .bind(memberId, team.id, user.id, invite.role, invite.all_workspaces, now),
    );
  }
  for (const wsId of targetWorkspaceIds) {
    statements.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO team_member_workspaces (team_member_id, workspace_id) VALUES (?1, ?2)',
        )
        .bind(memberId, wsId),
    );
  }
  statements.push(
    db
      .prepare('DELETE FROM team_invites WHERE id = ?1 AND token_hash = ?2')
      .bind(invite.id, tokenHash),
  );
  await db.batch(statements);

  return { user, role: invite.role };
}
