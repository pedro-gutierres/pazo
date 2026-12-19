import {
  type BusinessConfigUpdate,
  type BusinessOffering,
  type ScheduleDay,
  businessTextLimits,
} from '../../account/business-profile-contract';
import { workspaceSettingsMissing } from '../../account/business-rules-contract';
import type { PresetId } from '../../shared/business-presets';
import type { NicheAnswers } from '../../shared/niche-pack-contract';
import type { GrowthAddonId, VerticalId } from '../../shared/vertical-contract';
import type { BotConfig } from '../../shared/types';

// Estado da página Configurações enquanto a pessoa edita, e a conversão de/para o `business_profile`.
// Não toca no DOM: a tela (business-screen.tsx) desenha e o controlador (business-page.ts) salva.

export type BusinessDraft = {
  panelName: string;
  team: '' | 'solo' | 'team';
  offerings: BusinessOffering[];
  services: boolean;
  /** O negócio abre em um horário só; na Agenda, cada pessoa da equipe tem o seu. */
  shopHours: boolean;
  identity: 'personal' | 'brand';
  soloName: string;
  businessName: string;
  description: string;
  serviceLocationDetails: string;
  deliveryDetails: string;
  receivesInPerson: boolean;
  address: string;
  parking: string[];
  onlineDetails: string;
  hoursMode: '' | 'scheduled' | 'always';
  schedule: ScheduleDay[];
  breakEnabled: boolean;
  breakStart: string;
  breakEnd: string;
  holiday: boolean;
  delayTolerance: string;
  /** Respostas às perguntas do nicho (seções do pacote em Configurações). */
  nicheAnswers: NicheAnswers;
};

/** O que vem de fora do `business_profile`: nome no painel, modelo e nicho do negócio. */
export type BusinessMeta = {
  panelName: string;
  presetId?: PresetId | null;
  services?: boolean;
  vertical?: VerticalId;
  nicheTemplate?: string | null;
  addons?: GrowthAddonId[];
};

export const parkingOptions = [
  'Estacionamento próprio gratuito',
  'Estacionamento conveniado',
  'Serviço de Valet / Manobrista',
  'Fácil estacionamento no local',
  'Próximo a metrô / transporte público',
  'Acessibilidade para mobilidade reduzida',
];
export const delayOptions = [
  'Tolerância de 10 minutos',
  'Tolerância de 15 minutos',
  'Tolerância de 20 minutos',
  'Tolerância de 30 minutos',
  'Sem tolerância para atrasos (sujeito a reagendamento)',
];

/** Segunda a domingo, na ordem em que a grade aparece. */
export const scheduleOrder = [1, 2, 3, 4, 5, 6, 0];

export function defaultSchedule(): ScheduleDay[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: day > 0 && day < 6,
    startHour: '08',
    startMinute: '00',
    endHour: '18',
    endMinute: '00',
  }));
}

/** Quem recebe pedido, vende ou faz orçamento abre em um horário só. */
const SHOP_VERTICALS: readonly VerticalId[] = ['orders', 'store', 'quotes'];

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function draftFromConfig(
  cfg: BotConfig | null | undefined,
  meta: BusinessMeta,
): BusinessDraft {
  const config = cfg ?? { business_name: '' };
  const stored = Array.isArray(config.schedule_days) && config.schedule_days.length === 7;
  const solo = config.team_structure === 'solo';
  const services = meta.services !== false;
  const offerings = [...(config.offerings ?? [])];
  const hasAddressOrParking = Boolean(text(config.address).trim() || text(config.parking).trim());
  const digitalOrOnlineOnly =
    offerings.length > 0 &&
    !offerings.includes('in_person_services') &&
    !offerings.includes('physical_products');
  return {
    panelName: meta.panelName,
    team: config.team_structure ?? '',
    offerings,
    services,
    shopHours: Boolean(meta.vertical && SHOP_VERTICALS.includes(meta.vertical)),
    identity: config.solo_identity_mode === 'brand' ? 'brand' : 'personal',
    soloName: text(config.solo_profile_name),
    businessName: solo && config.solo_identity_mode !== 'brand' ? '' : text(config.business_name),
    description: text(config.business_description),
    serviceLocationDetails: text(config.service_location_details),
    deliveryDetails: text(config.delivery_details),
    receivesInPerson: !digitalOrOnlineOnly || hasAddressOrParking,
    address: text(config.address),
    parking: text(config.parking)
      .split(' | ')
      .filter((item) => item.trim()),
    onlineDetails: text(config.online_service_details),
    hoursMode: config.hours_mode ?? '',
    schedule: stored ? config.schedule_days!.map((day) => ({ ...day })) : defaultSchedule(),
    breakEnabled: config.solo_break_enabled === true,
    breakStart: text(config.solo_break_start) || '12:00',
    breakEnd: text(config.solo_break_end) || '13:00',
    holiday: config.holiday_service === true,
    delayTolerance: text(config.delay_tolerance),
    nicheAnswers: { ...(config.niche_answers ?? {}) },
  };
}

/** O horário se escolhe em Configurações (e não em Equipe, pessoa por pessoa). */
export const hasOwnHours = (draft: BusinessDraft) => draft.team === 'solo' || draft.shopHours;

export type DraftProblem = { field: string; label: string };

/** O que falta responder para salvar. Os detalhes (endereço, entrega, saúde) só geram aviso. */
export function draftMissing(draft: BusinessDraft): DraftProblem[] {
  const missing: DraftProblem[] = [];
  const solo = draft.team === 'solo';
  const name = (value: string) => value.trim().length >= 2;
  if (solo) {
    if (!name(draft.soloName)) missing.push({ field: 'cfgSoloName', label: 'seu nome' });
    if (draft.identity === 'brand' && !name(draft.businessName))
      missing.push({ field: 'cfgBusinessName', label: 'o nome da marca' });
  } else if (!name(draft.businessName))
    missing.push({ field: 'cfgBusinessName', label: 'o nome do negócio' });
  if (solo && !draft.hoursMode)
    missing.push({ field: 'wsStepHours', label: 'como funcionam seus horários' });
  if (hasOwnHours(draft) && draft.hoursMode === 'scheduled') {
    const enabled = draft.schedule.filter((day) => day.enabled);
    if (!enabled.length)
      missing.push({ field: 'trainingSchedule', label: 'pelo menos um dia de atendimento' });
    else if (
      enabled.some(
        (day) => `${day.startHour}:${day.startMinute}` >= `${day.endHour}:${day.endMinute}`,
      )
    )
      missing.push({ field: 'trainingSchedule', label: 'horários com o fim depois do início' });
    if (solo && draft.breakEnabled && draft.breakStart >= draft.breakEnd)
      missing.push({ field: 'cfgSoloBreakStart', label: 'um intervalo de almoço válido' });
  }
  return missing;
}

/**
 * O que não impede salvar, mas ainda falta para a IA (endereço, área de entrega, registro):
 * a mesma regra do alerta de Configurações no menu, aplicada ao que está na tela.
 */
export function draftRecommended(draft: BusinessDraft): string[] {
  const config: BotConfig = {
    ...(businessPayload(draft) as unknown as BotConfig),
    team_structure: draft.team || undefined,
  };
  return workspaceSettingsMissing(config).map(
    (label) => label.charAt(0).toLocaleLowerCase('pt-BR') + label.slice(1),
  );
}

/** Junta a lista em português: "a, b e c". */
export function joinPt(items: string[]) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : (items[0] ?? '');
}

const trimmed = (value: string, limit: number) => value.trim().slice(0, limit) || null;

/**
 * Corpo do PATCH de /api/business/config. Envia só os blocos visíveis: um bloco escondido
 * (ex.: endereço de quem deixou de atender no local) fica guardado para quando voltar.
 */
export function businessPayload(draft: BusinessDraft): BusinessConfigUpdate {
  const solo = draft.team === 'solo';
  const services = draft.services;
  const scheduled = hasOwnHours(draft) && draft.hoursMode === 'scheduled';
  const limits = businessTextLimits;
  const payload: BusinessConfigUpdate = {
    business_name: (solo && draft.identity === 'personal'
      ? draft.soloName
      : draft.businessName
    ).trim(),
    business_description: draft.description.trim().slice(0, limits.business_description),
  };
  if (draft.panelName.trim()) payload.workspace_name = draft.panelName.trim();
  if (solo) {
    payload.solo_identity_mode = draft.identity;
    payload.solo_profile_name = draft.soloName.trim();
    payload.solo_break_enabled = scheduled && draft.breakEnabled;
    payload.solo_break_start = scheduled && draft.breakEnabled ? draft.breakStart : null;
    payload.solo_break_end = scheduled && draft.breakEnabled ? draft.breakEnd : null;
  }
  if (hasOwnHours(draft) && draft.hoursMode) payload.hours_mode = draft.hoursMode;
  if (!solo || scheduled) payload.holiday_service = draft.holiday;
  if (scheduled) payload.schedule_days = draft.schedule;
  if (services) payload.delay_tolerance = draft.delayTolerance || null;
  if (services || draft.onlineDetails)
    payload.online_service_details = trimmed(draft.onlineDetails, limits.online_service_details);
  if (services || draft.serviceLocationDetails)
    payload.service_location_details = trimmed(
      draft.serviceLocationDetails,
      limits.service_location_details,
    );
  if (!services || draft.offerings.includes('physical_products') || draft.deliveryDetails)
    payload.delivery_details = trimmed(draft.deliveryDetails, limits.delivery_details);
  payload.address = trimmed(draft.address, limits.address);
  payload.parking = draft.parking.length ? draft.parking.join(' | ') : null;
  if (Object.keys(draft.nicheAnswers).length) payload.niche_answers = draft.nicheAnswers;
  return payload;
}
