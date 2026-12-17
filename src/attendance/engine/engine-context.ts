import type { CalendarBusyPort } from '../../shared/calendar-busy-contract';
import type { OnlinePaymentLink, OnlinePaymentPort } from '../../shared/online-payment-contract';
import type { WorkspaceModules } from '../../account';
import { agendaLocalMinute } from '../../agenda';
import {
  bookableCatalogServices,
  catalogBookingService,
  catalogName,
  itemBelongsToRule,
  normalizeCatalogText,
  selectedCatalogItems,
  serviceIds,
  type StoredCatalogItem,
} from '../../catalog';
import type { MeetingOffer, SupportedChannel } from '../../channels';
import {
  qualificationSteps,
  resolveAttendance,
  ruleMeeting,
  type AttendanceDefinition,
  type RuleBehavior,
} from '../../rules';
import { buildClaudeMessages, type ChatTurn, type ImageAttachment } from '../../shared/claude';
import type { BotConfig, CatalogItem, Env, ProfessionalRecord } from '../../shared/types';
import type { NichePack } from '../../shared/niche-pack-contract';
import type { RegisteredAttendance } from '../../shared/vertical-contract';
import type { AttendanceSettings } from '../profiles/attendance-settings-contract';
import type { SimulationAction } from '../simulation/simulation-contract';
import { buildSystemPromptParts } from '../prompt';
import type { QualificationEvidence } from './qualification-repo';
import { approvedFallback } from '../reply/reply-guards';
import { buildAttendanceTools } from './tools';

const weekdays = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];

/** Agora no fuso da agenda, com o dia da semana, para a IA montar datas como `consultar_horarios` pede. */
function brasiliaNow(now = Date.now()) {
  const local = agendaLocalMinute(now);
  return `${weekdays[new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay()]}, ${local}`;
}

export const SCHEDULING_UNAVAILABLE =
  'A equipe pode ajudar com horários e disponibilidade por aqui.';
export const PAYMENT_CLAIM_REPLY =
  'Obrigado! Vou pedir para a equipe conferir o pagamento e já te aviso.';

export interface MeetingProposalOutcome {
  ok: boolean;
  message: string;
  scheduledAt?: string;
  formattedTime?: string;
  professionalName?: string;
  meetingOffer?: MeetingOffer;
}

export interface BookAppointmentInput {
  offer: StoredCatalogItem;
  inRule: boolean;
  isMeeting: boolean;
  scheduledAt: string;
  customerName: string;
  professionalId?: number;
  professionalName?: string;
  notes?: string;
}

export interface BookAppointmentOutcome {
  ok: boolean;
  aborted?: boolean;
  message: string;
  scheduledAt?: string;
  formattedTime?: string;
  professionalName?: string;
  outsideHours?: boolean;
  outsideHoursInstruction?: string;
  nextOffer?: MeetingProposalOutcome;
  /** Link do sinal: o horário fica guardado até o pagamento. */
  payment?: OnlinePaymentLink;
  depositCents?: number;
}

export interface AttendanceRuntime {
  qualification?: {
    answered: number[];
    save: (evidence: QualificationEvidence) => Promise<boolean>;
  };
  beforeModel?: () => Promise<boolean>;
  beforeAction?: () => Promise<boolean>;
  hasPreviousMeetingOffer?: () => Promise<boolean>;
  proposeMeeting: (input: {
    preferredAt?: string;
    agreed?: boolean;
  }) => Promise<MeetingProposalOutcome>;
  bookAppointment: (input: BookAppointmentInput) => Promise<BookAppointmentOutcome>;
  confirmAppointment: (input: {
    customerName?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  recordCrm?: (input: { tags?: string[]; optOut?: boolean }) => Promise<void>;
  /** Negócio que só agenda: anota que um cliente pediu produto (só produção). */
  recordProductRequest?: () => Promise<void>;
  /** Guarda a dúvida para o dono responder no Início; a conversa não pausa (só produção). */
  askOwner?: (question: string) => Promise<void>;
  /** Caso grave: avisa o dono por e-mail (só produção). */
  notifyGrave?: (reason: string) => Promise<void>;
  /** Resposta ao "como foi?": o cliente aceita (ou não) ser chamado no prazo (só produção). */
  recordReturn?: (accepted: boolean) => Promise<void>;
  /** Produção grava o aviso para o Funil; o simulador não grava nada. */
  recordPaymentClaim?: (input: {
    productId: string;
    productName: string;
    valueCents: number | null;
  }) => Promise<void>;
}

export interface AttendanceEngineInput {
  env: Env;
  tenantId: string;
  conversationId?: string;
  contactId?: string | null;
  mode: 'production' | 'simulation';
  channel: SupportedChannel;
  config: BotConfig;
  promptConfig?: BotConfig;
  catalog: readonly CatalogItem[];
  promptCatalog?: readonly CatalogItem[];
  rule: AttendanceDefinition | null;
  registered?: RegisteredAttendance;
  /** Cobrança online (link com Pix e cartão); só com o serviço de pagamento ligado. */
  onlinePayment?: OnlinePaymentPort;
  /** Ocupado de agendas de fora (Google); só com agenda ligada. O simulador não recebe. */
  calendarBusy?: CalendarBusyPort;
  settings?: AttendanceSettings;
  promptSettings?: AttendanceSettings;
  behaviorOverrides?: Partial<RuleBehavior>;
  promptRule?: AttendanceDefinition | null;
  modules: WorkspaceModules;
  allowCatalogActions: boolean;
  canBookCatalog: boolean;
  scheduleMode?: string | null;
  returningCustomer?: boolean;
  customerProfile?: {
    name: string | null;
    tags: unknown;
    lastBooking: unknown;
  };
  professionals?: ProfessionalRecord[];
  /** Pacote do nicho do negócio (fatos, jeito de atender e casos graves). */
  nichePack?: NichePack;
  /** "Como foi?" esperando resposta nesta conversa. */
  returnCheckin?: { serviceName: string; days: number };
  history: ChatTurn[];
  contactMessage?: string;
  attachments?: readonly ImageAttachment[];
  runtime: AttendanceRuntime;
}

export interface AttendanceEngineResult {
  reply: string;
  followUpLink?: string;
  /** Mensagens que saem sozinhas, exatas, depois da resposta (ex.: código Pix). */
  separateMessages?: string[];
  handoff?: string;
  supportHandoff?: true;
  catalogAction?: true;
  meetingOffer?: MeetingOffer;
  tags?: string[];
  simulationAction?: SimulationAction;
  forceText?: boolean;
}

export interface EngineState {
  canonicalReply?: string;
  canonicalLink?: string;
  checkoutLink?: string;
  finalText: string;
  lastToolFallback: string;
  offerBlocked: boolean;
  followUpLink?: string;
  handoff?: string;
  supportHandoff?: true;
  catalogAction?: true;
  meetingOffer?: MeetingOffer;
  tags?: string[];
  simulationAction?: SimulationAction;
  extraAllowedUrls: Set<string>;
  separateMessages: string[];
}

export function createEngineState(): EngineState {
  return {
    finalText: '',
    lastToolFallback: '',
    offerBlocked: false,
    extraAllowedUrls: new Set<string>(),
    separateMessages: [],
  };
}

export function cleanString(value: unknown, max = 160): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '';
}

function resolveServiceToBook(
  catalog: readonly CatalogItem[],
  rule: AttendanceDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
): { offer?: StoredCatalogItem; inRule: boolean; isMeeting: boolean } {
  const meeting = ruleMeeting(rule);
  const serviceId = cleanString(input.service_id, 80);
  const serviceName = cleanString(input.service_name, 160);
  const normalizedName = normalizeCatalogText(serviceName);
  const allBookable = bookableCatalogServices(catalog);
  const ruleServices = serviceIds(rule) ? (selectedCatalogItems(catalog, rule) ?? []) : [];

  const findIn = (list: StoredCatalogItem[]) =>
    (serviceId ? list.find((item) => item.id === serviceId) : undefined) ??
    (serviceName
      ? list.find((item) => catalogName(item.name) === catalogName(serviceName))
      : undefined) ??
    (normalizedName
      ? list.find((item) => normalizeCatalogText(item.name) === normalizedName)
      : undefined) ??
    (normalizedName
      ? list.find((item) =>
          (' ' + normalizeCatalogText(item.name) + ' ').includes(' ' + normalizedName + ' '),
        )
      : undefined);

  if (meeting) {
    const meetingService =
      ruleServices.find((item) => item.id === meeting.service_id) ??
      allBookable.find((item) => item.id === meeting.service_id);
    if (!serviceId && !serviceName) {
      return { offer: meetingService, inRule: true, isMeeting: true };
    }
    const matchedMeeting =
      meetingService &&
      ((serviceId && meetingService.id === serviceId) ||
        (serviceName &&
          (catalogName(meetingService.name) === catalogName(serviceName) ||
            normalizeCatalogText(meetingService.name) === normalizedName)));
    if (matchedMeeting) {
      return { offer: meetingService, inRule: true, isMeeting: true };
    }
    // Only allow booking a non-meeting catalog service if explicitly outside the rule and found
    const catalogMatch = findIn(allBookable);
    if (catalogMatch && catalogMatch.id !== meeting.service_id) {
      return { offer: catalogMatch, inRule: false, isMeeting: false };
    }
    return { offer: meetingService, inRule: true, isMeeting: true };
  }

  const fromRule = findIn(ruleServices);
  if (fromRule) return { offer: fromRule, inRule: true, isMeeting: false };

  if (!serviceId && !serviceName && ruleServices.length === 1) {
    return { offer: ruleServices[0], inRule: true, isMeeting: false };
  }

  const fromCatalog = findIn(allBookable);
  if (fromCatalog) {
    return {
      offer: fromCatalog,
      inRule: itemBelongsToRule(rule, fromCatalog.id),
      isMeeting: false,
    };
  }

  if (!allowCatalogActions && ruleServices.length === 1) {
    return { offer: ruleServices[0], inRule: true, isMeeting: false };
  }

  return { inRule: false, isMeeting: false };
}

export function prepareEngineContext(input: AttendanceEngineInput) {
  const {
    env,
    mode,
    channel,
    config,
    catalog,
    rule,
    modules,
    allowCatalogActions,
    canBookCatalog,
    scheduleMode,
    returningCustomer,
    professionals,
    history,
    attachments,
    runtime,
  } = input;

  const selectedEffort = rule?.behavior?.effort;
  const effort =
    selectedEffort && selectedEffort !== 'auto'
      ? selectedEffort
      : qualificationSteps(rule)
        ? 'medium'
        : env.CLAUDE_EFFORT;
  const simulation = mode === 'simulation';
  const promptConfig = input.promptConfig ?? config;
  const promptCatalog = input.promptCatalog ?? catalog;
  const promptRule = input.promptRule !== undefined ? input.promptRule : rule;
  const attendance = resolveAttendance(rule, modules.agenda, Boolean(input.settings?.escalation));
  const meeting = ruleMeeting(rule);
  const canScheduleRule = attendance.canSchedule && scheduleMode !== 'request';

  const system = buildSystemPromptParts(
    promptConfig,
    {
      simulation,
      catalog: promptCatalog,
      rule: promptRule,
      settings: input.promptSettings ?? input.settings,
      allowCatalogActions,
      canBookCatalog,
      returningCustomer,
      customerProfile: input.customerProfile,
      modules,
      agendaEnabled: modules.agenda && scheduleMode !== 'request',
      instructions: input.registered?.instructions,
      addonInstructions: input.registered?.addonInstructions,
      nowBrasiliaStr: brasiliaNow(),
      professionals,
      nichePack: input.nichePack,
      returnCheckin: input.returnCheckin,
    },
    channel,
  );

  const tools = buildAttendanceTools({
    catalog,
    rule,
    modules,
    allowCatalogActions,
    canBookCatalog,
    scheduleMode,
    registeredTools: input.registered?.toolNames,
    extraTools: input.registered?.extraTools,
    simulation,
    productRequests: Boolean(input.runtime.recordProductRequest),
    returnCheckin: Boolean(input.returnCheckin),
  });

  const silentToolNames = new Set<string>([
    'registrar_crm',
    'anotar_pedido_de_produto',
    'perguntar_ao_dono',
    'registrar_retorno',
    'transferir_para_equipe',
    ...(input.registered
      ? input.registered.silentToolNames
      : ['registrar_pagamento_informado', 'registrar_evidencia_qualificacao']),
  ]);

  const questions = qualificationSteps(rule)?.qualification_questions ?? [];
  const answered = new Set(runtime.qualification?.answered);
  const missing = () => questions.findIndex((_, index) => !answered.has(index + 1));

  // Serviço que agendar_horario e consultar_horarios aceitam, com as mesmas permissões.
  const serviceToBook = (
    args: Record<string, unknown>,
  ):
    | { service: StoredCatalogItem; inRule: boolean; isMeeting: boolean }
    | { error: Record<string, unknown> } => {
    const { offer, inRule, isMeeting } = resolveServiceToBook(
      catalog,
      rule,
      allowCatalogActions,
      args,
    );
    if (!offer)
      return {
        error: {
          ok: false,
          error: 'service_not_found',
          message: 'Informe um serviço agendável válido do catálogo.',
        },
      };
    if (inRule && !canScheduleRule)
      return {
        error: { ok: false, error: 'scheduling_unavailable', message: SCHEDULING_UNAVAILABLE },
      };
    if (!inRule && (!allowCatalogActions || !canBookCatalog))
      return {
        error: {
          ok: false,
          error: 'outside_rule_not_allowed',
          message:
            'Agendamentos de serviços fora da regra não estão permitidos neste canal. Informe ao contato que a equipe humana pode ajudar por aqui.',
        },
      };
    const service = inRule ? offer : catalogBookingService(catalog, offer.id);
    if (!service?.duration)
      return {
        error: { ok: false, error: 'service_incomplete', message: SCHEDULING_UNAVAILABLE },
      };
    return { service, inRule, isMeeting };
  };

  if (questions.length) {
    const promptQuestions = qualificationSteps(promptRule)?.qualification_questions ?? questions;
    const checklist = promptQuestions
      .map(
        (question, index) =>
          `${index + 1}. [${answered.has(index + 1) ? 'validada' : 'pendente'}] ${question}`,
      )
      .join('\n');
    system.dynamicContext += `\nChecklist da regra:\n${checklist}\nAssocie respostas a mensagens identificadas com registrar_evidencia_qualificacao antes de qualquer oferta.`;
  }

  const messages = buildClaudeMessages(history, attachments, simulation);
  const fallback = (question: string) =>
    approvedFallback(attendance.unfilled_fallback, attendance.handoff_phone, question);
  const safeLink = (link: string) =>
    simulation ? 'Contato de WhatsApp (exemplo): https://example.com/whatsapp' : link;

  return {
    effort,
    simulation,
    attendance,
    meeting,
    canScheduleRule,
    system,
    tools,
    silentToolNames,
    messages,
    questions,
    answered,
    missing,
    serviceToBook,
    fallback,
    safeLink,
  };
}

export type EngineContext = ReturnType<typeof prepareEngineContext>;
