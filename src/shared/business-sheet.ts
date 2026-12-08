import type { PresetId } from './business-presets';

// Ficha do negócio montada pelas perguntas de criação. A IA só preenche a ficha; quem escolhe o
// modelo é `choosePreset`, uma função pura e testada. Módulo puro: roda no Worker e no painel.

export const SHEET_CERTAINTIES = ['high', 'medium', 'low', 'unknown'] as const;
export type SheetCertainty = (typeof SHEET_CERTAINTIES)[number];

/** Como a venda fecha na conversa. `elsewhere` = fecha em outro sistema; `unsupported` = fora. */
export const CLOSES_BY = [
  'appointment',
  'order',
  'link',
  'human',
  'quote',
  'elsewhere',
  'unsupported',
] as const;
export type ClosesBy = (typeof CLOSES_BY)[number];

export const SHEET_OFFERS = ['services', 'products', 'food'] as const;
export type SheetOffer = (typeof SHEET_OFFERS)[number];

export interface SheetField<T> {
  value: T | null;
  certainty: SheetCertainty;
}

export interface BusinessSheet {
  segment: SheetField<string>;
  /** Vocabulário do negócio (`niche_template`); o código descarta o que o modelo não permite. */
  niche: SheetField<string>;
  closes_by: SheetField<ClosesBy>;
  offer: SheetField<SheetOffer>;
  /** Só importa quando fecha por horário: sem preço fixo, o serviço é orçado antes. */
  fixed_price: SheetField<boolean>;
  /** Só importa quando fecha por horário: vende produto junto dos serviços. */
  sells_products: SheetField<boolean>;
  health: SheetField<boolean>;
  delivery: SheetField<boolean>;
  pickup: SheetField<boolean>;
  preorder: SheetField<boolean>;
  at_customer: SheetField<boolean>;
  team: SheetField<'solo' | 'team'>;
  name: SheetField<string>;
  city: SheetField<string>;
  address: SheetField<string>;
  hours: SheetField<string>;
}

export type SheetFieldKey = keyof BusinessSheet;

/** Campos que mudam o modelo, na ordem em que são perguntados. */
export const DECISIVE_FIELDS = [
  'closes_by',
  'offer',
  'fixed_price',
  'sells_products',
  'name',
  'team',
] as const satisfies readonly SheetFieldKey[];
export type DecisiveField = (typeof DECISIVE_FIELDS)[number];

export type OutReason = 'closes_elsewhere' | 'unsupported';

/** Perguntas além de "Com o que você trabalha?". No teto, o código decide com o que tem. */
export const CREATION_MAX_FOLLOWUPS = 6;
/** O nome ainda pode ser pedido depois do teto: sem nome não existe negócio. */
export const CREATION_MAX_TURNS = CREATION_MAX_FOLLOWUPS + 2;

export type PresetChoice =
  | { kind: 'preset'; preset: PresetId }
  | { kind: 'ask'; field: DecisiveField }
  | { kind: 'out'; reason: OutReason };

export interface ChoosePresetOptions {
  /** No teto de perguntas, certeza média basta e os campos que faltam ficam no padrão. */
  final?: boolean;
}

const UNKNOWN: SheetField<never> = { value: null, certainty: 'unknown' };

export function emptyBusinessSheet(): BusinessSheet {
  return {
    segment: UNKNOWN,
    niche: UNKNOWN,
    closes_by: UNKNOWN,
    offer: UNKNOWN,
    fixed_price: UNKNOWN,
    sells_products: UNKNOWN,
    health: UNKNOWN,
    delivery: UNKNOWN,
    pickup: UNKNOWN,
    preorder: UNKNOWN,
    at_customer: UNKNOWN,
    team: UNKNOWN,
    name: UNKNOWN,
    city: UNKNOWN,
    address: UNKNOWN,
    hours: UNKNOWN,
  };
}

function settled<T>(
  field: SheetField<T>,
  final: boolean,
): field is { value: T; certainty: SheetCertainty } {
  if (field.value === null) return false;
  return field.certainty === 'high' || (final && field.certainty === 'medium');
}

/** Presets cujo motor pergunta se o dono trabalha sozinho ou com equipe. */
const ASKS_TEAM: ReadonlySet<PresetId> = new Set([
  'agenda_services',
  'agenda_services_products',
  'consultive_leads',
  'quotes_services',
]);

function structuralPreset(
  sheet: BusinessSheet,
  final: boolean,
): PresetChoice | { kind: 'structure'; preset: PresetId } {
  const closesBy = sheet.closes_by;
  if (!settled(closesBy, final)) {
    // No teto, uma resposta que nunca disse como fecha não vira negócio quebrado.
    return final ? { kind: 'out', reason: 'unsupported' } : { kind: 'ask', field: 'closes_by' };
  }
  switch (closesBy.value) {
    case 'elsewhere':
      return { kind: 'out', reason: 'closes_elsewhere' };
    case 'unsupported':
      return { kind: 'out', reason: 'unsupported' };
    case 'link':
      return { kind: 'structure', preset: 'link_sales' };
    case 'human':
      return { kind: 'structure', preset: 'consultive_leads' };
    case 'quote':
      return { kind: 'structure', preset: 'quotes_services' };
    case 'order': {
      const offer = sheet.offer;
      if (!settled(offer, final)) {
        if (!final) return { kind: 'ask', field: 'offer' };
        return { kind: 'structure', preset: 'orders_menu' };
      }
      return {
        kind: 'structure',
        preset: offer.value === 'food' ? 'orders_menu' : 'orders_retail',
      };
    }
    case 'appointment': {
      const fixed = sheet.fixed_price;
      if (!settled(fixed, final) && !final) return { kind: 'ask', field: 'fixed_price' };
      if (fixed.value === false) return { kind: 'structure', preset: 'quotes_services' };
      const sells = sheet.sells_products;
      if (!settled(sells, final) && !final) return { kind: 'ask', field: 'sells_products' };
      return {
        kind: 'structure',
        preset: sells.value === true ? 'agenda_services_products' : 'agenda_services',
      };
    }
  }
}

/**
 * Escolhe o modelo a partir da ficha, ou diz qual campo decisivo perguntar. Determinística: a
 * mesma ficha sempre dá o mesmo resultado.
 */
export function choosePreset(
  sheet: BusinessSheet,
  options: ChoosePresetOptions = {},
): PresetChoice {
  const final = options.final === true;
  const structure = structuralPreset(sheet, final);
  if (structure.kind !== 'structure') return structure;
  // Sem nome não existe negócio: o nome é perguntado mesmo no teto.
  if (sheet.name.value === null || (!final && !settled(sheet.name, final))) {
    return { kind: 'ask', field: 'name' };
  }
  if (ASKS_TEAM.has(structure.preset) && !settled(sheet.team, final) && !final) {
    return { kind: 'ask', field: 'team' };
  }
  return { kind: 'preset', preset: structure.preset };
}
