import type { BotConfig, CatalogItem } from '../shared/types';
import {
  catalogOfferings,
  teamStructureForPeople,
  validateBusinessPatch,
} from './business-profile-contract';
import { activePeopleCountSql } from './people-repo';
import { parseTenantConfig } from './tenant-config';

/** Nome no painel e módulo de saúde, salvos junto com a página Configurações. */
export interface BusinessWorkspacePatch {
  name?: string;
}

export async function patchTenantConfig(
  db: D1Database,
  tenantId: string,
  patch: Record<string, unknown>,
  workspace: BusinessWorkspacePatch = {},
  catalog: readonly CatalogItem[] = [],
): Promise<BotConfig> {
  validateBusinessPatch(patch);
  if (
    workspace.name !== undefined &&
    (workspace.name.trim().length < 2 || workspace.name.trim().length > 120)
  )
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db
      .prepare(`SELECT name,business_profile,
        ${activePeopleCountSql('tenants.id')} AS active_people_count FROM tenants WHERE id=?1`)
      .bind(tenantId)
      .first<{
        name: string;
        business_profile: string;
        active_people_count: number;
      }>();
    if (!row) throw new Error('Negócio não encontrado.');
    const old = parseTenantConfig(row.business_profile, tenantId, row.name);
    const next = { ...old };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete (next as unknown as Record<string, unknown>)[key];
      else (next as unknown as Record<string, unknown>)[key] = value;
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
    const businessName =
      typeof next.business_name === 'string' && next.business_name.trim()
        ? next.business_name.trim()
        : row.name;
    next.business_name = businessName;
    const result = await db
      .prepare(`UPDATE tenants SET business_profile=?1,name=COALESCE(?4,name)
      WHERE id=?2 AND business_profile=?3`)
      .bind(JSON.stringify(next), tenantId, row.business_profile, workspace.name?.trim() ?? null)
      .run();
    if ((result.meta?.changes ?? 0) === 1)
      return {
        ...next,
        offerings: catalogOfferings(catalog),
        team_structure: teamStructureForPeople(row.active_people_count),
      };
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
