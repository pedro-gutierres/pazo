import {
  getClientVertical,
  isVerticalId,
  resolveNicheTemplate,
  type VerticalSimulationExample,
} from '../../shared/vertical-contract';

export type SimulationPersonaExample = VerticalSimulationExample;

/** Exemplo de cliente do simulador, lido diretamente do registro de verticais e modelos de nicho. */
export function simulationClientExample(
  vertical?: string | null,
  nicheTemplate?: string | null,
): SimulationPersonaExample {
  const verticalId = isVerticalId(vertical) ? vertical : 'agenda';
  const template = resolveNicheTemplate(verticalId, nicheTemplate);
  if (template?.simulationExample) return template.simulationExample;
  return getClientVertical(verticalId).simulationExample;
}
