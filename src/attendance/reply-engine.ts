import { commercialAccess, tenantConfig } from '../account/access';
import { finishPlanUsage, reservePlanUsage } from '../billing/plans';
import {
  formatBookingTime,
  futureCatalogSlot,
  professionalOffersService,
  selectedCatalogItems,
} from '../catalog/catalog';
import { channelConfig } from '../channels/config';
import { splitInstagramText } from '../channels/instagram';
import { currentReply, replyHistory, type Delivery } from '../channels/reply-context';
import { arrayBufferToBase64 } from '../channels/whatsapp';
import {
  lastMeetingOffer,
  recordReplyOptOut,
  replyKey,
  type InboundRow,
  type MeetingOffer,
  type ReplyRun,
} from '../channels/whatsapp-replies-repo';
import {
  confirmUpcomingAppointmentForContact,
  createAppointment,
  findNextMeetingSlot,
  getUpcomingAppointments,
  listProfessionals,
} from '../db';
import {
  ruleMeeting,
  meetingAllowsProfessional,
  resolveAttendance,
  type ResolvedRule,
} from '../rules/contract';
import type { ImageAttachment } from '../shared/claude';
import { validLocalDate } from '../shared/dates';
import type { ChannelReplyJob, Env, ProfessionalRecord, Tenant } from '../shared/types';
import { prepareVoice } from '../shared/voice';
import { runAttendanceEngine, type AttendanceRuntime, type MeetingProposalOutcome } from './engine';
import { shouldUseVoiceReply } from './voice-decision';

const UNSUPPORTED_MESSAGE =
  'Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida?';
const SCHEDULING_UNAVAILABLE = 'A equipe pode ajudar com horários e disponibilidade por aqui.';
const WAIT_FOR_TEAM = 'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';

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
  const config = tenantConfig(tenant);
  const offer = selectedCatalogItems(config, rule)?.[0];
  if (!offer?.duration) return { ok: false, message: SCHEDULING_UNAVAILABLE };

  const eligible = (await listProfessionals(env.DB, tenant.id, true)).filter(
    (pro) =>
      meetingAllowsProfessional(meeting, pro.id) &&
      professionalOffersService(pro, config, offer.id),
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

export async function generateReplyDelivery(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  tenant: Tenant,
  rule: ResolvedRule | null,
  rows: InboundRow[],
  expected: string,
  returningCustomer = false,
): Promise<Delivery | null> {
  const channel = job.channel ?? 'whatsapp';
  const config = tenantConfig(tenant);
  const access = commercialAccess(tenant);
  const allowCatalogActions = channelConfig(config, channel).allow_catalog_actions === true;
  const canBookCatalog = Boolean(
    access.modules.agenda &&
      tenant.agenda_ready_at &&
      tenant.schedule_mode &&
      tenant.schedule_mode !== 'request',
  );
  const attendance = resolveAttendance(rule, access.modules.agenda);
  const canBookAny = attendance.canSchedule || (allowCatalogActions && canBookCatalog);

  let image: ImageAttachment | undefined;
  const newestImage = rows.filter((row) => row.media_type === 'image' && row.media_key).at(-1);
  if (env.MEDIA_BUCKET && newestImage?.media_key) {
    const object = await env.MEDIA_BUCKET.get(newestImage.media_key);
    if (object) {
      const quota = await reservePlanUsage(env, tenant, 'images', replyKey(job));
      if (quota === 'pending' || quota === 'reserved') {
        image = {
          base64Data: arrayBufferToBase64(await object.arrayBuffer()),
          mimeType: newestImage.media_mime || 'image/jpeg',
        };
      }
    }
  }

  const usefulText = rows.some(
    (row) =>
      row.body?.trim() &&
      !['[Mensagem de áudio recebida]', '[Imagem recebida]'].includes(row.body.trim()),
  );
  if (!image && !usefulText) {
    return formatDelivery(env, job, tenant, rule, rows, expected, { reply: UNSUPPORTED_MESSAGE });
  }

  const history = await replyHistory(env, job, rows);
  const [appointments, professionals] = canBookAny
    ? await Promise.all([
        getUpcomingAppointments(env.DB, tenant.id),
        listProfessionals(env.DB, tenant.id, true),
      ])
    : [[], []];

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

  let engineResult: Awaited<ReturnType<typeof runAttendanceEngine>> | undefined;
  try {
    const runtime: AttendanceRuntime = {
      beforeModel: async () => Boolean(await currentReply(env, job, run, expected)),
      beforeAction: async () => Boolean(await currentReply(env, job, run, expected)),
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
        const context = await currentReply(env, job, run, expected);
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
            professionalOffersService(pro, config, offer.id),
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
        const contactWaId = job.channel === 'instagram' ? null : job.from;

        const created = await createAppointment(
          env.DB,
          tenant.id,
          contactWaId,
          customerName || context.conversation.contact_name || 'Contato',
          offer.name,
          finalScheduledAt,
          'agendado',
          notes ||
            (channel === 'instagram' ? 'Agendado via IA Instagram' : 'Agendado via IA WhatsApp'),
          offer.duration!,
          professional.id,
          professional.name,
          'IA',
          phoneId,
          source,
          {
            id: offer.id,
            config: tenant.bot_config,
            scope: professional.catalog_scope_json ?? null,
            legacy: professional.procedures_json,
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

        const formattedTime = formatBookingTime(finalScheduledAt);
        return {
          ok: true,
          scheduledAt: finalScheduledAt,
          formattedTime,
          professionalName: professional.name,
          message: isMeeting
            ? `Reunião agendada para ${formattedTime} com ${professional.name}.`
            : `Horário reservado para ${offer.name} em ${formattedTime}.`,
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
        if (channel !== 'instagram' && optOut === true) {
          await recordReplyOptOut(env.DB, job, run);
        }
      },
    };

    engineResult = await runAttendanceEngine({
      env,
      mode: 'production',
      channel,
      config,
      rule,
      modules: access.modules,
      allowCatalogActions,
      canBookCatalog,
      scheduleMode: tenant.schedule_mode,
      returningCustomer,
      nowBrasiliaStr: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      existingAppointments: appointments.map((item) => ({
        scheduled_at: item.scheduled_at,
        duration: item.duration || '30 min',
        professional_id: item.professional_id,
        professional_name: item.professional_name,
      })),
      professionals,
      history,
      attachment: image,
      runtime,
    });
  } finally {
    if (image) {
      await finishPlanUsage(env, tenant.id, 'images', replyKey(job), !engineResult);
    }
  }

  if (!engineResult) return null;
  if (!(await currentReply(env, job, run, expected))) return null;

  return formatDelivery(env, job, tenant, rule, rows, expected, engineResult);
}

async function formatDelivery(
  env: Env,
  job: ChannelReplyJob,
  tenant: Tenant,
  rule: ResolvedRule | null,
  rows: InboundRow[],
  expected: string,
  result: {
    reply: string;
    followUpLink?: string;
    handoff?: string;
    supportHandoff?: true;
    catalogAction?: true;
    meetingOffer?: MeetingOffer;
    tags?: string[];
  },
): Promise<Delivery> {
  const access = commercialAccess(tenant);
  const format = resolveAttendance(rule, access.modules.agenda);
  const text = result.reply.trim().slice(0, 4000) || WAIT_FOR_TEAM;
  const followUpLink = result.followUpLink;

  let voiceKey: string | undefined;
  const shouldUseVoice =
    format.voice_replies &&
    (typeof format.voice_reply_percentage === 'number'
      ? await shouldUseVoiceReply(replyKey(job), format.voice_reply_percentage)
      : rows.some((row) => row.body?.startsWith('[Áudio transcrito]:')));
  if (job.channel !== 'instagram' && !followUpLink && shouldUseVoice) {
    try {
      voiceKey = (await prepareVoice(env, tenant, replyKey(job), text, format.voice_id))?.key;
    } catch {
      console.warn('[VOICE_UNAVAILABLE]', { tenantId: tenant.id });
    }
  }

  const paragraphs =
    format.split_messages && !voiceKey
      ? text
          .split(/\r?\n(?:[ \t]*\r?\n)+/)
          .map((part) => part.trim())
          .filter(Boolean)
      : [text];
  const parts =
    paragraphs.length <= 3
      ? paragraphs
      : [...paragraphs.slice(0, 2), paragraphs.slice(2).join('\n\n')];

  if (job.channel === 'instagram') {
    const instagramParts = parts.flatMap(splitInstagramText);
    if (followUpLink) instagramParts.push(followUpLink);
    return {
      signature: expected,
      text,
      parts: instagramParts,
      handoff: result.handoff,
      supportHandoff: result.supportHandoff,
      catalogReply: result.catalogAction,
      tags: result.tags,
      meetingOffer: result.meetingOffer,
    };
  }

  if (followUpLink) {
    const last = parts.length - 1;
    parts[last] =
      parts[last].slice(0, 4000 - followUpLink.length - 2).trim() + '\n\n' + followUpLink;
  }

  return {
    signature: expected,
    text,
    parts,
    voiceKey,
    handoff: result.handoff,
    supportHandoff: result.supportHandoff,
    catalogReply: result.catalogAction,
    tags: result.tags,
    meetingOffer: result.meetingOffer,
  };
}
