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
  type CatalogItem,
} from '../catalog/catalog';
import type { SupportedChannel } from '../channels/channels';
import type { MeetingOffer } from '../channels/whatsapp-replies-repo';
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
import { validLocalDate } from '../shared/dates';
import type { BotConfig, Env, ProfessionalRecord } from '../shared/types';
import { hasQualifiedLead, type SimulationAction } from './actions';
import { buildSystemPromptParts } from './prompt';
import { redactSecrets, withoutActionTags } from './text';
import { buildAttendanceTools, executeCatalogLookup, executeGetCheckoutLink } from './tools';

const MAX_TOOL_ROUNDS = 4;
const WAIT_FOR_TEAM = 'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';
const SCHEDULING_UNAVAILABLE = 'A equipe pode ajudar com horários e disponibilidade por aqui.';

export interface MeetingProposalOutcome {
  ok: boolean;
  message: string;
  scheduledAt?: string;
  formattedTime?: string;
  professionalName?: string;
  meetingOffer?: MeetingOffer;
}

export interface BookAppointmentInput {
  offer: CatalogItem;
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
}

export interface AttendanceEngineInput {
  env: Env;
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
  nowBrasiliaStr?: string;
  existingAppointments?: {
    scheduled_at: string;
    duration?: string;
    professional_id?: number | null;
    professional_name?: string | null;
  }[];
  professionals?: ProfessionalRecord[];
  history: ChatTurn[];
  attachment?: ImageAttachment | null;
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
}

function cleanString(value: unknown, max = 160): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '';
}

function resolveServiceToBook(
  config: BotConfig,
  rule: RuleDefinition | null,
  allowCatalogActions: boolean,
  input: Record<string, unknown>,
): { offer?: CatalogItem; inRule: boolean; isMeeting: boolean } {
  const meeting = ruleMeeting(rule);
  const serviceId = cleanString(input.service_id, 80);
  const serviceName = cleanString(input.service_name, 160);
  const normalizedName = normalizeCatalogText(serviceName);
  const allBookable = bookableCatalogServices(config);
  const ruleServices =
    rule && rule.objective_type !== 'sell_link' && rule.objective_type !== 'support_triage'
      ? (selectedCatalogItems(config, rule) ?? [])
      : [];

  const findIn = (list: CatalogItem[]) =>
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
    nowBrasiliaStr,
    existingAppointments,
    professionals,
    history,
    attachment,
    runtime,
  } = input;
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
      modules,
      agendaEnabled: modules.agenda,
      nowBrasiliaStr,
      existingAppointments,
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

  const messages = buildClaudeMessages(history, attachment, simulation);

  let finalText = '';
  let lastToolFallback = '';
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

    const turn = await askClaudeTurn(env, { mode, channel }, system, messages, tools);
    if (turn.text) finalText = turn.text;

    if (!turn.toolUses.length) break;

    const toolResults: ToolResultBlock[] = [];
    let aborted = false;

    for (const tool of turn.toolUses) {
      const args = tool.input ?? {};
      let payload: Record<string, unknown>;
      let isError = false;

      switch (tool.name) {
        case 'consultar_catalogo': {
          payload = executeCatalogLookup(config, rule, allowCatalogActions, args);
          break;
        }

        case 'obter_link_compra': {
          const result = executeGetCheckoutLink(config, rule, allowCatalogActions, args);
          payload = result;
          isError = !result.ok;
          if (result.ok) {
            if (!result.inRule) catalogAction = true;
            if (result.mode === 'checkout_link' && result.checkout_url) {
              extraAllowedUrls.add(result.checkout_url);
              lastToolFallback = `Aqui está o link para adquirir ${result.product_name}: ${result.checkout_url}`;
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
          if (!hasQualifiedLead(rule, args)) {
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

        case 'agendar_horario': {
          const { offer, inRule, isMeeting } = resolveServiceToBook(
            config,
            rule,
            allowCatalogActions,
            args,
          );
          if (isMeeting && !hasQualifiedLead(rule, args)) {
            isError = true;
            payload = {
              ok: false,
              error: 'not_qualified',
              message: 'Continue a qualificação antes de agendar a reunião.',
            };
            break;
          }
          if (!offer) {
            isError = true;
            payload = {
              ok: false,
              error: 'service_not_found',
              message: 'Informe um serviço agendável válido do catálogo.',
            };
            break;
          }
          if (inRule && !canScheduleRule) {
            isError = true;
            payload = {
              ok: false,
              error: 'scheduling_unavailable',
              message: SCHEDULING_UNAVAILABLE,
            };
            break;
          }
          if (!inRule && (!allowCatalogActions || !canBookCatalog)) {
            isError = true;
            payload = {
              ok: false,
              error: 'outside_rule_not_allowed',
              message:
                'Agendamentos de serviços fora da regra não estão permitidos neste canal. Informe ao contato que a equipe humana pode ajudar por aqui.',
            };
            break;
          }
          const validService = inRule ? offer : catalogBookingService(config, offer.id);
          if (!validService?.duration) {
            isError = true;
            payload = { ok: false, error: 'service_incomplete', message: SCHEDULING_UNAVAILABLE };
            break;
          }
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
            if (isMeeting && meeting?.room_link) {
              followUpLink = simulation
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
          if (
            rule?.objective_type === 'qualify_handoff' &&
            !isSupport &&
            !hasQualifiedLead(rule, args)
          ) {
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

    // If the model already returned visible text alongside only non-error terminal/CRM calls and stopped naturally, no extra round needed.
    const onlySilentTools = turn.toolUses.every(
      (t) => t.name === 'registrar_crm' || t.name === 'transferir_para_equipe',
    );
    const anyError = toolResults.some((res) => res.is_error === true);
    if (turn.stopReason !== 'tool_use' && turn.text && onlySilentTools && !anyError) {
      break;
    }

    messages.push({ role: 'assistant', content: turn.content });
    messages.push({ role: 'user', content: toolResults });
  }

  let reply = withoutActionTags(finalText).trim();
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
      reply = WAIT_FOR_TEAM;
    }
  }

  return {
    reply,
    followUpLink,
    handoff,
    supportHandoff,
    catalogAction,
    meetingOffer,
    tags,
    simulationAction,
  };
}
