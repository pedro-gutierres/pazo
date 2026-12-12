import { createWorkspace, rebuildEmptyWorkspace, type WorkspaceCreateInput } from '../account';
import { initAgendaConfigStatement, upsertAgendaServiceDetailStatement } from '../agenda';
import { seedCatalogItemStatement } from '../catalog';
import { getBusinessPreset, type PresetId } from '../shared/business-presets';
import {
  cleanNicheAnswers,
  getReadyNichePack,
  type NichePack,
  type SuggestedOffer,
} from '../shared/niche-packs';
import type { GrowthAddonId, VerticalId } from '../shared/vertical-contract';
import type { Env, Tenant } from '../shared/types';
import type { CreationBody } from './business-creation-contract';
import { seedOrdersAttendanceStatement } from './orders';
import { seedQuotesAttendanceStatement } from './quotes';

// Criação do negócio pelo ramo. O dono escolhe um ramo pronto e responde as perguntas fixas dele;
// o pacote do ramo decide o modelo e as ofertas sugeridas. Sem IA: o mesmo pedido cria sempre o
// mesmo negócio.

/** Opções de entrega dos modelos de pedido (só os negócios montados direto pelo servidor usam). */
export interface PresetSeedOptions {
  delivery?: boolean;
  pickup?: boolean;
  preorder?: boolean;
}

type SeedParams = { tenantId: string; verticals: readonly string[] };

function offerStatements(
  env: Env,
  tenantId: string,
  vertical: VerticalId,
  offers: readonly SuggestedOffer[],
): D1PreparedStatement[] {
  const revision = crypto.randomUUID();
  return offers.flatMap((offer, position) => {
    const id = `item-${crypto.randomUUID()}`;
    return [
      seedCatalogItemStatement(
        env.DB,
        tenantId,
        {
          id,
          vertical,
          name: offer.name,
          category: offer.category,
          priceType: offer.price_type,
          position,
        },
        revision,
      ),
      ...(vertical === 'agenda'
        ? [
            upsertAgendaServiceDetailStatement(env.DB, tenantId, id, revision, {
              duration: offer.duration ?? null,
              returnAfterDays: offer.return_after_days ?? null,
            }),
          ]
        : []),
    ];
  });
}

/** Gravações que acompanham o nascimento de um negócio de qualquer modelo. */
function seedStatements(
  env: Env,
  nicheTemplate: string | null,
  options: PresetSeedOptions,
  offers: readonly SuggestedOffer[] = [],
  offersVertical?: VerticalId,
) {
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
    ...(offersVertical ? offerStatements(env, tenantId, offersVertical, offers) : []),
  ];
}

function nicheInput(pack: NichePack, body: CreationBody): WorkspaceCreateInput {
  const answers = cleanNicheAnswers(pack, body.answers);
  return {
    name: body.name,
    preset_id: pack.presetFor(answers),
    niche_template: pack.id,
    profile: {
      ...(body.address ? { address: body.address } : {}),
      ...(body.schedule_days ? { schedule_days: body.schedule_days } : {}),
      niche_answers: answers,
    },
  };
}

function nicheSeed(env: Env, pack: NichePack, input: WorkspaceCreateInput) {
  const vertical = getBusinessPreset(input.preset_id).vertical;
  return seedStatements(env, input.niche_template, {}, pack.suggestedOffers, vertical);
}

export async function createBusinessFromNiche(env: Env, userId: number, body: CreationBody) {
  const pack = getReadyNichePack(body.niche);
  const input = nicheInput(pack, body);
  const created = await createWorkspace(env.DB, userId, input, nicheSeed(env, pack, input));
  return { ...created, team_structure: body.team_structure };
}

export async function rebuildBusinessFromNiche(
  env: Env,
  tenant: Pick<Tenant, 'id' | 'slug' | 'owner_user_id'>,
  userId: number,
  body: CreationBody,
) {
  const pack = getReadyNichePack(body.niche);
  const input = nicheInput(pack, body);
  const rebuilt = await rebuildEmptyWorkspace(
    env.DB,
    tenant,
    userId,
    input,
    nicheSeed(env, pack, input),
  );
  return { ...rebuilt, team_structure: body.team_structure };
}

/**
 * Cria um negócio de qualquer modelo, sem ramo pronto. A tela de criação só oferece ramos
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
