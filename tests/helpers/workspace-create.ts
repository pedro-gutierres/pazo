import { getSessionFromRequest } from '../../src/account/auth';
import { createBusinessForPreset } from '../../src/app/workspace/business-creation';
import type { PresetId } from '../../src/shared/business-presets';
import type { Env } from '../../src/shared/types';
import type { GrowthAddonId, VerticalId } from '../../src/shared/vertical-contract';

/** Opções curtas dos testes para montar um negócio de qualquer modelo. */
export interface TestWorkspaceShape {
  vertical?: VerticalId;
  crm?: boolean;
  followup?: boolean;
  tracking?: boolean;
  health?: boolean;
}

const PRESET_BY_VERTICAL: Record<VerticalId, PresetId> = {
  // A Agenda dos testes vende serviço e produto: usa o modelo com as duas páginas de oferta.
  agenda: 'agenda_services_products',
  consultive: 'consultive_leads',
  store: 'link_sales',
  orders: 'orders_menu',
  quotes: 'quotes_services',
};

/** Modelo mais simples de cada tipo, para os testes que gravam o negócio direto no banco. */
export function testDefaultPreset(vertical: VerticalId): PresetId {
  return vertical === 'agenda' ? 'agenda_services' : PRESET_BY_VERTICAL[vertical];
}

export interface TestBusiness {
  id: string;
  slug: string;
  name: string;
}

/**
 * Cria, para a pessoa da sessão, um negócio do modelo pedido. A tela só cria ramos prontos; os
 * testes precisam de negócios de todos os modelos e usam o mesmo caminho do servidor.
 */
export async function createTestBusiness(
  env: Env,
  cookie: string,
  name: string,
  shape: TestWorkspaceShape = {},
): Promise<TestBusiness> {
  const session = await getSessionFromRequest(
    new Request('https://pazo.test/', { headers: { cookie } }),
    env.AUTH_SECRET,
  );
  if (!session) throw new Error('Sessão de teste inválida.');
  const vertical = shape.vertical ?? 'agenda';
  const addons: GrowthAddonId[] = [];
  if (shape.crm ?? true) addons.push('crm');
  if (shape.followup) addons.push('followup');
  if (shape.tracking ?? true) addons.push('tracking');
  const created = await createBusinessForPreset(env, session.userId, {
    name,
    preset_id: PRESET_BY_VERTICAL[vertical],
    niche_template: shape.health ? 'health_clinic' : null,
    addons,
  });
  return created.workspace;
}

/** Atalho dos testes que descrevem o negócio por ferramentas ligadas (sem Agenda = Consultivo ou Loja). */
export function createTestBusinessFor(
  env: Env,
  cookie: string,
  name: string,
  vertical: VerticalId | undefined,
  flags: {
    agenda?: boolean;
    crm?: boolean;
    followup?: boolean;
    tracking?: boolean;
    health?: boolean;
  } = {},
): Promise<TestBusiness> {
  const resolved =
    vertical ??
    (flags.agenda === false ? (flags.crm === false ? 'store' : 'consultive') : 'agenda');
  return createTestBusiness(env, cookie, name, { ...flags, vertical: resolved });
}

/** Corpo de POST /api/workspaces para os testes da própria rota de criação. */
export function testCreationBody(
  name: string,
  niche: 'dentist' | 'salon' | 'aesthetics' = 'salon',
) {
  return { niche, name, answers: {}, requestId: crypto.randomUUID() };
}
