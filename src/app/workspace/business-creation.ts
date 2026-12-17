import { createWorkspace, rebuildEmptyWorkspace, type WorkspaceCreateInput } from '../../account';
import { initAgendaConfigStatement } from '../../agenda';
import type { PresetId } from '../../shared/business-presets';
import { getReadyNichePack } from '../../shared/niche-packs';
import type { GrowthAddonId } from '../../shared/vertical-contract';
import type { Env, Tenant } from '../../shared/types';
import { canonicalCreationHash, type CreationBody } from './business-creation-contract';
import { seedOrdersAttendanceStatement } from './orders';
import { seedQuotesAttendanceStatement } from './quotes';

// Criação curta do negócio pelo nicho: o dono escolhe o nicho e informa o nome público;
// todo o resto sai do pacote do nicho. As sugestões do pacote não são
// gravadas automaticamente em `catalog_items`; só viram item real quando o dono confirma uma ficha.

/** Opções de entrega dos modelos de pedido (só os negócios montados direto pelo servidor usam). */
export interface PresetSeedOptions {
  delivery?: boolean;
  pickup?: boolean;
  preorder?: boolean;
}

type SeedParams = { tenantId: string; verticals: readonly string[] };

/** Gravações que acompanham o nascimento de um negócio de qualquer modelo. */
function seedStatements(env: Env, nicheTemplate: string | null, options: PresetSeedOptions) {
  return ({ tenantId, verticals }: SeedParams) => [
    ...(verticals.includes('agenda') ? [initAgendaConfigStatement(env.DB, tenantId, 'pazo')] : []),
    ...(verticals.includes('orders')
      ? [
          seedOrdersAttendanceStatement(env.DB, tenantId, nicheTemplate, {
            ...(options.delivery !== undefined ? { accepts_delivery: options.delivery } : {}),
            ...(options.pickup !== undefined ? { accepts_pickup: options.pickup } : {}),
            ...(options.preorder !== undefined ? { pre_order_enabled: options.preorder } : {}),
          }),
        ]
      : []),
    ...(verticals.includes('quotes') ? [seedQuotesAttendanceStatement(env.DB, tenantId)] : []),
  ];
}

async function nicheInput(body: CreationBody): Promise<WorkspaceCreateInput> {
  const pack = getReadyNichePack(body.niche);
  return {
    name: body.name,
    preset_id: pack.presetFor({}),
    niche_template: pack.id,
    creation_request_id: body.requestId,
    creation_request_hash: await canonicalCreationHash(body),
    seed_owner_person: false,
  };
}

export async function createBusinessFromNiche(env: Env, userId: number, body: CreationBody) {
  const input = await nicheInput(body);
  return createWorkspace(env.DB, userId, input, seedStatements(env, input.niche_template, {}));
}

export async function rebuildBusinessFromNiche(
  env: Env,
  tenant: Pick<Tenant, 'id' | 'slug' | 'owner_user_id'>,
  userId: number,
  body: CreationBody,
) {
  const input = await nicheInput(body);
  return rebuildEmptyWorkspace(
    env.DB,
    tenant,
    userId,
    input,
    seedStatements(env, input.niche_template, {}),
  );
}

/**
 * Cria um negócio de qualquer modelo, sem nicho pronto. A tela de criação só oferece nichos
 * prontos; este caminho existe para os modelos que ainda vão ganhar o pacote deles e para os
 * testes que precisam de negócios desses modelos.
 */
export async function createBusinessForPreset(
  env: Env,
  userId: number,
  input: {
    name: string;
    preset_id: PresetId;
    niche_template?: string | null;
    addons?: GrowthAddonId[];
    options?: PresetSeedOptions;
  },
) {
  return createWorkspace(
    env.DB,
    userId,
    {
      name: input.name,
      preset_id: input.preset_id,
      niche_template: input.niche_template ?? null,
      ...(input.addons ? { addons: input.addons } : {}),
    },
    seedStatements(env, input.niche_template ?? null, input.options ?? {}),
  );
}
