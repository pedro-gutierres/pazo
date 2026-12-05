import type { WorkspaceModules } from '../account/workspace-modules';
import {
  bookableCatalogServices,
  catalogBookingService,
  catalogCheckoutReply,
  catalogName,
  formatBookingTime,
  itemBelongsToRule,
  normalizeCatalogText,
  selectedCatalogItems,
  type StoredCatalogItem,
} from '../catalog/catalog';
import type { SupportedChannel } from '../channels';
import type { MeetingOffer } from '../channels';
import {
  ruleMeeting,
  ruleWhatsAppLink,
  resolveAttendance,
  type RuleDefinition,
} from '../rules/contract';
import {
  askClaudeTurn,
  buildClaudeMessages,
  ClaudeRequestError,
  type ChatTurn,
  type ImageAttachment,
  type ToolResultBlock,
} from '../shared/claude';
import { agendaLocalMinute, freeServiceSlots } from '../agenda';
import { validLocalDate } from '../shared/dates';
import type { BotConfig, Env, ProfessionalRecord } from '../shared/types';
import type { SimulationAction } from './actions';
import type { QualificationEvidence } from './qualification-repo';
import { approvedFallback, containsPrice } from './reply-guards';
import { buildSystemPromptParts } from './prompt';
import {
  chatFormatting,
  EMPTY_REPLY_MESSAGE,
  redactSecrets,
  WAIT_FOR_TEAM,
  withoutActionTags,
} from './text';
import {
  buildAttendanceTools,
  executeCatalogLookup,
  executeGetCheckoutLink,
  executePaymentClaim,
} from './tools';
import { logInfo } from '../shared/log';

const MAX_TOOL_ROUNDS = 4;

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
const SCHEDULING_UNAVAILABLE = 'A equipe pode ajudar com horários e disponibilidade por aqui.';
const PAYMENT_CLAIM_REPLY = 'Obrigado! Vou pedir para a equipe conferir o pagamento e já te aviso.';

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
  mode: 'production' | 'simulation';
  channel: SupportedChannel;
  config: BotConfig;
  promptConfig?: BotConfig;
  rule: RuleDefinition | null;
  promptRule?: RuleDefinition | null;
  modules: WorkspaceModules;
  allowCatalogActions: boolean;
  canBookCatalog: boolean;
  scheduleMode?: string | null;
  returningCustomer?: boolean;
  customerProfile?: { name: string | null; tags: unknown; lastBooking: unknown };
  professionals?: ProfessionalRecord[];
  history: ChatTurn[];
  contactMessage?: string;
  attachments?: readonly ImageAttachment[];
  runtime: AttendanceRuntime;
}

export interface AttendanceEngineResult {
  reply: string;
  followUpLink?: string;
  handoff?: string;
  supportHandoff?: true;
  catalogAction?: true;
  meetingOffer?: MeetingOffer;
  tags?: string[];
  simulationAction?: SimulationAction;
  forceText?: boolean;
}

function cleanString(value: unknown, max = 160): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '';
}

function resolveServiceToBook(
  config: BotConfig,
  rule: RuleDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
): { offer?: StoredCatalogItem; inRule: boolean; isMeeting: boolean } {
  const meeting = ruleMeeting(rule);
  const serviceId = cleanString(input.service_id, 80);
  const serviceName = cleanString(input.service_name, 160);
  const normalizedName = normalizeCatalogText(serviceName);
  const allBookable = bookableCatalogServices(config);
  const ruleServices =
    rule && rule.objective_type !== 'sell_link' && rule.objective_type !== 'support_triage'
      ? (selectedCatalogItems(config, rule) ?? [])
      : [];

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

export async function runAttendanceEngine(
  input: AttendanceEngineInput,
): Promise<AttendanceEngineResult | null> {
  const {
    env,
    mode,
    channel,
    config,
    rule,
    modules,
    allowCatalogActions,
    canBookCatalog,
    scheduleMode,
    returningCustomer,
    professionals,
    history: inputHistory,
    attachments,
    runtime,
  } = input;
  const selectedEffort = rule?.behavior?.effort;
  const effort =
    selectedEffort && selectedEffort !== 'auto'
      ? selectedEffort
      : rule?.objective_type === 'qualify_handoff'
        ? 'medium'
        : env.CLAUDE_EFFORT;
  const simulation = mode === 'simulation';
  const promptConfig = input.promptConfig ?? config;
  const promptRule = input.promptRule !== undefined ? input.promptRule : rule;
  const attendance = resolveAttendance(rule, modules.agenda);
  const meeting = ruleMeeting(rule);
  const canScheduleRule = attendance.canSchedule && scheduleMode !== 'request';

  const system = buildSystemPromptParts(
    promptConfig,
    {
      simulation,
      rule: promptRule,
      allowCatalogActions,
      canBookCatalog,
      returningCustomer,
      customerProfile: input.customerProfile,
      modules,
      agendaEnabled: modules.agenda,
      nowBrasiliaStr: brasiliaNow(),
      professionals,
    },
    channel,
  );

  const tools = buildAttendanceTools({
    config,
    rule,
    modules,
    allowCatalogActions,
    canBookCatalog,
    scheduleMode,
    simulation,
  });

  const history = inputHistory;
  const questions =
    rule?.objective_type === 'qualify_handoff' ? rule.steps.qualification_questions : [];
  const answered = new Set(runtime.qualification?.answered);
  const missing = () => questions.findIndex((_, index) => !answered.has(index + 1));
  // Serviço que agendar_horario e consultar_horarios aceitam, com as mesmas permissões.
  const serviceToBook = (
    args: Record<string, unknown>,
  ):
    | { service: StoredCatalogItem; inRule: boolean; isMeeting: boolean }
    | { error: Record<string, unknown> } => {
    const { offer, inRule, isMeeting } = resolveServiceToBook(
      config,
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
    const service = inRule ? offer : catalogBookingService(config, offer.id);
    if (!service?.duration)
      return {
        error: { ok: false, error: 'service_incomplete', message: SCHEDULING_UNAVAILABLE },
      };
    return { service, inRule, isMeeting };
  };
  if (questions.length) {
    const promptQuestions =
      promptRule?.objective_type === 'qualify_handoff'
        ? promptRule.steps.qualification_questions
        : questions;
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
  let canonicalReply: string | undefined;
  let canonicalLink: string | undefined;
  let checkoutLink: string | undefined;
  let finalText = '';
  let lastToolFallback = '';
  let offerBlocked = false;
  let followUpLink: string | undefined;
  let handoff: string | undefined;
  let supportHandoff: true | undefined;
  let catalogAction: true | undefined;
  let meetingOffer: MeetingOffer | undefined;
  let tags: string[] | undefined;
  let simulationAction: SimulationAction | undefined;
  const extraAllowedUrls = new Set<string>();

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (runtime.beforeModel && !(await runtime.beforeModel())) return null;

    const turn = await askClaudeTurn(
      env,
      { mode, channel, effort, tenantId: input.tenantId },
      system,
      messages,
      tools,
    );
    if (turn.text) finalText = turn.text;

    if (!turn.toolUses.length) break;

    const toolResults: ToolResultBlock[] = [];
    let aborted = false;

    const orderedTools = [
      ...turn.toolUses.filter((tool) => tool.name === 'registrar_evidencia_qualificacao'),
      ...turn.toolUses.filter((tool) => tool.name !== 'registrar_evidencia_qualificacao'),
    ];
    for (const tool of orderedTools) {
      const args = tool.input ?? {};
      let payload: Record<string, unknown>;
      let isError = false;

      switch (tool.name) {
        case 'registrar_evidencia_qualificacao': {
          const { question_id, message_id, excerpt } = args;
          if (
            typeof question_id === 'number' &&
            Number.isInteger(question_id) &&
            question_id > 0 &&
            question_id <= questions.length &&
            typeof message_id === 'number' &&
            Number.isSafeInteger(message_id) &&
            typeof excerpt === 'string' &&
            excerpt.trim() &&
            excerpt.length <= 500 &&
            (!runtime.beforeAction || (await runtime.beforeAction())) &&
            (await runtime.qualification?.save({ question_id, message_id, excerpt }))
          ) {
            answered.add(question_id);
            payload = { ok: true };
          } else {
            isError = true;
            payload = { ok: false, error: 'invalid_qualification_evidence' };
          }
          break;
        }

        case 'consultar_catalogo': {
          payload = executeCatalogLookup(config, rule, allowCatalogActions, args);
          break;
        }

        case 'obter_link_compra': {
          if (missing() >= 0) {
            logInfo('ATTENDANCE_OFFER_BLOCKED', {
              tenant_id: input.tenantId,
              channel,
              details: { mode, action: tool.name },
            });
            offerBlocked = true;
            isError = true;
            payload = { ok: false, error: 'not_qualified' };
            break;
          }
          const result = executeGetCheckoutLink(config, rule, allowCatalogActions, args);
          payload = result;
          isError = !result.ok;
          if (result.ok) {
            if (!result.inRule) catalogAction = true;
            if (result.mode === 'checkout_link' && result.checkout_url) {
              extraAllowedUrls.add(result.checkout_url);
              checkoutLink = result.checkout_url;
              lastToolFallback = `Aqui está o link para ${result.free ? 'receber' : 'adquirir'} ${result.product_name}: ${result.checkout_url}`;
            } else if (result.mode === 'manual_instructions' && result.payment_instructions) {
              lastToolFallback = result.payment_instructions;
            }
          }
          break;
        }

        case 'oferecer_horario_reuniao': {
          if (!meeting || !canScheduleRule) {
            isError = true;
            payload = {
              ok: false,
              error: 'meeting_not_configured',
              message: SCHEDULING_UNAVAILABLE,
            };
            break;
          }
          if (missing() >= 0) {
            offerBlocked = true;
            isError = true;
            payload = {
              ok: false,
              error: 'not_qualified',
              message: 'Continue a qualificação antes de oferecer horário para a reunião.',
            };
            break;
          }
          const preferredAt = cleanString(args.preferred_at, 32).replace('T', ' ');
          const agreed = args.agreed === true;
          const hasPrevious =
            Boolean(meetingOffer) || Boolean(await runtime.hasPreviousMeetingOffer?.());
          if (meeting.scheduling_policy === 'earliest_available' && !hasPrevious && !agreed) {
            isError = true;
            payload = {
              ok: false,
              error: 'agreement_required',
              message: 'Pergunte primeiro se o lead quer prosseguir para a reunião.',
            };
            lastToolFallback = 'Você quer prosseguir para a reunião?';
            break;
          }
          if (meeting.scheduling_policy === 'customer_preference' && !validLocalDate(preferredAt)) {
            isError = true;
            payload = {
              ok: false,
              error: 'preference_required',
              message: 'Pergunte qual dia e horário o lead prefere para a reunião.',
            };
            lastToolFallback = 'Qual dia e horário você prefere para a reunião?';
            break;
          }
          const proposal = await runtime.proposeMeeting({
            preferredAt: validLocalDate(preferredAt) ? preferredAt : undefined,
            agreed,
          });
          if (proposal.meetingOffer) meetingOffer = proposal.meetingOffer;
          if (proposal.message) lastToolFallback = proposal.message;
          isError = !proposal.ok;
          payload = {
            ok: proposal.ok,
            scheduled_at: proposal.scheduledAt,
            formatted_time: proposal.formattedTime,
            professional_name: proposal.professionalName,
            message: proposal.message,
          };
          break;
        }

        case 'consultar_horarios': {
          const resolved = serviceToBook(args);
          if ('error' in resolved) {
            isError = true;
            payload = resolved.error;
            break;
          }
          if (resolved.isMeeting) {
            isError = true;
            payload = {
              ok: false,
              error: 'meeting_uses_offer',
              message: 'Para a reunião, use oferecer_horario_reuniao.',
            };
            break;
          }
          const date = cleanString(args.date, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !validLocalDate(`${date} 00:00`)) {
            isError = true;
            payload = {
              ok: false,
              error: 'invalid_date',
              message: 'Informe date no formato YYYY-MM-DD.',
            };
            break;
          }
          const professionalId =
            typeof args.professional_id === 'number' && Number.isInteger(args.professional_id)
              ? args.professional_id
              : undefined;
          const free = await freeServiceSlots(
            env.DB,
            input.tenantId,
            config,
            resolved.service,
            date,
            professionalId,
          );
          payload = {
            ok: true,
            date,
            service_name: resolved.service.name,
            duration: resolved.service.duration,
            free_slots: free.map((slot) => ({
              professional_id: slot.professionalId,
              professional_name: slot.professionalName,
              times: slot.times,
            })),
            message: free.length
              ? undefined
              : 'Nenhum horário livre neste dia. Consulte outro dia ou pergunte ao contato.',
          };
          break;
        }

        case 'agendar_horario': {
          if (missing() >= 0) {
            offerBlocked = true;
            isError = true;
            payload = {
              ok: false,
              error: 'not_qualified',
              message: 'Continue a qualificação antes de agendar a reunião.',
            };
            break;
          }
          const resolved = serviceToBook(args);
          if ('error' in resolved) {
            isError = true;
            payload = resolved.error;
            break;
          }
          const { service: validService, inRule, isMeeting } = resolved;
          const scheduledAt = cleanString(args.scheduled_at, 32).replace('T', ' ');
          if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(scheduledAt)) {
            isError = true;
            payload = {
              ok: false,
              error: 'invalid_datetime',
              message: 'Informe scheduled_at no formato YYYY-MM-DD HH:MM.',
            };
            break;
          }
          if (runtime.beforeAction && !(await runtime.beforeAction())) {
            aborted = true;
            payload = { ok: false, error: 'aborted' };
            break;
          }
          const professionalId =
            typeof args.professional_id === 'number' && Number.isInteger(args.professional_id)
              ? args.professional_id
              : undefined;
          const booking = await runtime.bookAppointment({
            offer: validService,
            inRule,
            isMeeting,
            scheduledAt,
            customerName: cleanString(args.customer_name, 120),
            professionalId,
            professionalName: cleanString(args.professional_name, 120) || undefined,
            notes: cleanString(args.notes, 500) || undefined,
          });
          if (booking.aborted) {
            aborted = true;
            payload = { ok: false, error: 'aborted' };
            break;
          }
          if (booking.nextOffer?.meetingOffer) {
            meetingOffer = booking.nextOffer.meetingOffer;
          }
          isError = !booking.ok;
          if (booking.ok) {
            if (!inRule) catalogAction = true;
            simulationAction = 'schedule';
            canonicalReply =
              booking.message ||
              `📅 ${validService.name} · ${formatBookingTime(booking.scheduledAt ?? scheduledAt)} · com ${booking.professionalName}`;
            if (isMeeting && meeting?.room_link) {
              canonicalLink = simulation
                ? 'Link da sala (exemplo): https://example.com/sala'
                : 'Link da sala: ' + meeting.room_link;
            }
            lastToolFallback =
              booking.message ||
              `Horário reservado para ${validService.name} em ${formatBookingTime(booking.scheduledAt ?? scheduledAt)}.`;
          } else if (booking.message) {
            lastToolFallback = booking.message;
          }
          payload = {
            ok: booking.ok,
            scheduled_at: booking.scheduledAt,
            formatted_time: booking.formattedTime,
            professional_name: booking.professionalName,
            outside_hours: booking.outsideHours,
            outside_hours_instruction: booking.outsideHoursInstruction,
            room_link_will_be_attached: Boolean(booking.ok && isMeeting && meeting?.room_link),
            next_offer: booking.nextOffer
              ? {
                  scheduled_at: booking.nextOffer.scheduledAt,
                  formatted_time: booking.nextOffer.formattedTime,
                  professional_name: booking.nextOffer.professionalName,
                  message: booking.nextOffer.message,
                }
              : undefined,
            message: booking.message,
          };
          break;
        }

        case 'confirmar_agendamento': {
          if (!modules.agenda) {
            isError = true;
            payload = { ok: false, error: 'agenda_disabled', message: SCHEDULING_UNAVAILABLE };
            break;
          }
          if (runtime.beforeAction && !(await runtime.beforeAction())) {
            aborted = true;
            payload = { ok: false, error: 'aborted' };
            break;
          }
          const confirmed = await runtime.confirmAppointment({
            customerName: cleanString(args.customer_name, 120) || undefined,
          });
          isError = !confirmed.ok;
          if (confirmed.ok) simulationAction = 'confirm';
          if (confirmed.message) lastToolFallback = confirmed.message;
          payload = confirmed;
          break;
        }

        case 'transferir_para_equipe': {
          const reason = cleanString(args.reason, 240).replace(/[\r\n]+/g, ' ');
          const isSupport = args.support === true;
          if (!reason) {
            isError = true;
            payload = {
              ok: false,
              error: 'reason_required',
              message: 'Informe o motivo curto do encaminhamento.',
            };
            break;
          }
          if (rule?.objective_type === 'qualify_handoff' && !isSupport && missing() >= 0) {
            offerBlocked = true;
            isError = true;
            payload = {
              ok: false,
              error: 'not_qualified',
              message: 'Continue a qualificação antes de transferir o contato.',
            };
            break;
          }
          const canCommercialHandoff = !isSupport && attendance.canHandoff;
          const canFallbackHandoff =
            !isSupport &&
            attendance.unfilled_fallback === 'aguardar_especialista' &&
            rule?.objective_type !== 'qualify_handoff';
          const canSupportHandoff = isSupport || rule?.objective_type === 'support_triage';

          if (!canCommercialHandoff && !canFallbackHandoff && !canSupportHandoff) {
            isError = true;
            payload = {
              ok: false,
              error: 'handoff_not_enabled',
              message:
                'Encaminhamento automático não está configurado para este caso. Oriente o contato naturalmente.',
            };
            break;
          }

          handoff = reason;
          if (!canCommercialHandoff) supportHandoff = true;
          simulationAction = 'handoff';

          if (isSupport && attendance.unfilled_fallback === 'contato_suporte') {
            const support = fallback(reason);
            canonicalReply ??= support.reply;
            if (support.link) followUpLink = safeLink(support.link);
          }
          const whatsappLink = canCommercialHandoff ? ruleWhatsAppLink(rule) : undefined;
          if (whatsappLink) {
            followUpLink = simulation
              ? 'Contato de WhatsApp (exemplo): https://example.com/whatsapp'
              : 'Envie uma mensagem pelo WhatsApp para continuar o atendimento: ' + whatsappLink;
          }
          lastToolFallback = whatsappLink ? 'Você pode seguir com nossa equipe.' : WAIT_FOR_TEAM;
          payload = {
            ok: true,
            transferred: true,
            whatsapp_link_will_be_attached: Boolean(whatsappLink),
            message:
              'Encaminhamento registrado. Escreva uma mensagem breve e amigável de transição para o contato.',
          };
          break;
        }

        case 'registrar_pagamento_informado': {
          const claim = executePaymentClaim(config, rule, allowCatalogActions, args);
          isError = !claim.ok;
          if (!claim.ok) {
            payload = claim;
            break;
          }
          await runtime.recordPaymentClaim?.({
            productId: claim.product_id,
            productName: claim.product_name,
            valueCents: claim.value_cents,
          });
          lastToolFallback = PAYMENT_CLAIM_REPLY;
          payload = {
            ok: true,
            product_name: claim.product_name,
            message:
              'Aviso registrado para a equipe conferir. Agradeça e diga que a equipe vai conferir o pagamento e avisar. Não diga que o pagamento foi confirmado.',
          };
          break;
        }

        case 'registrar_crm': {
          const rawTags = Array.isArray(args.tags)
            ? args.tags
                .filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim()))
                .slice(0, 3)
            : undefined;
          const optOut = args.opt_out === true;
          if (rawTags?.length) tags = rawTags;
          await runtime.recordCrm?.({ tags: rawTags, optOut });
          payload = { ok: true };
          break;
        }

        default: {
          isError = true;
          payload = { ok: false, error: 'unknown_tool', message: 'Ferramenta desconhecida.' };
          break;
        }
      }

      if (aborted) return null;

      toolResults.push({
        type: 'tool_result',
        tool_use_id: tool.id,
        content: JSON.stringify(payload),
        ...(isError ? { is_error: true } : {}),
      });
    }

    if (canonicalReply) break;

    // If the model already returned visible text alongside only non-error terminal/CRM calls and stopped naturally, no extra round needed.
    const onlySilentTools = turn.toolUses.every(
      (t) =>
        t.name === 'registrar_crm' ||
        t.name === 'registrar_pagamento_informado' ||
        t.name === 'transferir_para_equipe' ||
        t.name === 'registrar_evidencia_qualificacao',
    );
    const anyError = toolResults.some((res) => res.is_error === true);
    if (turn.stopReason !== 'tool_use' && turn.text && onlySilentTools && !anyError) {
      break;
    }

    messages.push({ role: 'assistant', content: turn.content });
    messages.push({
      role: 'user',
      content: turn.toolUses.map(
        (tool) => toolResults.find((result) => result.tool_use_id === tool.id)!,
      ),
    });
  }

  let reply = chatFormatting(withoutActionTags(finalText, Infinity), channel);
  if (simulation) reply = redactSecrets(reply);
  reply = catalogCheckoutReply(reply, config, rule, {
    allowCatalogActions,
    extraAllowedUrls,
  }).trim();

  if (!reply) {
    if (lastToolFallback) {
      reply = simulation ? redactSecrets(lastToolFallback) : lastToolFallback;
    } else if (simulation) {
      throw new ClaudeRequestError('CLAUDE_EMPTY_RESPONSE');
    } else {
      reply = handoff ? WAIT_FOR_TEAM : EMPTY_REPLY_MESSAGE;
    }
  }

  // While qualification is pending, keep the model's own wording only when it is still asking
  // (no attempted offer). Otherwise fall back to the rule's next question verbatim.
  const missingIndex = missing();
  if (!canonicalReply && missingIndex >= 0) {
    if (!supportHandoff) followUpLink = undefined;
    const naturalQuestion = !offerBlocked && !supportHandoff && reply.includes('?');
    if (!naturalQuestion) {
      logInfo('ATTENDANCE_QUALIFICATION_PENDING', {
        tenant_id: input.tenantId,
        channel,
        details: { mode },
      });
      reply = supportHandoff ? WAIT_FOR_TEAM : (questions[missingIndex] ?? WAIT_FOR_TEAM);
      if (simulation) reply = redactSecrets(reply);
    }
  }

  if (!canonicalReply && attendance.price_strategy === 'nunca' && containsPrice(reply)) {
    logInfo('ATTENDANCE_PRICE_BLOCKED', { tenant_id: input.tenantId, channel, details: { mode } });
    const safe = fallback((input.contactMessage ?? history.at(-1)?.content ?? '').slice(0, 240));
    reply = safe.reply;
    if (safe.link) followUpLink ??= safeLink(safe.link);
    if (checkoutLink) canonicalLink ??= checkoutLink;
    if (attendance.unfilled_fallback !== 'contato_suporte') {
      handoff ??= 'Dúvida sobre preço';
      supportHandoff = true;
    }
  }

  return {
    reply: canonicalReply ?? reply,
    forceText: Boolean(canonicalReply),
    followUpLink: [canonicalLink, followUpLink].filter(Boolean).join('\n\n') || undefined,
    handoff,
    supportHandoff,
    catalogAction,
    meetingOffer,
    tags,
    simulationAction,
  };
}
