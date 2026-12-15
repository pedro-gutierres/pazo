import { channelCapabilities } from '../../channels';
import {
  confirmUpcomingAppointmentForContact,
  createAppointment,
  findNextMeetingSlot,
  getAppointmentById,
  listProfessionals,
  recordReturnConsent,
  releaseAwaitingAppointment,
} from '../../agenda';
import {
  formatBookingTime,
  futureCatalogSlot,
  professionalOffersService,
  selectedCatalogItems,
  serviceDepositCents,
} from '../../catalog';
import type { OnlinePaymentPort } from '../../shared/online-payment-contract';
import {
  lastMeetingOffer,
  recordReplyOptOut,
  replyKey,
  type ChannelConversation,
  type InboundRow,
  type MeetingOffer,
  type ReplyRun,
  type SupportedChannel,
} from '../../channels';
import { recordInformedCharge } from '../../payments';
import {
  meetingAllowsProfessional,
  ruleMeeting,
  qualificationSteps,
  type ResolvedRule,
} from '../../rules';
import { canGrowPreset } from '../../shared/business-presets';
import { validLocalDate } from '../../shared/dates';
import type { ChannelReplyJob, Env, ProfessionalRecord, Tenant } from '../../shared/types';
import type { AttendanceRuntime, MeetingProposalOutcome } from '../engine/engine';
import { saveQualification } from '../engine/qualification-repo';
import { notifyGraveCase, recordOwnerQuestion } from '../owner/owner-questions';
import { recordProductRequest } from '../simulation/simulation-repo';

const SCHEDULING_UNAVAILABLE = 'A equipe pode ajudar com horários e disponibilidade por aqui.';

function findProfessional(
  professionals: ProfessionalRecord[],
  id?: number,
  name?: string,
  strict = false,
) {
  const lowered = name?.trim().toLowerCase() ?? '';
  return (
    (id != null ? professionals.find((pro) => pro.id === id) : undefined) ??
    (lowered ? professionals.find((pro) => pro.name.toLowerCase() === lowered) : undefined) ??
    (!strict && professionals.length === 1 ? professionals[0] : undefined)
  );
}

async function proposeMeetingSlot(
  env: Env,
  tenant: Tenant,
  rule: ResolvedRule,
  row: InboundRow,
  preferred: string | undefined,
  previous: MeetingOffer | null,
): Promise<MeetingProposalOutcome> {
  const meeting = ruleMeeting(rule);
  if (!meeting) return { ok: false, message: SCHEDULING_UNAVAILABLE };
  const proactive = meeting.scheduling_policy === 'earliest_available';
  if (!proactive && !validLocalDate(preferred)) {
    return { ok: false, message: 'Qual dia e horário você prefere para a reunião?' };
  }
  const offer = selectedCatalogItems(tenant.catalog, rule)?.[0];
  if (!offer?.duration) return { ok: false, message: SCHEDULING_UNAVAILABLE };

  const eligible = (await listProfessionals(env.DB, tenant.id, true)).filter(
    (pro) => meetingAllowsProfessional(meeting, pro.id) && professionalOffersService(pro, offer.id),
  );
  const now = Date.now();
  const received = Date.parse(
    row.provider_received_at ??
      (row.created_at.includes(' ') ? row.created_at.replace(' ', 'T') + 'Z' : row.created_at),
  );
  const agreedAt = proactive
    ? (previous?.agreedAt ?? (Number.isFinite(received) ? Math.min(now, received) : now))
    : undefined;
  const requestedAt =
    validLocalDate(preferred) && (!proactive || previous)
      ? Date.parse(preferred.replace(' ', 'T') + ':00-03:00')
      : now;
  const earliest = Math.max(
    now,
    requestedAt,
    agreedAt === undefined ? now : agreedAt + 3 * 60 * 60_000,
  );

  const next = await findNextMeetingSlot(env.DB, tenant.id, eligible, offer.duration, earliest);
  if (!next) {
    return {
      ok: false,
      message:
        'Não encontrei disponibilidade nas próximas duas semanas a partir desse horário. Qual outro dia funciona para você?',
    };
  }
  const formattedTime = formatBookingTime(next.scheduledAt);
  return {
    ok: true,
    scheduledAt: next.scheduledAt,
    formattedTime,
    professionalName: next.professional.name,
    message: `Posso marcar a reunião para ${formattedTime} com ${next.professional.name}. Esse horário funciona para você?`,
    meetingOffer: {
      ruleId: rule.id,
      ruleVersion: rule.updated_at,
      scheduledAt: next.scheduledAt,
      professionalId: next.professional.id,
      agreedAt,
    },
  };
}

export interface ProductionRuntimeParams {
  env: Env;
  job: ChannelReplyJob;
  run: ReplyRun;
  tenant: Tenant;
  channel: SupportedChannel;
  rule: ResolvedRule | null;
  rows: InboundRow[];
  expected: string;
  answeredQuestionIds: number[] | null;
  checkCurrent: () => Promise<{ conversation: ChannelConversation } | null>;
  onlinePayment?: OnlinePaymentPort;
  contactId?: string | null;
}

export function createProductionRuntime(params: ProductionRuntimeParams): AttendanceRuntime {
  const { env, job, run, tenant, channel, rule, rows, answeredQuestionIds, checkCurrent } = params;
  const { onlinePayment } = params;
  const meeting = ruleMeeting(rule);
  let loadedOffer: MeetingOffer | null | undefined;
  const getPreviousOffer = async () => {
    if (loadedOffer !== undefined) return loadedOffer;
    loadedOffer =
      rule && meeting
        ? await lastMeetingOffer(env.DB, job, run.reply_epoch, rule.id, rule.updated_at)
        : null;
    return loadedOffer;
  };

  return {
    qualification:
      rule && qualificationSteps(rule) && answeredQuestionIds
        ? {
            answered: answeredQuestionIds,
            save: (evidence) => saveQualification(env.DB, job, rule, evidence),
          }
        : undefined,
    beforeModel: async () => Boolean(await checkCurrent()),
    beforeAction: async () => Boolean(await checkCurrent()),
    hasPreviousMeetingOffer: async () => Boolean(await getPreviousOffer()),

    proposeMeeting: async ({ preferredAt }) => {
      if (!rule) return { ok: false, message: SCHEDULING_UNAVAILABLE };
      const previous = await getPreviousOffer();
      const proposal = await proposeMeetingSlot(
        env,
        tenant,
        rule,
        rows.at(-1)!,
        preferredAt,
        previous,
      );
      if (proposal.meetingOffer) loadedOffer = proposal.meetingOffer;
      return proposal;
    },

    bookAppointment: async ({
      offer,
      inRule,
      isMeeting,
      scheduledAt,
      customerName,
      professionalId,
      professionalName,
      notes,
    }) => {
      if (!rule) return { ok: false, message: SCHEDULING_UNAVAILABLE };
      const context = await checkCurrent();
      if (!context) return { ok: false, aborted: true, message: '' };

      let finalScheduledAt = scheduledAt;
      let assignedProfessionalId: number | undefined;
      let confirmedOffer: MeetingOffer | null = null;

      if (isMeeting && meeting) {
        const previous = await getPreviousOffer();
        confirmedOffer =
          previous &&
          previous.scheduledAt === scheduledAt &&
          futureCatalogSlot(previous.scheduledAt)
            ? previous
            : null;
        if (!confirmedOffer) {
          const nextOffer = await proposeMeetingSlot(
            env,
            tenant,
            rule,
            rows.at(-1)!,
            scheduledAt,
            previous,
          );
          if (nextOffer.meetingOffer) loadedOffer = nextOffer.meetingOffer;
          return {
            ok: false,
            message: nextOffer.message,
            nextOffer,
          };
        }
        finalScheduledAt = confirmedOffer.scheduledAt;
        assignedProfessionalId = confirmedOffer.professionalId;
      } else if (!inRule && !futureCatalogSlot(scheduledAt)) {
        return {
          ok: false,
          message: 'Informe um dia e horário futuro válido para o agendamento.',
        };
      }

      const activeProfessionals = await listProfessionals(env.DB, tenant.id, true);
      const eligible = activeProfessionals.filter(
        (pro) =>
          (!isMeeting || meetingAllowsProfessional(meeting, pro.id)) &&
          professionalOffersService(pro, offer.id),
      );

      const requestedSpecific = professionalId != null || Boolean(professionalName);
      const professional =
        assignedProfessionalId != null
          ? eligible.find((pro) => pro.id === assignedProfessionalId)
          : findProfessional(eligible, professionalId, professionalName, requestedSpecific);

      if (!professional) {
        return {
          ok: false,
          message: eligible.length
            ? 'Qual profissional você prefere? As opções disponíveis são ' +
              eligible.map((item) => item.name).join(', ') +
              '.'
            : SCHEDULING_UNAVAILABLE,
        };
      }

      const source = {
        key: replyKey(job),
        conversationId: job.conversationId,
        triggerMessageId: job.triggerMessageId,
        lease: run.lease_token,
        channel,
        ruleId: rule.id,
        ruleVersion: rule.updated_at,
        ...(!inRule ? { catalog: true as const } : {}),
      };
      const phoneId = job.channel === 'instagram' ? undefined : job.phoneNumberId;
      const contactPhone = job.channel === 'instagram' ? null : job.from;

      // Sinal pago online: só com o serviço de pagamento ligado e preço fixo do serviço.
      const depositCents = onlinePayment ? serviceDepositCents(offer) : null;
      const created = await createAppointment(
        env.DB,
        tenant.id,
        contactPhone,
        customerName || context.conversation.contact_name || 'Contato',
        offer.name,
        finalScheduledAt,
        depositCents ? 'awaiting_payment' : 'scheduled',
        notes || 'Agendado via IA ' + channelCapabilities(channel).label,
        offer.duration!,
        professional.id,
        professional.name,
        'IA',
        phoneId,
        source,
        {
          id: offer.id,
          catalogSnapshot: tenant.catalog_snapshot,
          scope: professional.catalog_scope_json ?? null,
        },
      );

      if (!created.success) {
        if (isMeeting && confirmedOffer) {
          const nextOffer = await proposeMeetingSlot(
            env,
            tenant,
            rule,
            rows.at(-1)!,
            finalScheduledAt,
            confirmedOffer,
          );
          if (nextOffer.meetingOffer) loadedOffer = nextOffer.meetingOffer;
          return {
            ok: false,
            message: 'Esse horário ficou indisponível. ' + nextOffer.message,
            nextOffer,
          };
        }
        return {
          ok: false,
          outsideHours: created.outsideHours,
          outsideHoursInstruction: created.outsideHours
            ? meeting?.outside_hours_instruction
            : undefined,
          message:
            created.outsideHours && meeting?.outside_hours_instruction
              ? `Horário fora do expediente. Siga esta orientação: ${meeting.outside_hours_instruction}`
              : 'Esse horário ficou indisponível. Qual outro dia ou horário funciona para você?',
        };
      }

      const booking = await getAppointmentById(env.DB, tenant.id, created.id!);
      if (!booking) throw new Error('ATTENDANCE_BOOKING_NOT_FOUND');
      const formattedTime = formatBookingTime(booking.scheduled_at);
      const summary = `📅 ${booking.service_name} · ${formattedTime} · com ${booking.professional_name}`;
      const payment =
        depositCents && onlinePayment && booking.status === 'awaiting_payment'
          ? await onlinePayment.requestLink({
              subjectType: 'appointment',
              subjectId: String(booking.id),
              subjectName: `${depositCents >= (offer.price_cents ?? 0) ? 'Pagamento' : 'Sinal'} · ${booking.service_name}`,
              amountCents: depositCents,
              contactId: params.contactId ?? null,
              conversationId: job.conversationId,
            })
          : null;
      if (depositCents && !payment) await releaseAwaitingAppointment(env.DB, tenant.id, booking.id);
      return {
        ok: true,
        scheduledAt: booking.scheduled_at,
        formattedTime,
        professionalName: booking.professional_name ?? undefined,
        message: payment ? `${summary}\nO horário fica guardado até o pagamento.` : summary,
        ...(payment && depositCents ? { payment, depositCents } : {}),
      };
    },

    confirmAppointment: async () => {
      if (!rule) return { ok: false, message: 'A equipe pode ajudar a verificar o agendamento.' };
      const source = {
        key: replyKey(job),
        conversationId: job.conversationId,
        triggerMessageId: job.triggerMessageId,
        lease: run.lease_token,
        channel,
        ruleId: rule.id,
        ruleVersion: rule.updated_at,
      };
      const phoneId = job.channel === 'instagram' ? undefined : job.phoneNumberId;
      const contactWaId = job.channel === 'instagram' ? '' : job.from;
      const confirmed = await confirmUpcomingAppointmentForContact(
        env.DB,
        tenant.id,
        contactWaId,
        phoneId,
        source,
      );
      return confirmed
        ? { ok: true, message: 'Agendamento confirmado com sucesso.' }
        : { ok: false, message: 'A equipe pode ajudar a verificar o agendamento.' };
    },

    recordCrm: async ({ optOut }) => {
      if (channelCapabilities(channel).supportsFollowupCadence && optOut === true) {
        await recordReplyOptOut(env.DB, job, run);
      }
    },

    askOwner: async (question) => {
      await recordOwnerQuestion(env.DB, tenant.id, job.conversationId, question);
    },

    recordReturn: (accepted) =>
      recordReturnConsent(env.DB, tenant.id, job.conversationId, accepted),

    notifyGrave: (reason) =>
      notifyGraveCase(env, tenant.id, job.conversationId, reason, replyKey(job)),

    ...(canGrowPreset(tenant.preset_id, 'agenda_services_products')
      ? { recordProductRequest: () => recordProductRequest(env.DB, tenant.id, job.conversationId) }
      : {}),

    recordPaymentClaim: (claim) =>
      recordInformedCharge(env.DB, {
        tenantId: tenant.id,
        conversationId: job.conversationId,
        subjectType: 'product',
        subjectId: claim.productId,
        subjectName: claim.productName,
        amountCents: claim.valueCents,
      }),
  };
}
