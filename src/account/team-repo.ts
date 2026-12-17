import { isTeamRole } from '../shared/team-roles';
import type { PresetId } from '../shared/business-presets';
import type {
  AccountTeamRecord,
  Env,
  TeamMemberSummary,
  TeamInviteSummary,
  TeamRole,
} from '../shared/types';
import { slugifyTeamName, validateTeamSlug } from './team-slug';
import { parseWorkspaceIdArray, TeamError } from './team-common';
import type { TeamMemberInput, TeamPortalInput } from './team-contract';
import { resolveBaseDomain, teamPortalOrigin } from './portal-host';
import { businessAddonsJsonSql, parseBusinessAddons } from './workspace-modules';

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
  input: TeamPortalInput,
): Promise<{ team: AccountTeamRecord; created: boolean; slugChanged: boolean }> {
  const name = input.name?.trim() ?? '';
  if (name.length < 2 || name.length > 80) {
    throw new TeamError('O nome da equipe deve ter entre 2 e 80 caracteres.', 400);
  }
  const validation = validateTeamSlug(input.slug ?? '');
  if (!validation.valid) {
    throw new TeamError(validation.error, 400);
  }
  const slug = validation.slug;

  const existing = await getTeamByOwner(db, ownerUserId);
  const slugChanged = Boolean(existing && existing.slug !== slug);
  if (slugChanged && input.confirmSlugChange !== true) {
    throw new TeamError(
      'O endereço antigo para de funcionar na hora. Confirme para continuar.',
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

/** Endereços a tentar para uma equipe nova, do mais parecido com o nome ao que nunca se repete. */
function teamSlugCandidates(name: string): string[] {
  const base = slugifyTeamName(name).slice(0, 30).replace(/-+$/, '');
  const unique = crypto.randomUUID().slice(0, 8);
  return [base, `${base}-equipe`, `${base}-${unique}`, `equipe-${unique}`]
    .map(validateTeamSlug)
    .flatMap((candidate) => (candidate.valid ? [candidate.slug] : []));
}

/**
 * Equipe da conta, criada no primeiro convite. Leva o nome do negócio quando há um só, ou o da
 * pessoa; o dono pode trocar nome e endereço depois. Dois convites ao mesmo tempo ficam com a
 * mesma equipe.
 */
export async function ensureAccountTeam(
  db: D1Database,
  owner: { id: number; name: string },
): Promise<AccountTeamRecord> {
  const existing = await getTeamByOwner(db, owner.id);
  if (existing) return existing;
  const workspaces = await listOwnerWorkspaces(db, owner.id);
  const only = workspaces.length === 1 ? workspaces[0]?.name : undefined;
  const name = (only || owner.name.trim() || workspaces[0]?.name || 'Minha equipe').slice(0, 80);
  const now = new Date().toISOString();
  for (const slug of teamSlugCandidates(name)) {
    await db
      .prepare(
        'INSERT OR IGNORE INTO account_teams (id, owner_user_id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)',
      )
      .bind(`team-${crypto.randomUUID()}`, owner.id, name, slug, now)
      .run();
    const team = await getTeamByOwner(db, owner.id);
    if (team) return team;
  }
  throw new TeamError('Não foi possível enviar o convite agora. Tente de novo.', 500);
}

export async function listOwnerWorkspaces(db: D1Database, ownerUserId: number) {
  const { results } = await db
    .prepare(
      `SELECT id, slug, name, preset_id, ${businessAddonsJsonSql('tenants.id')} AS addons_json, created_at
       FROM tenants WHERE owner_user_id = ?1 AND active = 1 ORDER BY created_at DESC, id`,
    )
    .bind(ownerUserId)
    .all<{
      id: string;
      slug: string | null;
      name: string;
      preset_id: PresetId;
      addons_json: string | null;
      created_at: string;
    }>();
  return results.map((w) => ({
    id: w.id,
    slug: w.slug || w.id,
    name: w.name,
    preset_id: w.preset_id,
    addons: parseBusinessAddons(w.addons_json),
    created_at: w.created_at,
  }));
}

export async function validateWorkspaceScope(
  db: D1Database,
  ownerUserId: number,
  allWorkspaces: boolean | undefined,
  workspaceIds: string[] | undefined,
): Promise<{ allWorkspaces: boolean; workspaceIds: string[] }> {
  if (typeof allWorkspaces !== 'boolean') {
    throw new TeamError('Selecione pelo menos um negócio ou marque "Todos os negócios".', 400);
  }
  if (allWorkspaces) {
    if (workspaceIds && workspaceIds.length > 0) {
      throw new TeamError(
        'Quando escolher "Todos os negócios", não informe negócios específicos.',
        400,
      );
    }
    return { allWorkspaces: true, workspaceIds: [] };
  }

  const rawIds = workspaceIds ?? [];
  const trimmedIds = rawIds.map((id) => id.trim());
  if (trimmedIds.length === 0 || trimmedIds.some((id) => !id)) {
    throw new TeamError('Selecione pelo menos um negócio ou marque "Todos os negócios".', 400);
  }
  const uniqueIds = Array.from(new Set(trimmedIds));
  if (uniqueIds.length !== trimmedIds.length) {
    throw new TeamError('Há negócios repetidos na seleção.', 400);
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

export async function updateTeamMember(
  db: D1Database,
  ownerUserId: number,
  memberId: string,
  body: TeamMemberInput,
): Promise<void> {
  const team = await getTeamByOwner(db, ownerUserId);
  if (!team) throw new TeamError('Equipe não encontrada.', 404);

  const member = await db
    .prepare('SELECT id FROM team_members WHERE id = ?1 AND team_id = ?2')
    .bind(memberId, team.id)
    .first<{ id: string }>();
  if (!member) throw new TeamError('Membro não encontrado.', 404);

  const role = isTeamRole(body.role) ? body.role : null;
  if (!role) throw new TeamError('Escolha o que a pessoa faz.', 400);

  const scope = await validateWorkspaceScope(
    db,
    ownerUserId,
    body.all_workspaces,
    body.workspace_ids,
  );
  const now = new Date().toISOString();

  // O membro pode ser removido enquanto o escopo é conferido: o acesso só é gravado se ele
  // ainda existir, e quem chega depois recebe 404.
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
          `INSERT OR IGNORE INTO team_member_workspaces (team_member_id, workspace_id)
          SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM team_members WHERE id = ?1 AND team_id = ?3)`,
        )
        .bind(member.id, wsId, team.id),
    );
  }
  const [updated] = await db.batch(statements);
  if (!updated?.meta.changes) throw new TeamError('Membro não encontrado.', 404);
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
