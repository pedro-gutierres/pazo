import { AppError } from '../shared/errors';
import { cleanNicheAnswers, resolveNichePack } from '../shared/niche-packs';
import type { NicheAnswers } from '../shared/niche-pack-contract';
import type { BotConfig, CatalogItem } from '../shared/types';
import {
  catalogOfferings,
  teamStructureForPeople,
  validateBusinessPatch,
} from './business-profile-contract';
import { activePeopleCountSql, getBusinessPersonById } from './people-repo';
import { parseTenantConfig } from './tenant-config';

/** Nome no painel e módulo de saúde, salvos junto com a página Configurações. */
export interface BusinessWorkspacePatch {
  name?: string;
}

/** Revisão opaca derivada do nome interno e do JSON de perfil persistido. */
export async function computeProfileRevision(
  workspaceName: string,
  businessProfileJson: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([workspaceName, businessProfileJson]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
}

/** Lê a revisão atual persistida para o negócio. */
export async function getTenantProfileRevision(
  db: D1Database,
  tenantId: string,
): Promise<string | undefined> {
  const row = await db
    .prepare('SELECT name, business_profile FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ name: string; business_profile: string }>();
  if (!row) return undefined;
  return computeProfileRevision(row.name, row.business_profile);
}

/** Remove referências de apresentação/responsável quando uma pessoa é inativada ou removida. */
export async function clearPersonProfileReferences(
  db: D1Database,
  tenantId: string,
  personId: number,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT name, business_profile FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ name: string; business_profile: string }>();
  if (!row) return false;
  const current = parseTenantConfig(row.business_profile, tenantId, row.name);
  let changed = false;
  const next = { ...current };
  if (next.presentation_person_id === personId) {
    delete next.presentation_person_id;
    next.solo_identity_mode = 'brand';
    changed = true;
  }
  if (next.responsible_person_id === personId) {
    delete next.responsible_person_id;
    changed = true;
  }
  if (!changed) return false;
  const res = await db
    .prepare('UPDATE tenants SET business_profile = ?1 WHERE id = ?2 AND business_profile = ?3')
    .bind(JSON.stringify(next), tenantId, row.business_profile)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function patchTenantConfig(
  db: D1Database,
  tenantId: string,
  patch: Record<string, unknown>,
  workspace: BusinessWorkspacePatch = {},
  catalog: readonly CatalogItem[] = [],
  expectedRevision?: string,
): Promise<BotConfig> {
  validateBusinessPatch(patch);
  if (
    workspace.name !== undefined &&
    (workspace.name.trim().length < 2 || workspace.name.trim().length > 120)
  )
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');

  let presentationPersonName: string | undefined;
  for (const field of ['presentation_person_id', 'responsible_person_id'] as const) {
    const personId = patch[field];
    if (typeof personId === 'number') {
      const person = await getBusinessPersonById(db, tenantId, personId);
      if (person?.active !== 1) {
        throw new Error('Escolha uma pessoa ativa deste negócio.');
      }
      if (field === 'presentation_person_id') presentationPersonName = person.name;
    }
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db
      .prepare(`SELECT name,business_profile,preset_id,niche_template,
        ${activePeopleCountSql('tenants.id')} AS active_people_count FROM tenants WHERE id=?1 AND active=1`)
      .bind(tenantId)
      .first<{
        name: string;
        business_profile: string;
        preset_id: string | null;
        niche_template: string | null;
        active_people_count: number;
      }>();
    if (!row) throw new Error('Negócio não encontrado.');

    if (expectedRevision !== undefined) {
      const currentRev = await computeProfileRevision(row.name, row.business_profile);
      if (currentRev !== expectedRevision) {
        throw new AppError(
          409,
          'PROFILE_CONFLICT',
          'As configurações foram alteradas em outra sessão. Recarregue antes de salvar.',
        );
      }
    }

    const old = parseTenantConfig(row.business_profile, tenantId, row.name);
    const next = { ...old };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete (next as unknown as Record<string, unknown>)[key];
      else if (key === 'niche_answers' && value && typeof value === 'object') {
        const merged: NicheAnswers = {
          ...(old.niche_answers ?? {}),
          ...(value as NicheAnswers),
        };
        const cleaned = row.preset_id
          ? cleanNicheAnswers(
              resolveNichePack(row.preset_id as never, row.niche_template ?? null),
              merged,
            )
          : merged;
        if (Object.keys(cleaned).length > 0) next.niche_answers = cleaned;
        else delete next.niche_answers;
      } else (next as unknown as Record<string, unknown>)[key] = value;
    }
    if (presentationPersonName && next.solo_identity_mode === 'personal') {
      next.solo_profile_name = presentationPersonName;
      if (patch.business_name === undefined) next.business_name = presentationPersonName;
    }
    if (
      patch.business_name !== undefined &&
      patch.business_name !== null &&
      (typeof patch.business_name !== 'string' ||
        patch.business_name.trim().length < 2 ||
        patch.business_name.trim().length > 120)
    ) {
      throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
    }
    // Apelido interno (tenants.name) e nome público (business_name) permanecem independentes.
    const businessName =
      typeof next.business_name === 'string' && next.business_name.trim()
        ? next.business_name.trim()
        : row.name;
    next.business_name = businessName;
    const nextJson = JSON.stringify(next);
    const result = await db
      .prepare(`UPDATE tenants SET business_profile=?1,name=COALESCE(?4,name)
      WHERE id=?2 AND business_profile=?3 AND name=?5`)
      .bind(nextJson, tenantId, row.business_profile, workspace.name?.trim() ?? null, row.name)
      .run();
    if ((result.meta?.changes ?? 0) === 1)
      return {
        ...next,
        offerings: catalogOfferings(catalog),
        team_structure: teamStructureForPeople(row.active_people_count),
      };
    if (expectedRevision !== undefined) {
      throw new AppError(
        409,
        'PROFILE_CONFLICT',
        'As configurações foram alteradas em outra sessão. Recarregue antes de salvar.',
      );
    }
  }
  throw new Error('Configuração alterada por outra sessão. Tente novamente.');
}

export async function updateBusinessProfile(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    legalName?: string | null;
    cnpj?: string | null;
    adminPhone?: string | null;
    responsibleName?: string | null;
    contactEmail?: string | null;
  },
): Promise<boolean> {
  const existing = await db
    .prepare('SELECT id FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ id: string }>();
  if (!existing) return false;

  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === 'string' && updates.name.trim()) {
    const cleanName = updates.name.trim();
    sets.push(`name = ?${idx++}`);
    bindings.push(cleanName);

    // Atualiza somente a chave do nome no JSON do perfil do negócio.
    sets.push(
      `business_profile=json_set(CASE WHEN json_valid(business_profile) THEN business_profile ELSE '{}' END,'$.business_name',?${idx++})`,
    );
    bindings.push(cleanName);
  }

  if (typeof updates.legalName !== 'undefined') {
    sets.push(`legal_name = ?${idx++}`);
    bindings.push(updates.legalName?.trim() || null);
  }
  if (typeof updates.cnpj !== 'undefined') {
    sets.push(`cnpj = ?${idx++}`);
    bindings.push(updates.cnpj?.trim() || null);
  }
  if (typeof updates.adminPhone !== 'undefined') {
    sets.push(`admin_phone = ?${idx++}`);
    bindings.push(updates.adminPhone?.trim() || null);
  }
  if (typeof updates.responsibleName !== 'undefined') {
    sets.push(`responsible_name = ?${idx++}`);
    bindings.push(updates.responsibleName?.trim() || null);
  }
  if (typeof updates.contactEmail !== 'undefined') {
    sets.push(`contact_email = ?${idx++}`);
    bindings.push(updates.contactEmail?.trim().toLowerCase() || null);
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(', ')} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}
