import { presetForNiche } from '../../src/shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../../src/shared/vertical-contract';

/** Opções curtas dos testes para montar o corpo de POST /api/workspaces. */
export interface TestWorkspaceShape {
  vertical?: VerticalId;
  crm?: boolean;
  followup?: boolean;
  tracking?: boolean;
  health?: boolean;
}

/** Corpo de criação de negócio a partir do tipo e das ferramentas de crescimento desejadas. */
export function testWorkspaceBody(name: string, shape: TestWorkspaceShape = {}) {
  const vertical = shape.vertical ?? 'agenda';
  const nicheTemplate = shape.health ? 'health_clinic' : null;
  const addons: GrowthAddonId[] = [];
  if (shape.crm ?? true) addons.push('crm');
  if (shape.followup) addons.push('followup');
  if (shape.tracking ?? true) addons.push('tracking');
  return {
    name,
    // A Agenda dos testes vende serviço e produto: usa o modelo com as duas páginas de oferta.
    preset_id:
      vertical === 'agenda' ? 'agenda_services_products' : presetForNiche(vertical, nicheTemplate),
    niche_template: nicheTemplate,
    addons,
  };
}

/** Atalho dos testes que descrevem o negócio por ferramentas ligadas (sem Agenda = Consultivo ou Loja). */
export function testWorkspaceBodyFor(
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
  return testWorkspaceBody(name, { ...flags, vertical: resolved });
}
