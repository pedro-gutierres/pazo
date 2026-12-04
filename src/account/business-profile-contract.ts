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

/** Campos que a página Configurações pode gravar no `bot_config`. */
export const businessConfigFields = [
  'business_name',
  'business_description',
  'team_structure',
  'solo_identity_mode',
  'offerings',
  'in_person_location',
  'product_delivery',
  'delivery_details',
  'hours_mode',
  'online_service_details',
  'solo_profile_name',
  'solo_break_enabled',
  'solo_break_start',
  'solo_break_end',
  'doctor_name',
  'doctor_cro',
  'schedule_days',
  'hours',
  'holiday_service',
  'address',
  'parking',
  'insurance',
  'delay_tolerance',
  'clinical_rules',
] as const;

const clearableText = v.nullish(v.string());

/**
 * Formato de cada campo do PATCH de Configurações; `null` apaga o campo. As regras de negócio
 * (limites, opções válidas e horários) ficam em `validateBusinessPatch`.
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
} satisfies Record<(typeof businessConfigFields)[number], v.GenericSchema>;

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

function enumList<T extends string>(value: unknown, allowed: readonly T[], message: string): T[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((item) => !allowed.includes(item)) ||
    new Set(value).size !== value.length
  )
    throw new Error(message);
  return value as T[];
}

/** Valida um PATCH da página Configurações. `null` apaga o campo. */
export function validateBusinessPatch(patch: Record<string, unknown>) {
  if (Object.keys(patch).some((key) => !(businessConfigFields as readonly string[]).includes(key)))
    throw new Error('Campos de configuração inválidos.');
  const set = (key: string) => patch[key] != null;

  for (const [key, limit] of Object.entries(businessTextLimits)) {
    const value = patch[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > limit)
      throw new Error(`Revise o campo "${fieldNames[key] ?? key}": use até ${limit} caracteres.`);
  }
  if (set('business_description') && !String(patch.business_description).trim())
    throw new Error('Conte em uma frase o que o negócio faz.');
  if (set('team_structure') && !['solo', 'team'].includes(String(patch.team_structure)))
    throw new Error('Informe se você trabalha sozinho ou possui equipe.');
  if (
    set('solo_identity_mode') &&
    !['personal', 'brand'].includes(String(patch.solo_identity_mode))
  )
    throw new Error('Informe se você atende com seu próprio nome ou com uma marca.');
  if (set('offerings'))
    enumList(patch.offerings, businessOfferings, 'Marque o que o seu negócio oferece.');
  if (
    set('in_person_location') &&
    !(inPersonLocations as readonly unknown[]).includes(patch.in_person_location)
  )
    throw new Error('Informe onde acontece o atendimento presencial.');
  if (set('product_delivery'))
    enumList(
      patch.product_delivery,
      productDeliveryModes,
      'Informe como o cliente recebe os produtos.',
    );
  if (set('hours_mode') && !['scheduled', 'always'].includes(String(patch.hours_mode)))
    throw new Error('Informe um modo de horários válido.');
  if (set('solo_profile_name') && String(patch.solo_profile_name).trim().length < 2)
    throw new Error('Informe o seu nome com 2 a 120 caracteres.');
  for (const key of ['solo_break_enabled', 'holiday_service'])
    if (set(key) && typeof patch[key] !== 'boolean')
      throw new Error('Opção inválida: ' + key + '.');
  for (const [key, label] of [
    ['solo_break_start', 'início'],
    ['solo_break_end', 'término'],
  ])
    if (set(key) && (typeof patch[key] !== 'string' || !TIME_HHMM.test(patch[key])))
      throw new Error(`Informe um horário válido de ${label} do almoço.`);
  if (
    patch.solo_break_enabled === true &&
    (typeof patch.solo_break_start !== 'string' ||
      typeof patch.solo_break_end !== 'string' ||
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
export function takeWorkspaceFields(patch: Record<string, unknown>) {
  const { workspace_name: name, health } = patch;
  delete patch.workspace_name;
  delete patch.health;
  if (name !== undefined && typeof name !== 'string')
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  if (health !== undefined && typeof health !== 'boolean')
    throw new Error('Informe se o negócio faz parte da área de saúde.');
  return { ...(name !== undefined ? { name } : {}), ...(health !== undefined ? { health } : {}) };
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

const validDay = (d: ScheduleDay | null | undefined) =>
  Boolean(d) &&
  Number.isInteger(d!.day) &&
  d!.day >= 0 &&
  d!.day <= 6 &&
  typeof d!.enabled === 'boolean' &&
  [d!.startHour, d!.endHour].every((h) => typeof h === 'string' && /^([01]\d|2[0-3])$/.test(h)) &&
  [d!.startMinute, d!.endMinute].every((m) =>
    (scheduleMinutes as readonly unknown[]).includes(m),
  ) &&
  (!d!.enabled || `${d!.startHour}:${d!.startMinute}` < `${d!.endHour}:${d!.endMinute}`);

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
export function normalizeBusinessSchedule(patch: Record<string, unknown>) {
  if (patch.hours_mode === 'always') {
    // A grade salva fica guardada para quando o negócio voltar a ter horários definidos.
    patch.hours = 'Todos os dias, 24 horas';
    delete patch.schedule_days;
    return;
  }
  if (patch.schedule_days == null) return;
  const days = patch.schedule_days as ScheduleDay[];
  if (
    !Array.isArray(days) ||
    days.length !== 7 ||
    new Set(days.map((d) => d?.day)).size !== 7 ||
    !days.every(validDay)
  )
    throw new Error('Dias ou horários inválidos.');
  patch.hours = scheduleHoursText(days);
}
