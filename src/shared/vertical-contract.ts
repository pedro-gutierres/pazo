import type * as v from 'valibot';
import type { StoredCatalogItem } from './types';

export const VERTICAL_IDS = ['agenda', 'consultive', 'store'] as const;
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

export interface VerticalNicheTemplate {
  id: string;
  label: string;
  vertical: VerticalId;
  vocabularyOverride?: Partial<VerticalVocabulary>;
  defaultAddons?: readonly GrowthAddonId[];
  professionalRegistryLabel?: string;
  sampleCatalog?: ReadonlyArray<{ name: string; category?: string; price_cents?: number }>;
}

export interface VerticalClientDefinition {
  id: VerticalId;
  name: string;
  vocabulary: VerticalVocabulary;
  catalogItemTypes: readonly string[];
  menu: readonly VerticalMenuEntry[];
  overviewCards: readonly VerticalOverviewCard[];
  suggestedIntegrations: readonly VerticalIntegrationSuggestion[];
  asksSoloOrTeam: boolean;
  defaultAddons: readonly GrowthAddonId[];
  nicheTemplates: readonly VerticalNicheTemplate[];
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

export const GROWTH_ADDONS: Record<GrowthAddonId, GrowthAddonDefinition> = {
  crm: { id: 'crm', name: 'Funil', tab: 'crm', icon: 'kanban' },
  followup: { id: 'followup', name: 'Follow-up', tab: 'followup', icon: 'repeat' },
  tracking: { id: 'tracking', name: 'Tráfego', tab: 'tracking', icon: 'radar' },
};

export const VERTICAL_CLIENT_REGISTRY: Record<VerticalId, VerticalClientDefinition> = {
  agenda: {
    id: 'agenda',
    name: 'Agenda',
    vocabulary: {
      catalogLabel: 'Serviços',
      catalogItemSingular: 'serviço',
      catalogItemPlural: 'serviços',
      operationLabel: 'Agenda',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['service'],
    menu: [
      { id: 'agenda', tab: 'agenda', label: 'Agenda', zone: 'operation', icon: 'calendar' },
      {
        id: 'conversas',
        tab: 'conversas',
        label: 'Conversas',
        zone: 'operation',
        icon: 'message',
      },
      {
        id: 'catalogo',
        tab: 'catalogo/servicos',
        label: 'Serviços',
        zone: 'business',
        icon: 'briefcase',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'today_appointments', label: 'Horários de hoje', metric: 'appointments_today' },
      { id: 'pending_confirmations', label: 'Confirmações pendentes', metric: 'confirmations_due' },
      { id: 'no_shows', label: 'Faltas', metric: 'appointments_no_show' },
    ],
    suggestedIntegrations: [
      { id: 'google_calendar', label: 'Google Agenda', available: false },
      { id: 'mercado_pago', label: 'Mercado Pago', available: false },
    ],
    asksSoloOrTeam: true,
    defaultAddons: [],
    nicheTemplates: [
      {
        id: 'salon',
        label: 'Salão de beleza',
        vertical: 'agenda',
        sampleCatalog: [
          { name: 'Corte feminino', category: 'Cabelo', price_cents: 8000 },
          { name: 'Escova', category: 'Cabelo', price_cents: 6000 },
        ],
      },
      {
        id: 'barbershop',
        label: 'Barbearia',
        vertical: 'agenda',
        sampleCatalog: [
          { name: 'Corte masculino', category: 'Cabelo', price_cents: 4500 },
          { name: 'Barba', category: 'Barba', price_cents: 3500 },
        ],
      },
      {
        id: 'health_clinic',
        label: 'Consultório e saúde',
        vertical: 'agenda',
        vocabularyOverride: {
          catalogLabel: 'Consultas e procedimentos',
          catalogItemSingular: 'consulta',
          catalogItemPlural: 'consultas',
          customerSingular: 'paciente',
          customerPlural: 'pacientes',
        },
        professionalRegistryLabel: 'Registro profissional (CRM, CRO, CRP, CREFITO)',
        sampleCatalog: [{ name: 'Consulta inicial', category: 'Consultas', price_cents: 20000 }],
      },
    ],
  },
  consultive: {
    id: 'consultive',
    name: 'Consultivo',
    vocabulary: {
      catalogLabel: 'Catálogo',
      catalogItemSingular: 'oferta',
      catalogItemPlural: 'ofertas',
      operationLabel: 'Funil',
      customerSingular: 'lead',
      customerPlural: 'leads',
    },
    catalogItemTypes: ['service', 'product'],
    menu: [
      { id: 'crm', tab: 'crm', label: 'Funil', zone: 'operation', icon: 'kanban' },
      {
        id: 'conversas',
        tab: 'conversas',
        label: 'Conversas',
        zone: 'operation',
        icon: 'message',
      },
      {
        id: 'catalogo',
        tab: 'catalogo/servicos',
        label: 'Catálogo',
        zone: 'business',
        icon: 'briefcase',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'new_leads', label: 'Leads novos', metric: 'leads_new' },
      { id: 'by_stage', label: 'Por etapa do funil', metric: 'leads_by_stage' },
      { id: 'unanswered', label: 'Sem resposta', metric: 'leads_unanswered' },
    ],
    suggestedIntegrations: [],
    asksSoloOrTeam: true,
    defaultAddons: ['crm', 'followup'],
    nicheTemplates: [
      {
        id: 'real_estate',
        label: 'Imobiliária',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Imóveis',
          catalogItemSingular: 'imóvel',
          catalogItemPlural: 'imóveis',
        },
      },
      {
        id: 'consulting',
        label: 'Consultoria ou escritório',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Serviços',
          catalogItemSingular: 'serviço',
          catalogItemPlural: 'serviços',
        },
      },
    ],
  },
  store: {
    id: 'store',
    name: 'Loja',
    vocabulary: {
      catalogLabel: 'Produtos',
      catalogItemSingular: 'produto',
      catalogItemPlural: 'produtos',
      operationLabel: 'Vendas',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['physical', 'digital'],
    menu: [
      {
        id: 'conversas',
        tab: 'conversas',
        label: 'Conversas',
        zone: 'operation',
        icon: 'message',
      },
      {
        id: 'catalogo',
        tab: 'catalogo/produtos',
        label: 'Produtos',
        zone: 'business',
        icon: 'package',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'sales_today', label: 'Vendas de hoje', metric: 'sales_today' },
      { id: 'pending_payments', label: 'Pagamentos a conferir', metric: 'charges_informed' },
    ],
    suggestedIntegrations: [
      { id: 'shopify', label: 'Shopify', available: false },
      { id: 'mercado_pago', label: 'Mercado Pago', available: false },
    ],
    asksSoloOrTeam: true,
    defaultAddons: ['crm', 'followup'],
    nicheTemplates: [
      {
        id: 'infoproduct',
        label: 'Curso ou infoproduto',
        vertical: 'store',
        sampleCatalog: [{ name: 'Curso completo', category: 'Cursos', price_cents: 29700 }],
      },
      {
        id: 'online_store',
        label: 'Loja online',
        vertical: 'store',
        sampleCatalog: [{ name: 'Produto destaque', category: 'Destaques', price_cents: 9900 }],
      },
    ],
  },
};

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
