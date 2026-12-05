import * as v from 'valibot';
import type { AttendanceObjective } from '../rules/contract';
import type { BotConfig } from '../shared/types';

// Contrato do perfil do negócio (página Configurações). Roda no painel e no Worker:
// não importe nada que dependa do ambiente do Worker.

export const businessOfferings = [
  'in_person_services',
  'online_services',
  'physical_products',
  'digital_products',
] as const;
export type BusinessOffering = (typeof businessOfferings)[number];

export const businessOfferingLabels: Record<BusinessOffering, { title: string; hint: string }> = {
  in_person_services: { title: 'Serviços presenciais', hint: 'Consultas, aulas, procedimentos…' },
  online_services: { title: 'Serviços online', hint: 'Sessões e reuniões por vídeo ou chat' },
  physical_products: { title: 'Produtos físicos', hint: 'Itens enviados ou retirados' },
  digital_products: { title: 'Produtos digitais', hint: 'Cursos, e-books, acessos' },
};

/** Onde acontece o atendimento presencial. */
export const inPersonLocations = ['own_place', 'client_place', 'both'] as const;
export type InPersonLocation = (typeof inPersonLocations)[number];

/** Como o cliente recebe os produtos físicos. */
export const productDeliveryModes = ['shipping', 'pickup'] as const;
export type ProductDelivery = (typeof productDeliveryModes)[number];

export const businessTextLimits = {
  business_name: 120,
  solo_profile_name: 120,
  business_description: 300,
  address: 500,
  parking: 600,
  online_service_details: 600,
  delivery_details: 600,
  delay_tolerance: 200,
  doctor_name: 120,
  doctor_cro: 60,
  insurance: 600,
  clinical_rules: 1000,
  hours: 600,
} as const;

const clearableText = v.nullish(v.string());

/**
 * Campos que a página Configurações pode gravar no `bot_config` e o formato de cada um;
 * `null` apaga o campo. As regras de negócio (limites, opções válidas e horários) ficam em
 * `validateBusinessPatch`.
 */
const businessConfigFieldSchemas = {
  business_name: clearableText,
  business_description: clearableText,
  team_structure: clearableText,
  solo_identity_mode: clearableText,
  offerings: v.nullish(v.array(v.string())),
  in_person_location: clearableText,
  product_delivery: v.nullish(v.array(v.string())),
  delivery_details: clearableText,
  hours_mode: clearableText,
  online_service_details: clearableText,
  solo_profile_name: clearableText,
  solo_break_enabled: v.nullish(v.boolean()),
  solo_break_start: clearableText,
  solo_break_end: clearableText,
  doctor_name: clearableText,
  doctor_cro: clearableText,
  schedule_days: v.nullish(
    v.array(
      v.object({
        day: v.number(),
        enabled: v.boolean(),
        startHour: v.string(),
        startMinute: v.string(),
        endHour: v.string(),
        endMinute: v.string(),
      }),
    ),
  ),
  hours: clearableText,
  holiday_service: v.nullish(v.boolean()),
  address: clearableText,
  parking: clearableText,
  insurance: clearableText,
  delay_tolerance: clearableText,
  clinical_rules: clearableText,
};

/** Campos do `bot_config` que a página Configurações grava, já com o formato conferido. */
const businessConfigFieldsBody = v.strictObject(businessConfigFieldSchemas);
export type BusinessConfigPatch = v.InferOutput<typeof businessConfigFieldsBody>;

/** Corpo do PATCH de /api/business/config: campos do `bot_config`, nome no painel e saúde. */
export const businessConfigPatchBody = v.strictObject({
  ...businessConfigFieldSchemas,
  workspace_name: v.optional(v.string()),
  health: v.optional(v.boolean()),
});

type Profile = Pick<BotConfig, 'offerings' | 'in_person_location' | 'product_delivery'> | null;

export function offers(cfg: Profile | undefined, offering: BusinessOffering) {
  return Array.isArray(cfg?.offerings) && cfg.offerings.includes(offering);
}

export function offersServices(cfg: Profile | undefined) {
  return offers(cfg, 'in_person_services') || offers(cfg, 'online_services');
}

export function offersProducts(cfg: Profile | undefined) {
  return offers(cfg, 'physical_products') || offers(cfg, 'digital_products');
}

/** Objetivos de regra que combinam com o que o negócio oferece (destacados ao criar uma regra). */
export function recommendedObjectives(cfg: Profile | undefined): AttendanceObjective[] {
  return [
    ...(offersServices(cfg) ? (['schedule_service'] as const) : []),
    ...(offersProducts(cfg) ? (['sell_link'] as const) : []),
  ];
}

/** Seção do Catálogo que abre pelo menu: Serviços quando o negócio só oferece serviços. */
export function defaultCatalogSection(cfg: Profile | undefined): 'product' | 'service' {
  return offersServices(cfg) && !offersProducts(cfg) ? 'service' : 'product';
}

/** Tipo sugerido para um produto novo: digital quando o negócio só vende produtos digitais. */
export function defaultProductKind(cfg: Profile | undefined): 'physical' | 'digital' {
  return offers(cfg, 'digital_products') && !offers(cfg, 'physical_products')
    ? 'digital'
    : 'physical';
}

/** Presencial no próprio endereço: quando o atendimento é só na casa do cliente, não há endereço. */
/** Recebe clientes no próprio endereço (só depois de responder onde atende). */
export function servesAtOwnPlace(cfg: Profile | undefined) {
  const location = cfg?.in_person_location;
  return offers(cfg, 'in_person_services') && (location === 'own_place' || location === 'both');
}

export function offersPickup(cfg: Profile | undefined) {
  return offers(cfg, 'physical_products') && Boolean(cfg?.product_delivery?.includes('pickup'));
}

export function offersShipping(cfg: Profile | undefined) {
  return offers(cfg, 'physical_products') && Boolean(cfg?.product_delivery?.includes('shipping'));
}

/** O negócio recebe clientes num endereço: atendimento presencial no local ou retirada. */
export function businessHasAddress(cfg: Profile | undefined) {
  return servesAtOwnPlace(cfg) || offersPickup(cfg);
}

/** Modalidade sugerida para um serviço novo no Catálogo. */
export function defaultServiceModality(cfg: Profile | undefined) {
  const inPerson = offers(cfg, 'in_person_services');
  const online = offers(cfg, 'online_services');
  if (inPerson && online) return 'ambos' as const;
  if (inPerson) return 'presencial' as const;
  if (online) return 'online' as const;
  return undefined;
}

const TIME_HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function validChoices(value: string[], allowed: readonly string[]) {
  return (
    value.length > 0 &&
    value.every((item) => allowed.includes(item)) &&
    new Set(value).size === value.length
  );
}

/**
 * Valida um PATCH da página Configurações. `null` apaga o campo. O formato é conferido pelo
 * mesmo esquema da rota, para quem chamar o domínio sem passar por ela.
 */
export function validateBusinessPatch(input: Record<string, unknown>) {
  if (!v.is(businessConfigFieldsBody, input)) throw new Error('Campos de configuração inválidos.');
  const patch: BusinessConfigPatch = input;

  for (const [key, limit] of Object.entries(businessTextLimits)) {
    const value = patch[key as keyof typeof businessTextLimits];
    if (value != null && value.length > limit)
      throw new Error(`Revise o campo "${fieldNames[key] ?? key}": use até ${limit} caracteres.`);
  }
  if (patch.business_description != null && !patch.business_description.trim())
    throw new Error('Conte em uma frase o que o negócio faz.');
  if (patch.team_structure != null && !['solo', 'team'].includes(patch.team_structure))
    throw new Error('Informe se você trabalha sozinho ou possui equipe.');
  if (patch.solo_identity_mode != null && !['personal', 'brand'].includes(patch.solo_identity_mode))
    throw new Error('Informe se você atende com seu próprio nome ou com uma marca.');
  if (patch.offerings != null && !validChoices(patch.offerings, businessOfferings))
    throw new Error('Marque o que o seu negócio oferece.');
  if (
    patch.in_person_location != null &&
    !(inPersonLocations as readonly string[]).includes(patch.in_person_location)
  )
    throw new Error('Informe onde acontece o atendimento presencial.');
  if (patch.product_delivery != null && !validChoices(patch.product_delivery, productDeliveryModes))
    throw new Error('Informe como o cliente recebe os produtos.');
  if (patch.hours_mode != null && !['scheduled', 'always'].includes(patch.hours_mode))
    throw new Error('Informe um modo de horários válido.');
  if (patch.solo_profile_name != null && patch.solo_profile_name.trim().length < 2)
    throw new Error('Informe o seu nome com 2 a 120 caracteres.');
  for (const [time, label] of [
    [patch.solo_break_start, 'início'],
    [patch.solo_break_end, 'término'],
  ])
    if (time != null && !TIME_HHMM.test(time))
      throw new Error(`Informe um horário válido de ${label} do almoço.`);
  if (
    patch.solo_break_enabled === true &&
    (patch.solo_break_start == null ||
      patch.solo_break_end == null ||
      patch.solo_break_start >= patch.solo_break_end)
  )
    throw new Error('Informe o início e o término da pausa para almoço corretamente.');
}

const fieldNames: Record<string, string> = {
  business_name: 'Nome do negócio',
  solo_profile_name: 'Seu nome',
  business_description: 'O que o negócio faz',
  address: 'Endereço',
  parking: 'Como chegar',
  online_service_details: 'Atendimento online',
  delivery_details: 'Entrega',
  delay_tolerance: 'Tolerância para atrasos',
  doctor_name: 'Responsável técnico',
  doctor_cro: 'Registro profissional',
  insurance: 'Planos e convênios',
  clinical_rules: 'Regras clínicas',
  hours: 'Horários',
};

/** Saúde só vale para quem oferece serviços. */
export function healthAfterSave(
  cfg: Profile | undefined,
  requested: boolean | undefined,
  current: boolean,
) {
  return offersServices(cfg) && (requested ?? current);
}

/**
 * Separa do PATCH da página os campos que não vão para o `bot_config`: o nome no painel
 * (`workspace_name`) e a resposta sobre saúde (`health`).
 */
export function splitWorkspaceFields({
  workspace_name: name,
  health,
  ...config
}: v.InferOutput<typeof businessConfigPatchBody>) {
  return {
    config,
    workspace: {
      ...(name !== undefined ? { name } : {}),
      ...(health !== undefined ? { health } : {}),
    },
  };
}

export type ScheduleDay = NonNullable<BotConfig['schedule_days']>[number];

export const weekdayNames = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

export const scheduleMinutes = ['00', '10', '20', '30', '40', '50'] as const;

const validDay = (d: ScheduleDay) =>
  Number.isInteger(d.day) &&
  d.day >= 0 &&
  d.day <= 6 &&
  [d.startHour, d.endHour].every((h) => /^([01]\d|2[0-3])$/.test(h)) &&
  [d.startMinute, d.endMinute].every((m) => (scheduleMinutes as readonly string[]).includes(m)) &&
  (!d.enabled || `${d.startHour}:${d.startMinute}` < `${d.endHour}:${d.endMinute}`);

/** Texto dos horários usado no prompt: "Segunda-feira: 08:00 às 18:00 | …". */
export function scheduleHoursText(days: ScheduleDay[]) {
  return [...days]
    .sort((a, b) => a.day - b.day)
    .filter((d) => d.enabled)
    .map(
      (d) =>
        `${weekdayNames[d.day]}: ${d.startHour}:${d.startMinute} às ${d.endHour}:${d.endMinute}`,
    )
    .join(' | ');
}

/** Ajusta horários do PATCH: 24 horas apaga a grade; a grade gera o texto de `hours`. */
export function normalizeBusinessSchedule(patch: BusinessConfigPatch) {
  if (patch.hours_mode === 'always') {
    // A grade salva fica guardada para quando o negócio voltar a ter horários definidos.
    patch.hours = 'Todos os dias, 24 horas';
    delete patch.schedule_days;
    return;
  }
  if (patch.schedule_days == null) return;
  const days = patch.schedule_days;
  if (days.length !== 7 || new Set(days.map((d) => d.day)).size !== 7 || !days.every(validDay))
    throw new Error('Dias ou horários inválidos.');
  patch.hours = scheduleHoursText(days);
}

const storedScheduleDaySchema = v.object({
  day: v.number(),
  enabled: v.boolean(),
  startHour: v.string(),
  startMinute: v.string(),
  endHour: v.string(),
  endMinute: v.string(),
});

const storedCatalogItemSchema = v.object({
  id: v.optional(v.string()),
  name: v.string(),
  checked: v.optional(v.boolean(), true),
  duration: v.optional(v.string()),
  price: v.optional(v.string()),
  currency: v.optional(v.picklist(['BRL', 'USD', 'EUR'])),
  note: v.optional(v.string()),
  category: v.optional(v.string()),
  kind: v.optional(v.picklist(['physical', 'digital', 'service'])),
  pricing: v.optional(v.picklist(['paid', 'free'])),
  modality: v.optional(v.picklist(['presencial', 'online', 'ambos'])),
  checkout_url: v.optional(v.string()),
  no_checkout_url: v.optional(v.boolean()),
  advance_payment: v.optional(v.boolean()),
  payment_methods: v.optional(v.array(v.string())),
  payment_instructions: v.optional(v.string()),
  fulfillment: v.optional(v.string()),
});

const storedChannelConfigSchema = v.object({
  rule_id: v.optional(v.string()),
  allow_catalog_actions: v.optional(v.boolean()),
  typing_indicator: v.optional(v.boolean()),
  typing_indicator_phone_id: v.optional(v.string()),
});

/** Esquema Valibot de leitura do `tenants.bot_config` gravado no banco. */
export const storedBotConfigSchema = v.looseObject({
  business_name: v.optional(v.string()),
  business_description: v.optional(v.string()),
  team_structure: v.optional(v.picklist(['solo', 'team'])),
  solo_identity_mode: v.optional(v.picklist(['personal', 'brand'])),
  offerings: v.optional(v.array(v.picklist(businessOfferings))),
  in_person_location: v.optional(v.picklist(inPersonLocations)),
  product_delivery: v.optional(v.array(v.picklist(productDeliveryModes))),
  delivery_details: v.optional(v.string()),
  hours_mode: v.optional(v.picklist(['scheduled', 'always'])),
  online_service_details: v.optional(v.string()),
  solo_profile_name: v.optional(v.string()),
  solo_break_enabled: v.optional(v.boolean()),
  solo_break_start: v.optional(v.string()),
  solo_break_end: v.optional(v.string()),
  doctor_name: v.optional(v.string()),
  doctor_cro: v.optional(v.string()),
  schedule_days: v.optional(v.array(storedScheduleDaySchema)),
  catalog_items: v.optional(v.array(storedCatalogItemSchema)),
  catalog_revision: v.optional(v.string()),
  insurance: v.optional(v.string()),
  address: v.optional(v.string()),
  parking: v.optional(v.string()),
  hours: v.optional(v.string()),
  holiday_service: v.optional(v.boolean()),
  delay_tolerance: v.optional(v.string()),
  clinical_rules: v.optional(v.string()),
  channels: v.optional(v.record(v.string(), v.optional(storedChannelConfigSchema))),
});

export type BotConfigReadResult =
  | { ok: true; config: BotConfig }
  | { ok: false; reason: string; config: BotConfig };

export type BusinessConfigResponse = {
  success?: true;
  config: BotConfig;
  solo_professional_id?: number;
};

export type ChannelConfigResponse = {
  success?: true;
  config: {
    rule_id?: string;
    allow_catalog_actions?: boolean;
    typing_indicator?: boolean;
    typing_indicator_phone_id?: string;
  };
};

/**
 * Valida o JSON de `tenants.bot_config` na leitura.
 * Quando o JSON está quebrado, não é um objeto ou traz campos com tipo errado,
 * devolve `ok: false` com o motivo e o padrão seguro `{ business_name: fallbackName }`
 * para o sistema nunca seguir com campos de tipo inválido.
 */
export function validateStoredBotConfig(
  raw: string | null | undefined,
  fallbackName = '',
): BotConfigReadResult {
  const safeDefault: BotConfig = { business_name: fallbackName };
  if (raw == null || !raw.trim()) return { ok: true, config: safeDefault };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'invalid_json', config: safeDefault };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'not_an_object', config: safeDefault };
  }
  const checked = v.safeParse(storedBotConfigSchema, parsed);
  if (!checked.success) {
    const firstPath =
      checked.issues[0]?.path?.map((segment) => String(segment.key)).join('.') || 'root';
    return { ok: false, reason: `invalid_field:${firstPath}`, config: safeDefault };
  }
  return {
    ok: true,
    config: {
      ...checked.output,
      business_name: checked.output.business_name ?? fallbackName,
    },
  };
}
