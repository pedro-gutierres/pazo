import * as v from 'valibot';
import type { RuleSummary } from '../rules/contract';
import {
  CREATABLE_PRESET_IDS,
  presetForNiche,
  type CreatablePresetId,
} from '../shared/business-presets';
import {
  GROWTH_ADDON_IDS,
  getClientVertical,
  resolveNicheTemplate,
  type GrowthAddonId,
  type VerticalId,
} from '../shared/vertical-contract';
import type {
  BusinessOffering,
  BusinessTeamStructure,
  Tenant,
  WorkspaceModules,
} from '../shared/types';

// Corpos e respostas de negócio / onboarding. Roda no painel e no Worker: não importe nada que
// dependa do Worker.

/** Corpo de POST /api/workspaces: o modelo só é escolhido aqui e fica travado depois. */
export const workspaceCreateBody = v.object({
  name: v.optional(v.string()),
  preset_id: v.picklist(CREATABLE_PRESET_IDS),
  niche_template: v.nullish(v.string()),
  /** Ferramentas de crescimento iniciais; sem a lista, valem as padrão do tipo e do vocabulário. */
  addons: v.optional(v.array(v.picklist(GROWTH_ADDON_IDS))),
});
export type WorkspaceCreateInput = v.InferOutput<typeof workspaceCreateBody>;

/** Corpo de PATCH /api/workspace/settings: nome, vocabulário e ferramentas de crescimento. */
export const workspaceSettingsBody = v.object({
  name: v.optional(v.string()),
  niche_template: v.nullish(v.string()),
  addons: v.optional(v.array(v.picklist(GROWTH_ADDON_IDS))),
});
export type WorkspaceSettingsInput = v.InferOutput<typeof workspaceSettingsBody>;

export type AttendanceBlocker =
  | 'business_info'
  | 'rule'
  | 'agenda_setup'
  | 'bookable_offer'
  | 'agenda'
  | 'catalog_items'
  | 'closer_professional'
  | 'orders_catalog'
  | 'whatsapp_connection'
  | 'instagram_connection';

export interface SecondaryVerticalReadiness {
  addon: VerticalId;
  label: string;
  ready: boolean;
  pending: string[];
  actionTab: string;
}

export interface WorkspaceReadiness {
  training: boolean;
  whatsapp: boolean;
  agenda: boolean;
}

export interface WorkspaceChannelAccess {
  ready: boolean;
  enabled: boolean;
  can_operate: boolean;
  connected: boolean;
  account_label: string | null;
  rule: RuleSummary | null;
  requires_catalog: boolean;
  can_simulate: boolean;
  requires_agenda: boolean;
  blockers: AttendanceBlocker[];
  readiness: WorkspaceReadiness;
}

export interface WorkspaceAccess {
  can_prepare: boolean;
  can_read_history: boolean;
  can_operate: boolean;
  readiness: WorkspaceReadiness;
  preset_id?: CreatablePresetId;
  vertical?: VerticalId;
  niche_template?: string | null;
  addons?: GrowthAddonId[];
  modules: WorkspaceModules;
  team_structure: BusinessTeamStructure | null;
  offerings: BusinessOffering[];
  settings_missing: string[];
  schedule_mode: Tenant['schedule_mode'] | null;
  setup: { has_offer: boolean; has_business_info: boolean };
  secondary_readiness?: SecondaryVerticalReadiness[];
  channels: {
    whatsapp: WorkspaceChannelAccess;
    instagram: WorkspaceChannelAccess;
  };
}

/** Teto mensal de respostas de um negócio na Visão geral; `null` remove o teto. */
export const workspaceQuotaBody = v.object({
  monthly_responses_limit: v.nullable(v.number()),
});

export type WorkspaceQuotaResponse = {
  monthly_responses_limit: number | null;
};

export const workspaceSuggestionBody = v.object({
  description: v.pipe(v.string(), v.trim(), v.minLength(2), v.maxLength(400)),
});

export interface WorkspaceSuggestion {
  preset_id: CreatablePresetId;
  vertical: VerticalId;
  niche_template: string | null;
  label: string;
  default_addons: GrowthAddonId[];
  asks_solo_or_team: boolean;
}

const NICHE_KEYWORDS: readonly {
  vertical: VerticalId;
  niche: string | null;
  label: string;
  patterns: RegExp;
}[] = [
  {
    vertical: 'orders',
    niche: 'pizzeria',
    label: 'Pizzaria',
    patterns: /\b(pizzaria|pizza|esfiharia|esfiha|forno\s+a\s+lenha)/i,
  },
  {
    vertical: 'orders',
    niche: 'burger_shop',
    label: 'Hamburgueria',
    patterns:
      /\b(hamburgueria|hamb[uú]rguer|burger|lanchonete|lanche|hot\s*dog|cachorro\s+quente)/i,
  },
  {
    vertical: 'orders',
    niche: 'lunchbox',
    label: 'Marmitaria',
    patterns:
      /\b(marmita|marmitaria|quentinha|comida\s+caseira|restaurante\s+delivery|prato\s+feito)/i,
  },
  {
    vertical: 'orders',
    niche: 'acai_shop',
    label: 'Açaiteria',
    patterns: /\b(a[cç]a[ií]|sorveteria|sorvete|gelateria|milk\s*shake)/i,
  },
  {
    vertical: 'orders',
    niche: 'japanese_food',
    label: 'Comida japonesa',
    patterns: /\b(sushi|temaki|sashimi|comida\s+japonesa|japon[eê]s|oriental|yakisoba)/i,
  },
  {
    vertical: 'orders',
    niche: 'bakery_confections',
    label: 'Confeitaria e encomendas',
    patterns:
      /\b(confeitaria|bolo|bolos|doceria|doces|salgados|encomenda|torta|brigadeiro|cupcake|cestas?\s+de\s+caf[eé])/i,
  },
  {
    vertical: 'orders',
    niche: 'neighborhood_store',
    label: 'Loja de bairro',
    patterns:
      /\b(padaria|a[cç]ougue|hortifruti|mercearia|mercado|supermercado|dep[oó]sito|bebidas|adega|distribuidora|g[aá]s\s+e\s+[aá]gua|delivery)/i,
  },
  {
    vertical: 'agenda',
    niche: 'barbershop',
    label: 'Barbearia',
    patterns: /\b(barbearia|barbeiro|corte\s+e\s+barba|navalha)/i,
  },
  {
    vertical: 'agenda',
    niche: 'salon',
    label: 'Salão de beleza',
    patterns:
      /\b(sal[aã]o|cabeleireir|manicure|pedicure|unha|escova|sobrancelha|c[ií]lio|studio\s+de\s+beleza)/i,
  },
  {
    vertical: 'agenda',
    niche: 'health_clinic',
    label: 'Clínica ou consultório',
    patterns:
      /\b(cl[ií]nica|consult[oó]rio|dentista|odonto|m[eé]dic|psic[oó]log|fisioterap|nutricion|fono|dermato|ortoped|veterin[aá]ri|sa[uú]de)/i,
  },
  {
    vertical: 'agenda',
    niche: 'aesthetics',
    label: 'Estética',
    patterns:
      /\b(est[eé]tica|harmoniza[cç][aã]o|botox|limpeza\s+de\s+pele|depila[cç][aã]o|massagem|spa\b)/i,
  },
  {
    vertical: 'agenda',
    niche: 'personal_trainer',
    label: 'Personal trainer',
    patterns: /\b(personal|academia|pilates|crossfit|treino|treinador|yoga|aula\s+particular)/i,
  },
  {
    vertical: 'consultive',
    niche: 'real_estate',
    label: 'Imobiliária ou corretor',
    patterns: /\b(imobili[aá]ria|corretor|im[oó]ve(?:l|is)|apartamentos?|aluguel|loteamento)/i,
  },
  {
    vertical: 'consultive',
    niche: 'law_firm',
    label: 'Escritório de advocacia',
    patterns:
      /\b(advogad|advocacia|jur[ií]dic|escrit[oó]rio\s+de\s+direito|previdenci[aá]ri|trabalhista)/i,
  },
  {
    vertical: 'consultive',
    niche: 'accounting',
    label: 'Contabilidade',
    patterns: /\b(contabilidade|contador|cont[aá]bil|cnpj|imposto\s+de\s+renda|bpo\s+financeiro)/i,
  },
  {
    vertical: 'consultive',
    niche: 'consulting',
    label: 'Consultoria ou agência',
    patterns:
      /\b(ag[eê]ncia|consultoria|b2b\b|software|tr[aá]fego\s+pago|marketing|mentoria|solar|energia\s+solar|seguros|cons[oó]rcio)/i,
  },
  {
    vertical: 'store',
    niche: 'infoproduct',
    label: 'Curso ou infoproduto',
    patterns: /\b(infoproduto|curso\s+online|curso\s+gravado|e-?book|treinamento\s+online)/i,
  },
  {
    vertical: 'store',
    niche: 'clothing_store',
    label: 'Loja de roupas',
    patterns:
      /\b(roupas?|moda\b|boutique|cal[cç]ados?|t[eê]nis|vestidos?|camisetas?|acess[oó]rios?|joias?|semijoias?)/i,
  },
  {
    vertical: 'store',
    niche: 'cosmetics_store',
    label: 'Loja de cosméticos',
    patterns: /\b(cosm[eé]tic|perfume|perfumaria|maquiagem|skincare|hidratante|suplemento)/i,
  },
  {
    vertical: 'store',
    niche: 'electronics_store',
    label: 'Loja de eletrônicos',
    patterns:
      /\b(eletr[oô]nic|celular|iphone|notebook|inform[aá]tica|assist[eê]ncia\s+t[eé]cnica|acess[oó]rios\s+de\s+celular)/i,
  },
  {
    vertical: 'store',
    niche: 'online_store',
    label: 'Loja online',
    patterns: /\b(loja\s+online|e-?commerce|shopify)/i,
  },
  {
    vertical: 'store',
    niche: null,
    label: 'Loja ou vendas',
    patterns: /\b(loja|vendo|vendas|curso|produto|cat[aá]logo)/i,
  },
  {
    vertical: 'agenda',
    niche: null,
    label: 'Atendimento com hora marcada',
    patterns: /\b(agend|hor[aá]rio|atendimento|sess[aã]o|consulta|servi[cç]o)/i,
  },
];

export function classifyBusinessDescription(description: string): WorkspaceSuggestion {
  const text = description.trim();
  for (const rule of NICHE_KEYWORDS) {
    if (rule.patterns.test(text)) {
      const def = getClientVertical(rule.vertical);
      const validTemplate = resolveNicheTemplate(rule.vertical, rule.niche);
      return {
        preset_id: presetForNiche(rule.vertical, validTemplate?.id ?? null),
        vertical: rule.vertical,
        niche_template: validTemplate?.id ?? null,
        label: validTemplate?.label ?? rule.label,
        default_addons: [...def.defaultAddons],
        asks_solo_or_team: def.asksSoloOrTeam,
      };
    }
  }
  const fallback = getClientVertical('agenda');
  return {
    preset_id: 'agenda_services',
    vertical: 'agenda',
    niche_template: null,
    label: fallback.name,
    default_addons: [...fallback.defaultAddons],
    asks_solo_or_team: fallback.asksSoloOrTeam,
  };
}
