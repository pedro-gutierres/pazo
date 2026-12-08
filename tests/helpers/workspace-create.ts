import { createHmac } from 'node:crypto';
import type { CreationDecision } from '../../src/app/business-creation-contract';
import type { PresetId } from '../../src/shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../../src/shared/vertical-contract';

/** Opções curtas dos testes para montar o corpo de POST /api/workspaces. */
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

/**
 * Assina uma decisão de criação como o servidor faz ao fim das perguntas (mesmo formato de
 * `signCreationDecision`), para os testes criarem negócios sem chamar o Sonnet.
 */
export function signTestDecision(
  secret: string,
  decision: Omit<CreationDecision, 'v' | 'exp'> & Partial<Pick<CreationDecision, 'exp'>>,
): string {
  const full: CreationDecision = {
    v: 1,
    exp: Date.now() + 60 * 60 * 1000,
    ...decision,
  };
  const payload = Buffer.from(JSON.stringify(full)).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(`business-creation.${payload}`)
    .digest('base64url');
  return `${payload}.${signature}`;
}

/** Corpo de criação de negócio a partir do tipo e das ferramentas de crescimento desejadas. */
export function testWorkspaceBody(secret: string, name: string, shape: TestWorkspaceShape = {}) {
  const vertical = shape.vertical ?? 'agenda';
  const addons: GrowthAddonId[] = [];
  if (shape.crm ?? true) addons.push('crm');
  if (shape.followup) addons.push('followup');
  if (shape.tracking ?? true) addons.push('tracking');
  return {
    decision: signTestDecision(secret, {
      preset_id: PRESET_BY_VERTICAL[vertical],
      niche_template: shape.health ? 'health_clinic' : null,
      name,
      team_structure: null,
      profile: {},
      options: { delivery: null, pickup: null, preorder: null },
      addons,
    }),
  };
}

/** Atalho dos testes que descrevem o negócio por ferramentas ligadas (sem Agenda = Consultivo ou Loja). */
export function testWorkspaceBodyFor(
  secret: string,
  name: string,
  vertical: VerticalId | undefined,
  flags: {
    agenda?: boolean;
    crm?: boolean;
    followup?: boolean;
    tracking?: boolean;
    health?: boolean;
  } = {},
) {
  const resolved =
    vertical ??
    (flags.agenda === false ? (flags.crm === false ? 'store' : 'consultive') : 'agenda');
  return testWorkspaceBody(secret, name, { ...flags, vertical: resolved });
}
