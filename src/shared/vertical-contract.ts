import type * as v from 'valibot';
import type { CatalogItem, StoredCatalogItem } from './types';
import { GROWTH_ADDONS, VERTICAL_CLIENT_REGISTRY } from './vertical-definitions';

export { GROWTH_ADDONS, VERTICAL_CLIENT_REGISTRY };

export const VERTICAL_IDS = ['agenda', 'consultive', 'store', 'orders'] as const;
export type VerticalId = (typeof VERTICAL_IDS)[number];

/** Identificador estável usado para o atendimento compartilhado de negócio fora do Consultivo. */
export const businessAttendanceId = 'attendance:business' as const;

export const GROWTH_ADDON_IDS = ['crm', 'followup', 'tracking'] as const;
export type GrowthAddonId = (typeof GROWTH_ADDON_IDS)[number];

export type AddonId = GrowthAddonId | VerticalId;

export const CATALOG_PRICE_TYPES = ['fixed', 'from', 'by_option', 'quote'] as const;
export type CatalogPriceType = (typeof CATALOG_PRICE_TYPES)[number];

export interface VerticalVocabulary {
  catalogLabel: string;
  catalogItemSingular: string;
  catalogItemPlural: string;
  operationLabel: string;
  customerSingular: string;
  customerPlural: string;
}

export interface VerticalMenuEntry {
  id: string;
  tab: string;
  label: string;
  zone: 'operation' | 'business';
  icon: string;
  requiresTeam?: boolean;
}

export interface VerticalOverviewCard {
  id: string;
  label: string;
  metric: string;
}

export interface VerticalIntegrationSuggestion {
  id: string;
  label: string;
  available: boolean;
}

export interface VerticalSimulationExample {
  personaLabel: string;
  message: string;
}

export interface VerticalNicheTemplate {
  id: string;
  label: string;
  vertical: VerticalId;
  vocabularyOverride?: Partial<VerticalVocabulary>;
  defaultAddons?: readonly GrowthAddonId[];
  professionalRegistryLabel?: string;
  sampleCatalog?: ReadonlyArray<{ name: string; category?: string; price_cents?: number }>;
  simulationExample?: VerticalSimulationExample;
}

export interface VerticalClientDefinition {
  id: VerticalId;
  name: string;
  vocabulary: VerticalVocabulary;
  catalogItemTypes: readonly string[];
  /** true apenas para verticais que mantêm regras de qualificação por canal (ex.: Consultivo). */
  usesChannelRules?: boolean;
  menu: readonly VerticalMenuEntry[];
  overviewCards: readonly VerticalOverviewCard[];
  suggestedIntegrations: readonly VerticalIntegrationSuggestion[];
  asksSoloOrTeam: boolean;
  defaultAddons: readonly GrowthAddonId[];
  nicheTemplates: readonly VerticalNicheTemplate[];
  simulationExample: VerticalSimulationExample;
}

export interface VerticalReadinessItem {
  id: string;
  label: string;
  ready: boolean;
  actionTab: string;
}

export interface VerticalAiToolSpec {
  name: string;
  description: string;
  /** true quando a ferramenta não exige nova rodada do modelo após resposta visível. */
  silent?: boolean;
  /** Esquema JSON de entrada para ferramentas plugáveis registradas pela vertical. */
  schema?: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface VerticalToolContext {
  db: D1Database;
  tenantId: string;
  channel: string;
  mode: 'production' | 'simulation';
  conversationId?: string;
  contactId?: string | null;
  catalog?: readonly CatalogItem[];
  allowCatalogActions?: boolean;
}

export interface VerticalToolOutcome {
  payload: Record<string, unknown>;
  isError?: boolean;
  aborted?: boolean;
}

export type VerticalToolExecutor = (
  toolName: string,
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
) => Promise<VerticalToolOutcome | null>;

export interface RegisteredAttendance {
  vertical: VerticalId;
  activeVerticals: readonly VerticalId[];
  instructions: string;
  addonInstructions?: readonly string[];
  toolNames: readonly string[];
  silentToolNames: readonly string[];
  extraTools?: ReadonlyArray<{
    name: string;
    description: string;
    input_schema: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  }>;
  executeTool?: VerticalToolExecutor;
}

export interface VerticalPromptContext {
  isTeam: boolean;
  vocabulary: VerticalVocabulary;
  attendanceConfig: Record<string, unknown>;
}

export interface VerticalCatalogAdapter {
  buildDetailStatements: (
    db: D1Database,
    tenantId: string,
    item: StoredCatalogItem,
    revision: string,
  ) => D1PreparedStatement[];
  referencingSql: () => string;
}

export interface VerticalAttendanceAdapter {
  /** Expressão SQL que projeta o JSON de seleção desta vertical, ou `'NULL'` se usa regras por canal. */
  selectionSql: (tenantExpr: string) => string;
  /** Expressão SQL booleana (`EXISTS (...)`) indicando que o atendimento desta vertical está configurado. */
  configuredSql: (tenantExpr: string) => string;
  /** Peça de gravação da seleção de ofertas da vertical no mesmo lote da pausa de canais. */
  writeSelectionStatement?: (
    db: D1Database,
    input: {
      tenantId: string;
      selection: Record<string, unknown>;
      version: string;
      previous: string | null;
      expectedCatalog: string;
    },
  ) => D1PreparedStatement;
}

export interface VerticalDefinition extends VerticalClientDefinition {
  attendanceSchema: v.GenericSchema;
  aiTools: readonly VerticalAiToolSpec[];
  buildPromptInstructions: (ctx: VerticalPromptContext) => string;
  readinessItems: readonly string[];
  catalog: VerticalCatalogAdapter;
  attendance: VerticalAttendanceAdapter;
  /** Executor de ferramentas plugáveis da vertical (usado em produção e simulação). */
  executeTool?: VerticalToolExecutor;
}

export interface GrowthAddonDefinition {
  id: GrowthAddonId;
  name: string;
  tab: string;
  icon: string;
}

export function verticalUsesChannelRules(vertical?: string | null): boolean {
  return isVerticalId(vertical)
    ? VERTICAL_CLIENT_REGISTRY[vertical].usesChannelRules === true
    : false;
}

export function verticalCatalogSections(
  vertical?: string | null,
): readonly ('product' | 'service')[] {
  if (!isVerticalId(vertical)) return ['product', 'service'];
  const types = VERTICAL_CLIENT_REGISTRY[vertical].catalogItemTypes;
  const sections: ('product' | 'service')[] = [];
  if (types.some((type) => type === 'physical' || type === 'digital' || type === 'product')) {
    sections.push('product');
  }
  if (types.includes('service')) {
    sections.push('service');
  }
  return sections.length ? sections : ['product', 'service'];
}

export const MAX_WORKSPACE_MENU_ITEMS = 8;

export function isVerticalId(value: unknown): value is VerticalId {
  return typeof value === 'string' && (VERTICAL_IDS as readonly string[]).includes(value);
}

export function isGrowthAddonId(value: unknown): value is GrowthAddonId {
  return typeof value === 'string' && (GROWTH_ADDON_IDS as readonly string[]).includes(value);
}

export function isAddonId(value: unknown): value is AddonId {
  return isGrowthAddonId(value) || isVerticalId(value);
}

export function getClientVertical(id: VerticalId): VerticalClientDefinition {
  return VERTICAL_CLIENT_REGISTRY[id];
}

export function resolveNicheTemplate(
  vertical: VerticalId,
  nicheTemplate?: string | null,
): VerticalNicheTemplate | null {
  if (!nicheTemplate) return null;
  return (
    VERTICAL_CLIENT_REGISTRY[vertical].nicheTemplates.find((t) => t.id === nicheTemplate) ?? null
  );
}

export function resolveVerticalVocabulary(
  vertical: VerticalId,
  nicheTemplate?: string | null,
): VerticalVocabulary {
  const base = VERTICAL_CLIENT_REGISTRY[vertical].vocabulary;
  const template = resolveNicheTemplate(vertical, nicheTemplate);
  return template?.vocabularyOverride ? { ...base, ...template.vocabularyOverride } : base;
}

export function listClientVerticals(): readonly VerticalClientDefinition[] {
  return VERTICAL_IDS.map((id) => VERTICAL_CLIENT_REGISTRY[id]);
}

export function listGrowthAddons(): readonly GrowthAddonDefinition[] {
  return GROWTH_ADDON_IDS.map((id) => GROWTH_ADDONS[id]);
}
