import {
  GROWTH_ADDONS,
  type GrowthAddonDefinition,
  type GrowthAddonId,
  VERTICAL_IDS,
  type VerticalDefinition,
  type VerticalId,
} from '../shared/vertical-contract';
import { agendaVertical } from '../verticals/agenda';
import { consultiveVertical } from '../verticals/consultive';
import { storeVertical } from '../verticals/store';

export const VERTICALS_REGISTRY: Record<VerticalId, VerticalDefinition> = {
  agenda: agendaVertical,
  consultive: consultiveVertical,
  store: storeVertical,
};

export function getVertical(id: VerticalId): VerticalDefinition {
  return VERTICALS_REGISTRY[id];
}

export function listVerticals(): readonly VerticalDefinition[] {
  return VERTICAL_IDS.map((id) => VERTICALS_REGISTRY[id]);
}

export function getGrowthAddon(id: GrowthAddonId): GrowthAddonDefinition {
  return GROWTH_ADDONS[id];
}

export function listRegisteredGrowthAddons(): readonly GrowthAddonDefinition[] {
  return Object.values(GROWTH_ADDONS);
}
