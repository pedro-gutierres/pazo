import { agendaLocalMinute, freeServiceSlots } from '../../agenda';
import { formatBookingTime } from '../../catalog';
import { qualificationSteps, ruleWhatsAppLink, supportSteps } from '../../rules';
import { validLocalDate } from '../../shared/dates';
import { logInfo } from '../../shared/log';
import { formatBrlCents } from '../../shared/orders-contract';
import {
  cleanString,
  PAYMENT_CLAIM_REPLY,
  SCHEDULING_UNAVAILABLE,
  type AttendanceEngineInput,
  type EngineContext,
  type EngineState,
} from './engine-context';
import { WAIT_FOR_TEAM } from './text';
import { executeCatalogLookup, executeGetCheckoutLink, executePaymentClaim } from './tools';

export interface EngineToolOutcome {
  payload: Record<string, unknown>;
  isError: boolean;
  aborted?: boolean;
}

export async function executeEngineTool(
  toolName: string,
  args: Record<string, unknown>,
  input: AttendanceEngineInput,
  ctx: EngineContext,
  state: EngineState,
): Promise<EngineToolOutcome> {
  const { env, mode, channel, catalog, rule, modules, allowCatalogActions, runtime } = input;
  const {
    simulation,
    attendance,
    meeting,
    canScheduleRule,
    questions,
    answered,
    missing,
    serviceToBook,
    fallback,
    safeLink,
  } = ctx;

  if (input.registered && !ctx.tools.some(({ name }) => name === toolName))
    return { payload: { ok: false, error: 'tool_unavailable' }, isError: true };

  if (input.registered?.executeTool) {
    const verticalOutcome = await input.registered.executeTool(toolName, args, {
      db: env.DB,
      tenantId: input.tenantId,
      channel,
      mode,
      conversationId: input.conversationId,
      contactId: input.contactId,
      catalog,
      allowCatalogActions,
      onlinePayment: input.onlinePayment,
    });
    if (verticalOutcome) {
      const separate = verticalOutcome.separateMessage;
      if (separate && !state.separateMessages.includes(separate))
        state.separateMessages.push(separate);
      return {
        payload: verticalOutcome.payload,
        isError: Boolean(verticalOutcome.isError),
        ...(verticalOutcome.aborted ? { aborted: true } : {}),
      };
    }
  }

  let payload: Record<string, unknown>;
  let isError = false;
  let aborted = false;

  switch (toolName) {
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
      payload = executeCatalogLookup(catalog, rule, allowCatalogActions, args);
      break;
    }

    case 'obter_link_compra': {
      if (missing() >= 0) {
        logInfo('ATTENDANCE_OFFER_BLOCKED', {
          tenant_id: input.tenantId,
          channel,
          details: { mode, action: toolName },
        });
        state.offerBlocked = true;
        isError = true;
        payload = { ok: false, error: 'not_qualified' };
        break;
      }
      const result = executeGetCheckoutLink(catalog, rule, allowCatalogActions, args);
      payload = result;
      isError = !result.ok;
      if (result.ok) {
        if (!result.inRule) state.catalogAction = true;
        if (result.mode === 'checkout_link' && result.checkout_url) {
          state.extraAllowedUrls.add(result.checkout_url);
          state.checkoutLink = result.checkout_url;
          state.lastToolFallback = `Aqui está o link para ${result.free ? 'receber' : 'adquirir'} ${result.product_name}: ${result.checkout_url}`;
        } else if (result.mode === 'manual_instructions' && result.payment_instructions) {
          state.lastToolFallback = result.payment_instructions;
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
        state.offerBlocked = true;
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
        Boolean(state.meetingOffer) || Boolean(await runtime.hasPreviousMeetingOffer?.());
      if (meeting.scheduling_policy === 'earliest_available' && !hasPrevious && !agreed) {
        isError = true;
        payload = {
          ok: false,
          error: 'agreement_required',
          message: 'Pergunte primeiro se o lead quer prosseguir para a reunião.',
        };
        state.lastToolFallback = 'Você quer prosseguir para a reunião?';
        break;
      }
      if (meeting.scheduling_policy === 'customer_preference' && !validLocalDate(preferredAt)) {
        isError = true;
        payload = {
          ok: false,
          error: 'preference_required',
          message: 'Pergunte qual dia e horário o lead prefere para a reunião.',
        };
        state.lastToolFallback = 'Qual dia e horário você prefere para a reunião?';
        break;
      }
      const meetingFrom = validLocalDate(preferredAt)
        ? preferredAt.slice(0, 10)
        : agendaLocalMinute(Date.now()).slice(0, 10);
      await input.calendarBusy?.refresh({
        from: meetingFrom,
        to: addLocalDays(meetingFrom, 14),
        live: false,
      });
      const proposal = await runtime.proposeMeeting({
        preferredAt: validLocalDate(preferredAt) ? preferredAt : undefined,
        agreed,
      });
      if (proposal.meetingOffer) state.meetingOffer = proposal.meetingOffer;
      if (proposal.message) state.lastToolFallback = proposal.message;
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
      await input.calendarBusy?.refresh({ from: date, to: date, live: false });
      const free = await freeServiceSlots(
        env.DB,
        input.tenantId,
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
        state.offerBlocked = true;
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
      // Antes de gravar, o Google é lido de novo: um compromisso marcado agora lá vale.
      const day = scheduledAt.slice(0, 10);
      await input.calendarBusy?.refresh({ from: day, to: day, live: true });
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
        state.meetingOffer = booking.nextOffer.meetingOffer;
      }
      isError = !booking.ok;
      if (booking.ok) {
        if (!inRule) state.catalogAction = true;
        state.simulationAction = 'schedule';
        state.canonicalReply =
          booking.message ||
          `📅 ${validService.name} · ${formatBookingTime(booking.scheduledAt ?? scheduledAt)} · com ${booking.professionalName}`;
        if (booking.payment) {
          state.canonicalLink = `Para guardar o horário, pague ${formatBrlCents(booking.payment.amountCents)} por este link (vale ${booking.payment.validFor}). Aceita Pix e cartão: ${booking.payment.url}`;
        } else if (isMeeting && meeting?.room_link) {
          state.canonicalLink = simulation
            ? 'Link da sala (exemplo): https://example.com/sala'
            : 'Link da sala: ' + meeting.room_link;
        }
        state.lastToolFallback =
          booking.message ||
          `Horário reservado para ${validService.name} em ${formatBookingTime(booking.scheduledAt ?? scheduledAt)}.`;
      } else if (booking.message) {
        state.lastToolFallback = booking.message;
      }
      payload = {
        ok: booking.ok,
        scheduled_at: booking.scheduledAt,
        formatted_time: booking.formattedTime,
        professional_name: booking.professionalName,
        outside_hours: booking.outsideHours,
        outside_hours_instruction: booking.outsideHoursInstruction,
        room_link_will_be_attached: Boolean(
          booking.ok && !booking.payment && isMeeting && meeting?.room_link,
        ),
        ...(booking.payment
          ? {
              payment_link_will_be_attached: true,
              awaiting_payment: true,
              deposit: formatBrlCents(booking.payment.amountCents),
            }
          : {}),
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
      if (confirmed.ok) state.simulationAction = 'confirm';
      if (confirmed.message) state.lastToolFallback = confirmed.message;
      payload = confirmed;
      break;
    }

    case 'transferir_para_equipe': {
      const reason = cleanString(args.reason, 240).replace(/[\r\n]+/g, ' ');
      const grave = args.grave === true;
      const isSupport = args.support === true || grave;
      if (!reason) {
        isError = true;
        payload = {
          ok: false,
          error: 'reason_required',
          message: 'Informe o motivo curto do encaminhamento.',
        };
        break;
      }
      if (qualificationSteps(rule) && !isSupport && missing() >= 0) {
        state.offerBlocked = true;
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
        !qualificationSteps(rule);
      const canSupportHandoff = isSupport || Boolean(supportSteps(rule));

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

      state.handoff = reason;
      if (!canCommercialHandoff) state.supportHandoff = true;
      if (grave) await runtime.notifyGrave?.(reason);
      state.simulationAction = 'handoff';

      if (isSupport && !grave && attendance.unfilled_fallback === 'contato_suporte') {
        const support = fallback(reason);
        state.canonicalReply ??= support.reply;
        if (support.link) state.followUpLink = safeLink(support.link);
      }
      const whatsappLink = canCommercialHandoff ? ruleWhatsAppLink(rule) : undefined;
      if (whatsappLink) {
        state.followUpLink = simulation
          ? 'Contato de WhatsApp (exemplo): https://example.com/whatsapp'
          : 'Envie uma mensagem pelo WhatsApp para continuar o atendimento: ' + whatsappLink;
      }
      state.lastToolFallback = whatsappLink ? 'Você pode seguir com nossa equipe.' : WAIT_FOR_TEAM;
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
      const claim = executePaymentClaim(catalog, rule, allowCatalogActions, args);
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
      state.lastToolFallback = PAYMENT_CLAIM_REPLY;
      payload = {
        ok: true,
        product_name: claim.product_name,
        message:
          'Aviso registrado para a equipe conferir. Agradeça e diga que a equipe vai conferir o pagamento e avisar. Não diga que o pagamento foi confirmado.',
      };
      break;
    }

    case 'perguntar_ao_dono': {
      const question = cleanString(args.question, 300).replace(/[\r\n]+/g, ' ');
      if (!question) {
        isError = true;
        payload = {
          ok: false,
          error: 'question_required',
          message: 'Escreva a dúvida em uma frase.',
        };
        break;
      }
      await runtime.askOwner?.(question);
      payload = {
        ok: true,
        message:
          'Pergunta enviada ao dono. Diga ao contato que vai confirmar e volta a falar com ele por aqui, e continue ajudando no que já sabe. Não pause nem encaminhe a conversa.',
      };
      break;
    }

    case 'registrar_retorno': {
      if (typeof args.accepted !== 'boolean') {
        isError = true;
        payload = { ok: false, error: 'accepted_required', message: 'Informe accepted.' };
        break;
      }
      await runtime.recordReturn?.(args.accepted);
      payload = {
        ok: true,
        message: args.accepted
          ? 'Retorno registrado. Agradeça e diga que vai chamar quando chegar a hora.'
          : 'Anotado que não quer ser chamado. Agradeça sem insistir.',
      };
      break;
    }

    case 'anotar_pedido_de_produto': {
      await runtime.recordProductRequest?.();
      payload = {
        ok: true,
        message:
          'Anotado para o dono. Responda com o que o negócio oferece hoje, sem prometer o produto.',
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
      if (rawTags?.length) state.tags = rawTags;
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

  return { payload, isError, aborted };
}

function addLocalDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + days)).toISOString().slice(0, 10);
}
