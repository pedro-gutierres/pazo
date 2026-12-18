import { isTeamRole } from '../shared/team-roles';
import type { Env, TeamRole, AccountTeamRecord } from '../shared/types';
import { type UserRecord, getUserByEmail } from './users-repo';
import {
  ensureAccountTeam,
  getTeamByOwner,
  validateWorkspaceScope,
  listOwnerWorkspaces,
} from './team-repo';
import { parseWorkspaceIdArray, TeamError } from './team-common';
import {
  buildWorkspaceAccessSummary,
  invitePurpose,
  type TeamInviteAcceptInput,
  type TeamInviteAuthorizedWorkspace,
  type TeamInviteInspection,
  type TeamInviteInput,
} from './team-contract';
import { teamPortalOrigin } from './portal-host';
import { sendTeamInviteEmail } from '../shared/email';
import { verifyPassword, hashPassword } from './auth';
import { generateUserSlug } from '../shared/slug';
import { AUTH_RATE_LIMITS } from './rate-limit';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateInviteToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashInviteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function purposeFor(
  db: D1Database,
  ownerUserId: number,
  role: TeamRole,
  all: boolean,
  workspaceIds: string[],
) {
  const allowed = new Set(workspaceIds);
  const names = all
    ? []
    : (await listOwnerWorkspaces(db, ownerUserId))
        .filter((ws) => allowed.has(ws.id))
        .map((ws) => ws.name);
  // Reenvio de convite cujos negócios foram arquivados: sobra a equipe.
  return invitePurpose(role, names.length || all ? names : ['a equipe'], all);
}

export async function createTeamInvite(
  db: D1Database,
  env: Env,
  url: URL,
  owner: Pick<UserRecord, 'id' | 'name' | 'email'>,
  body: TeamInviteInput,
) {
  const name = body.name?.trim() ?? '';
  if (name.length < 2 || name.length > 80) {
    throw new TeamError('Informe o nome do convidado (entre 2 e 80 caracteres).', 400);
  }

  const email = body.email?.trim().toLowerCase() ?? '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new TeamError('Informe um e-mail válido.', 400);
  }
  if (email === owner.email.trim().toLowerCase()) {
    throw new TeamError('Esse e-mail já é o seu.', 400);
  }

  const role = isTeamRole(body.role) ? body.role : null;
  if (!role) {
    throw new TeamError('Escolha o que a pessoa faz.', 400);
  }

  const scope = await validateWorkspaceScope(db, owner.id, body.all_workspaces, body.workspace_ids);
  const team = await ensureAccountTeam(db, owner);
  const existingUser = await getUserByEmail(db, email);
  if (existingUser) {
    const alreadyMember = await db
      .prepare('SELECT id FROM team_members WHERE team_id = ?1 AND user_id = ?2')
      .bind(team.id, existingUser.id)
      .first();
    if (alreadyMember) {
      throw new TeamError('Essa pessoa já tem acesso.', 409, 'ALREADY_MEMBER');
    }
  }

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
    purpose: await purposeFor(db, owner.id, role, scope.allWorkspaces, scope.workspaceIds),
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
    purpose: await purposeFor(
      db,
      owner.id,
      invite.role,
      invite.all_workspaces === 1,
      parseWorkspaceIdArray(invite.workspace_ids_json),
    ),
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

export async function inspectTeamInvite(
  db: D1Database,
  team: AccountTeamRecord,
  rawToken: string,
): Promise<TeamInviteInspection> {
  const cleanToken = rawToken.trim();
  if (!cleanToken || cleanToken.length > 200) {
    return { valid: false as const, reason: 'not_found' as const };
  }
  const tokenHash = await hashInviteToken(cleanToken);
  const invite = await db
    .prepare(`
    SELECT i.id, i.name, i.email, i.role, i.all_workspaces, i.workspace_ids_json, i.expires_at,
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
      workspace_ids_json: string;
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
  const [existingUser, ownerWorkspaces] = await Promise.all([
    getUserByEmail(db, invite.email),
    listOwnerWorkspaces(db, team.owner_user_id),
  ]);
  const allowedIds =
    invite.all_workspaces === 1 ? null : new Set(parseWorkspaceIdArray(invite.workspace_ids_json));
  const authorizedWorkspaces: TeamInviteAuthorizedWorkspace[] = ownerWorkspaces
    .filter((ws) => !allowedIds || allowedIds.has(ws.id))
    .map((ws) => ({
      id: ws.id,
      name: ws.name,
      preset_id: ws.preset_id,
      capabilities: buildWorkspaceAccessSummary(ws, invite.role),
    }));
  if (invite.all_workspaces !== 1 && authorizedWorkspaces.length === 0) {
    return { valid: false as const, reason: 'scope_empty' as const };
  }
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
      purpose: invitePurpose(
        invite.role,
        authorizedWorkspaces.map((ws) => ws.name),
        invite.all_workspaces === 1,
      ),
      all_workspaces: invite.all_workspaces === 1,
      workspaces: authorizedWorkspaces,
      expires_at: invite.expires_at,
    },
  };
}

async function reserveInvitePasswordAttempt(db: D1Database, userId: number) {
  const { maxAttempts, windowSeconds } = AUTH_RATE_LIMITS.LOGIN_ACCOUNT;
  const now = Date.now();
  const windowEndsAt = now + windowSeconds * 1000;
  const attempt = await db
    .prepare(`INSERT INTO team_invite_password_limits(user_id,window_ends_at,attempts)
    VALUES (?1,?2,1) ON CONFLICT(user_id) DO UPDATE SET
      window_ends_at=CASE WHEN window_ends_at<=?3 THEN ?2 ELSE window_ends_at END,
      attempts=CASE WHEN window_ends_at<=?3 THEN 1 ELSE attempts+1 END
    WHERE window_ends_at<=?3 OR attempts<?4 RETURNING attempts`)
    .bind(userId, windowEndsAt, now, maxAttempts)
    .first<number>('attempts');
  if (attempt !== null) return;

  const retryAt = await db
    .prepare('SELECT window_ends_at FROM team_invite_password_limits WHERE user_id=?1')
    .bind(userId)
    .first<number>('window_ends_at');
  throw new TeamError(
    'Muitas tentativas de confirmar a senha. Aguarde antes de tentar novamente.',
    429,
    'RATE_LIMITED',
    Math.max(1, Math.ceil(((retryAt ?? windowEndsAt) - now) / 1000)),
  );
}

export async function acceptTeamInvite(
  db: D1Database,
  team: AccountTeamRecord,
  rawToken: string,
  body: TeamInviteAcceptInput,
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

  const password = body.password ?? '';
  if (!password) {
    throw new TeamError('Informe a senha para continuar.', 400);
  }

  const ownerWorkspaces = await listOwnerWorkspaces(db, team.owner_user_id);
  const ownedSet = new Set(ownerWorkspaces.map((w) => w.id));
  const targetWorkspaceIds =
    invite.all_workspaces === 1
      ? []
      : parseWorkspaceIdArray(invite.workspace_ids_json).filter((id) => ownedSet.has(id));
  if (invite.all_workspaces !== 1 && targetWorkspaceIds.length === 0) {
    throw new TeamError(
      'Os negócios deste convite não estão mais disponíveis. Peça um novo convite.',
      409,
      'INVITE_SCOPE_EMPTY',
    );
  }

  let user = await getUserByEmail(db, invite.email);
  const now = new Date().toISOString();
  // Cada gravação do lote só vale se o convite ainda existir quando ele rodar: um convite
  // revogado (ou aceito em outra aba) enquanto a senha é conferida não vira acesso.
  const inviteStillOpen = (first: number) =>
    `EXISTS (SELECT 1 FROM team_invites WHERE id = ?${first} AND token_hash = ?${first + 1})`;
  const statements: D1PreparedStatement[] = [];

  if (user) {
    if (user.active === 0) {
      throw new TeamError('Sua conta está pausada. Fale com o suporte.', 403);
    }
    await reserveInvitePasswordAttempt(db, user.id);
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
    const customName = body.name?.trim() ?? '';
    const displayName =
      customName.length >= 2 && customName.length <= 80 ? customName : invite.name;
    statements.push(
      db
        .prepare(`
        INSERT INTO users (slug, tenant_id, email, password_hash, name, role, account_kind, active, plan_tier, commercial_status, plan_status, created_at)
        SELECT ?1, '', ?2, ?3, ?4, 'user', 'team_only', 1, 'free', 'free', 'active', ?5
        WHERE ${inviteStillOpen(6)}
      `)
        .bind(
          generateUserSlug(),
          invite.email,
          await hashPassword(password),
          displayName,
          now,
          invite.id,
          tokenHash,
        ),
    );
  }

  const accountEmail = user?.email ?? invite.email;
  const existingMember = user
    ? await db
        .prepare('SELECT id FROM team_members WHERE team_id = ?1 AND user_id = ?2')
        .bind(team.id, user.id)
        .first<{ id: string }>()
    : null;

  const memberId = existingMember?.id ?? `tm-${crypto.randomUUID()}`;
  if (existingMember) {
    statements.push(
      db
        .prepare(
          `UPDATE team_members SET role = ?1, all_workspaces = ?2, updated_at = ?3
          WHERE id = ?4 AND ${inviteStillOpen(5)}`,
        )
        .bind(invite.role, invite.all_workspaces, now, memberId, invite.id, tokenHash),
      db
        .prepare(
          `DELETE FROM team_member_workspaces WHERE team_member_id = ?1 AND ${inviteStillOpen(2)}`,
        )
        .bind(memberId, invite.id, tokenHash),
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO team_members (id, team_id, user_id, role, all_workspaces, created_at, updated_at)
          SELECT ?1, ?2, u.id, ?4, ?5, ?6, ?6 FROM users u WHERE u.email = ?3 AND ${inviteStillOpen(7)}`,
        )
        .bind(
          memberId,
          team.id,
          accountEmail,
          invite.role,
          invite.all_workspaces,
          now,
          invite.id,
          tokenHash,
        ),
    );
  }
  for (const wsId of targetWorkspaceIds) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO team_member_workspaces (team_member_id, workspace_id)
          SELECT ?1, ?2 WHERE ${inviteStillOpen(3)}`,
        )
        .bind(memberId, wsId, invite.id, tokenHash),
    );
  }
  // Por último o convite é gasto. Se ele já não existia, nada acima gravou.
  statements.push(
    db
      .prepare('DELETE FROM team_invites WHERE id = ?1 AND token_hash = ?2')
      .bind(invite.id, tokenHash),
  );
  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    if (!user && /UNIQUE/i.test(String(error))) {
      throw new TeamError(
        'Este e-mail acabou de ganhar uma conta no Pazo. Abra o convite de novo e entre com a senha dela.',
        409,
      );
    }
    throw error;
  }
  if (!results.at(-1)?.meta.changes) {
    throw new TeamError('Convite não encontrado ou já utilizado.', 404);
  }
  if (!user) {
    user = await getUserByEmail(db, invite.email);
    if (!user) throw new TeamError('Não foi possível criar seu acesso.', 500);
  }

  return { user, role: invite.role };
}
