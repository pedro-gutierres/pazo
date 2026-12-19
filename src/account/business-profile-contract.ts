import * as v from 'valibot';
import type { AttendanceObjective } from '../rules/contract';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { BotConfig, BusinessTeamStructure, CatalogItem } from '../shared/types';

// Contrato do perfil do negócio (página Configurações). Roda no painel e no Worker:
// não importe nada que dependa do ambiente do Worker.

export const businessOfferings = [
  'in_person_services',
  'online_services',
  'physical_products',
  'digital_products',
] as const;
export type BusinessOffering = (typeof businessOfferings)[number];

export const businessTextLimits = {
  business_name: 120,
  solo_profile_name: 120,
  business_description: 300,
  address: 500,
  parking: 600,
  online_service_details: 600,
  delivery_details: 800,
  service_location_details: 600,
  delay_tolerance: 200,
  hours: 600,
} as const;

const clearableText = v.nullish(v.string());

/** Respostas às perguntas do nicho: texto ou sim/não, no máximo 40 e cada texto com até 600. */
const nicheAnswersSchema = v.pipe(
  v.record(v.string(), v.union([v.pipe(v.string(), v.maxLength(600)), v.boolean()])),
  v.check((answers) => Object.keys(answers).length <= 40),
);

/** Por onde os clientes falam com o negócio: o que o dono escolheu conectar. */
const contactChannels = v.picklist(['whatsapp', 'instagram', 'both']);

/**
 * Campos que a página Configurações pode gravar no `business_profile` e o formato de cada um;
 * `null` apaga o campo. As regras de negócio (limites, opções válidas e horários) ficam em
 * `validateBusinessPatch`.
 */
const businessConfigFieldSchemas = {
  business_name: clearableText,
  business_description: clearableText,
  solo_identity_mode: clearableText,
  delivery_details: clearableText,
  service_location_details: clearableText,
  hours_mode: clearableText,
  online_service_details: clearableText,
  solo_profile_name: clearableText,
  presentation_person_id: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  responsible_person_id: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  solo_break_enabled: v.nullish(v.boolean()),
  solo_break_start: clearableText,
  solo_break_end: clearableText,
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
  delay_tolerance: clearableText,
  allow_professional_choice: v.nullish(v.boolean()),
  niche_answers: v.nullish(nicheAnswersSchema),
  contact_channels: v.nullish(contactChannels),
};

/** Campos do `business_profile` que a página Configurações grava, já com o formato conferido. */
const businessConfigFieldsBody = v.strictObject(businessConfigFieldSchemas);
export type BusinessConfigPatch = v.InferOutput<typeof businessConfigFieldsBody>;

/** Corpo do PATCH de /api/business/config: campos do `business_profile` e nome no painel. */
export const businessConfigPatchBody = v.strictObject({
  ...businessConfigFieldSchemas,
  workspace_name: v.optional(v.string()),
  expectedRevision: v.optional(v.string()),
});

export type BusinessConfigUpdate = v.InferInput<typeof businessConfigPatchBody>;

type Profile = Pick<BotConfig, 'offerings'> | null;

export function teamStructureForPeople(activePeople: number): BusinessTeamStructure | undefined {
  if (!activePeople) return;
  return activePeople > 1 ? 'team' : 'solo';
}

export function catalogOfferings(items: readonly CatalogItem[]): BusinessOffering[] {
  const active = items.filter((item) => item.checked !== false);
  return businessOfferings.filter((kind) =>
    active.some((item) => {
      switch (kind) {
        case 'in_person_services':
          return (
            item.kind === 'service' && (item.modality === 'presencial' || item.modality === 'ambos')
          );
        case 'online_services':
          return (
            item.kind === 'service' && (item.modality === 'online' || item.modality === 'ambos')
          );
        case 'physical_products':
          return item.kind === 'physical';
        case 'digital_products':
          return item.kind === 'digital';
        default:
          return false;
      }
    }),
  );
}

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
    ...(offersServices(cfg) ? (['booking'] as const) : []),
    ...(offersProducts(cfg) ? (['sales'] as const) : []),
  ];
}

/** Tipo sugerido para um produto novo: digital quando o negócio só vende produtos digitais. */
export function defaultProductKind(cfg: Profile | undefined): 'physical' | 'digital' {
  return offers(cfg, 'digital_products') && !offers(cfg, 'physical_products')
    ? 'digital'
    : 'physical';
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
  if (patch.solo_identity_mode != null && !['personal', 'brand'].includes(patch.solo_identity_mode))
    throw new Error('Informe se você atende com seu próprio nome ou com uma marca.');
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
  service_location_details: 'Atendimento presencial',
  delay_tolerance: 'Tolerância para atrasos',
  hours: 'Horários',
};

/**
 * Separa do PATCH da página o que não vai para o `business_profile`: o nome no painel
 * (`workspace_name`).
 */
export function splitWorkspaceFields({
  workspace_name: name,
  expectedRevision,
  ...config
}: v.InferOutput<typeof businessConfigPatchBody>) {
  return { config, workspace: name !== undefined ? { name } : {}, expectedRevision };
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

/** Esquema Valibot de leitura do `tenants.business_profile` gravado no banco (apenas perfil do negócio). */
export const storedBotConfigSchema = v.object({
  business_name: v.optional(v.string()),
  business_description: v.optional(v.string()),
  solo_identity_mode: v.optional(v.picklist(['personal', 'brand'])),
  delivery_details: v.optional(v.string()),
  service_location_details: v.optional(v.string()),
  hours_mode: v.optional(v.picklist(['scheduled', 'always'])),
  online_service_details: v.optional(v.string()),
  solo_profile_name: v.optional(v.string()),
  presentation_person_id: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  responsible_person_id: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  solo_break_enabled: v.optional(v.boolean()),
  solo_break_start: v.optional(v.string()),
  solo_break_end: v.optional(v.string()),
  schedule_days: v.optional(v.array(storedScheduleDaySchema)),
  address: v.optional(v.string()),
  parking: v.optional(v.string()),
  hours: v.optional(v.string()),
  holiday_service: v.optional(v.boolean()),
  delay_tolerance: v.optional(v.string()),
  allow_professional_choice: v.optional(v.boolean()),
  niche_answers: v.optional(nicheAnswersSchema),
  contact_channels: v.optional(contactChannels),
});

export type BotConfigReadResult =
  | { ok: true; config: BotConfig }
  | { ok: false; reason: string; config: BotConfig };

export const businessConfigRoutes = {
  read: defineRoute({
    method: 'GET',
    path: '/api/business/config',
    response: responseOf<{ config: BotConfig; profileRevision: string }>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/business/config',
    body: businessConfigPatchBody,
    response: responseOf<{ success: true; config: BotConfig; profileRevision?: string }>(),
  }),
};

/**
 * Valida o JSON de `tenants.business_profile` na leitura.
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
