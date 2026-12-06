import {
  type BusinessOffering,
  type InPersonLocation,
  type ProductDelivery,
  type ScheduleDay,
  businessHasAddress,
  businessTextLimits,
  offers,
  offersServices,
  offersShipping,
} from '../../account/business-profile-contract';
import { workspaceSettingsMissing } from '../../account/business-rules-contract';
import type { BotConfig } from '../../shared/types';

// Estado da página Configurações enquanto a pessoa edita, e a conversão de/para o `business_profile`.
// Não toca no DOM: a tela (business-screen.tsx) desenha e o controlador (business-page.ts) salva.

export type CouncilType = '' | (typeof councilTypes)[number];

export type BusinessDraft = {
  panelName: string;
  team: '' | 'solo' | 'team';
  offerings: BusinessOffering[];
  health: '' | 'yes' | 'no';
  identity: 'personal' | 'brand';
  soloName: string;
  businessName: string;
  description: string;
  inPersonLocation: '' | InPersonLocation;
  delivery: ProductDelivery[];
  deliveryDetails: string;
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
  doctorName: string;
  councilType: CouncilType;
  councilState: string;
  councilNumber: string;
  insuranceMode: string;
  insuranceNames: string;
  clinicalRules: string;
};

/** O que vem de fora do `business_profile`: nome no painel, módulo de saúde e profissionais ativos. */
export type BusinessMeta = {
  panelName: string;
  health: boolean;
  activeProfessionalsCount: number;
};

export const councilTypes = ['CRO', 'CRM', 'CRBM', 'COREN', 'COFFITO'] as const;
export const brazilStates =
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
export const parkingOptions = [
  'Estacionamento próprio gratuito',
  'Estacionamento conveniado',
  'Serviço de Valet / Manobrista',
  'Fácil estacionamento no local',
  'Próximo a metrô / transporte público',
  'Acessibilidade para mobilidade reduzida',
];
export const insuranceOptions = [
  'Atendimento exclusivamente particular',
  'Particular com emissão de recibo/nota para reembolso',
  'Atendemos planos e convênios',
] as const;
export const delayOptions = [
  'Tolerância de 10 minutos',
  'Tolerância de 15 minutos',
  'Tolerância de 20 minutos',
  'Tolerância de 30 minutos',
  'Sem tolerância para atrasos (sujeito a reagendamento)',
];

/** Segunda a domingo, na ordem em que a grade aparece. */
export const scheduleOrder = [1, 2, 3, 4, 5, 6, 0];

function defaultSchedule(): ScheduleDay[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: day > 0 && day < 6,
    startHour: '08',
    startMinute: '00',
    endHour: '18',
    endMinute: '00',
  }));
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const COUNCIL = /^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/;

export function draftFromConfig(
  cfg: BotConfig | null | undefined,
  meta: BusinessMeta,
): BusinessDraft {
  const config = cfg ?? { business_name: '' };
  const stored = Array.isArray(config.schedule_days) && config.schedule_days.length === 7;
  const council = text(config.doctor_cro).match(COUNCIL);
  const insurance = text(config.insurance);
  const insuranceMode = insuranceOptions.find((option) => insurance.startsWith(option)) ?? '';
  const solo = config.team_structure === 'solo';
  const services = offersServices(config);
  return {
    panelName: meta.panelName,
    team: config.team_structure ?? '',
    offerings: [...(config.offerings ?? [])],
    health: services ? (meta.health ? 'yes' : 'no') : '',
    identity: config.solo_identity_mode === 'brand' ? 'brand' : 'personal',
    soloName: text(config.solo_profile_name),
    businessName: solo && config.solo_identity_mode !== 'brand' ? '' : text(config.business_name),
    description: text(config.business_description),
    inPersonLocation: config.in_person_location ?? '',
    delivery: [...(config.product_delivery ?? [])],
    deliveryDetails: text(config.delivery_details),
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
    doctorName: text(config.doctor_name),
    councilType: (council?.[1] as CouncilType | undefined) ?? '',
    councilState: council?.[2] ?? 'SP',
    councilNumber: council?.[3] ?? '',
    insuranceMode,
    insuranceNames:
      insuranceMode === insuranceOptions[2] && insurance.startsWith(insuranceOptions[2] + ': ')
        ? insurance.slice(insuranceOptions[2].length + 2)
        : '',
    clinicalRules: text(config.clinical_rules),
  };
}

/** Perfil no formato do `business_profile`, para reaproveitar as regras do contrato. */
export function draftProfile(draft: BusinessDraft) {
  return {
    offerings: draft.offerings,
    in_person_location: draft.inPersonLocation || undefined,
    product_delivery: draft.delivery,
  };
}

export const draftOffersServices = (draft: BusinessDraft) => offersServices(draftProfile(draft));
export const draftIsHealth = (draft: BusinessDraft) =>
  draftOffersServices(draft) && draft.health === 'yes';

/** Mensagem que impede mudar para "Trabalho sozinho" com mais de um profissional ativo. */
export function soloBlocker(draft: BusinessDraft, meta: BusinessMeta) {
  return draft.team === 'solo' && meta.activeProfessionalsCount > 1
    ? 'Este negócio tem mais de 1 profissional ativo na Agenda. Desative os profissionais extras em Agenda → Profissionais antes de mudar para "Trabalho sozinho".'
    : '';
}

export type DraftProblem = { field: string; label: string };

/** O que falta responder para salvar. Os detalhes (endereço, entrega, saúde) só geram aviso. */
export function draftMissing(draft: BusinessDraft): DraftProblem[] {
  const missing: DraftProblem[] = [];
  const solo = draft.team === 'solo';
  const profile = draftProfile(draft);
  const name = (value: string) => value.trim().length >= 2;
  if (!draft.team)
    return [{ field: 'wsStepTeam', label: 'se você trabalha sozinho ou com equipe' }];
  if (!draft.offerings.length)
    missing.push({ field: 'wsStepOfferings', label: 'o que o negócio oferece' });
  if (draftOffersServices(draft) && !draft.health)
    missing.push({ field: 'wsStepHealth', label: 'se é da área da saúde' });
  if (solo) {
    if (!name(draft.soloName)) missing.push({ field: 'cfgSoloName', label: 'seu nome' });
    if (draft.identity === 'brand' && !name(draft.businessName))
      missing.push({ field: 'cfgBusinessName', label: 'o nome da marca' });
  } else if (!name(draft.businessName))
    missing.push({ field: 'cfgBusinessName', label: 'o nome do negócio' });
  if (!draft.description.trim())
    missing.push({ field: 'cfgBusinessDescription', label: 'o que o negócio faz' });
  if (offers(profile, 'in_person_services') && !draft.inPersonLocation)
    missing.push({ field: 'wsStepInPerson', label: 'onde acontece o atendimento presencial' });
  if (offers(profile, 'physical_products') && !draft.delivery.length)
    missing.push({ field: 'wsStepDelivery', label: 'como o cliente recebe os produtos' });
  if (solo) {
    if (!draft.hoursMode)
      missing.push({ field: 'wsStepHours', label: 'como funcionam seus horários' });
    else if (draft.hoursMode === 'scheduled') {
      const enabled = draft.schedule.filter((day) => day.enabled);
      if (!enabled.length)
        missing.push({ field: 'trainingSchedule', label: 'pelo menos um dia de atendimento' });
      else if (
        enabled.some(
          (day) => `${day.startHour}:${day.startMinute}` >= `${day.endHour}:${day.endMinute}`,
        )
      )
        missing.push({ field: 'trainingSchedule', label: 'horários com o fim depois do início' });
      if (draft.breakEnabled && draft.breakStart >= draft.breakEnd)
        missing.push({ field: 'cfgSoloBreakStart', label: 'um intervalo de almoço válido' });
    }
  }
  return missing;
}

/**
 * O que não impede salvar, mas ainda falta para a IA (endereço, área de entrega, registro):
 * a mesma regra do alerta de Configurações no menu, aplicada ao que está na tela.
 */
export function draftRecommended(draft: BusinessDraft): string[] {
  const config = businessPayload(draft) as unknown as BotConfig;
  return workspaceSettingsMissing(config, { health: draftIsHealth(draft) }).map(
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
export function businessPayload(draft: BusinessDraft): Record<string, unknown> {
  const solo = draft.team === 'solo';
  const profile = draftProfile(draft);
  const services = draftOffersServices(draft);
  const health = draftIsHealth(draft);
  const scheduled = solo && draft.hoursMode === 'scheduled';
  const limits = businessTextLimits;
  const payload: Record<string, unknown> = {
    health,
    business_name: (solo && draft.identity === 'personal'
      ? draft.soloName
      : draft.businessName
    ).trim(),
    business_description: draft.description.trim().slice(0, limits.business_description),
    team_structure: draft.team,
    offerings: draft.offerings,
  };
  if (draft.panelName.trim()) payload.workspace_name = draft.panelName.trim();
  if (solo) {
    payload.solo_identity_mode = draft.identity;
    payload.solo_profile_name = draft.soloName.trim();
    payload.hours_mode = draft.hoursMode;
    payload.solo_break_enabled = scheduled && draft.breakEnabled;
    payload.solo_break_start = scheduled && draft.breakEnabled ? draft.breakStart : null;
    payload.solo_break_end = scheduled && draft.breakEnabled ? draft.breakEnd : null;
  }
  if (!solo || scheduled) payload.holiday_service = draft.holiday;
  if (scheduled) payload.schedule_days = draft.schedule;
  if (services) payload.delay_tolerance = draft.delayTolerance || null;
  if (offers(profile, 'in_person_services')) payload.in_person_location = draft.inPersonLocation;
  if (offers(profile, 'online_services'))
    payload.online_service_details = trimmed(draft.onlineDetails, limits.online_service_details);
  if (offers(profile, 'physical_products')) {
    payload.product_delivery = draft.delivery;
    if (offersShipping(profile))
      payload.delivery_details = trimmed(draft.deliveryDetails, limits.delivery_details);
  }
  if (businessHasAddress(profile)) {
    payload.address = trimmed(draft.address, limits.address);
    payload.parking = draft.parking.length ? draft.parking.join(' | ') : null;
  }
  if (health) {
    payload.doctor_name = solo
      ? draft.soloName.trim()
      : trimmed(draft.doctorName, limits.doctor_name);
    payload.doctor_cro =
      draft.councilType && draft.councilNumber.trim()
        ? `${draft.councilType}-${draft.councilState} ${draft.councilNumber.trim()}`.slice(
            0,
            limits.doctor_cro,
          )
        : null;
    payload.insurance = draft.insuranceMode
      ? draft.insuranceMode +
        (draft.insuranceMode === insuranceOptions[2] && draft.insuranceNames.trim()
          ? ': ' + draft.insuranceNames.trim()
          : '')
      : null;
    payload.clinical_rules = trimmed(draft.clinicalRules, limits.clinical_rules);
  }
  return payload;
}
