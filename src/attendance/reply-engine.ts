import { commercialAccess, tenantConfig } from '../account/access';
import { recordPaymentClaim } from '../crm';
import { finishPlanUsage, planUsage, reservePlanUsage } from '../billing/plans';
import {
  formatBookingTime,
  futureCatalogSlot,
  professionalOffersService,
  selectedCatalogItems,
} from '../catalog/catalog';
import { channelConfig } from '../channels';
import { instagramMediaLimit } from '../channels';
import { currentReply, replyHistory, type Delivery } from '../channels';
import { arrayBufferToBase64 } from '../channels';
import {
  lastMeetingOffer,
  pendingReplyImages,
  recordReplyOptOut,
  replyKey,
  type InboundRow,
  type MeetingOffer,
  type ReplyRun,
} from '../channels';
import {
  confirmUpcomingAppointmentForContact,
  createAppointment,
  findNextMeetingSlot,
  getUpcomingAppointments,
  getAppointmentById,
  listProfessionals,
} from '../db';
import {
  ruleMeeting,
  meetingAllowsProfessional,
  resolveAttendance,
  type ResolvedRule,
} from '../rules/contract';
import { ClaudeRequestError, normalizeVisionMime, type ImageAttachment } from '../shared/claude';
import { validLocalDate } from '../shared/dates';
import type { ChannelReplyJob, Env, ProfessionalRecord, Tenant } from '../shared/types';
import { prepareVoice } from '../shared/voice';
import { runAttendanceEngine, type AttendanceRuntime, type MeetingProposalOutcome } from './engine';
import { EMPTY_REPLY_MESSAGE, WAIT_FOR_TEAM } from './text';
import { hasReplyUrl, splitReplyText, whatsappReplyLimit } from './reply-parts';
import { finishClaudeExecution, reserveClaudeExecution } from './circuit-repo';
import { readQualification, saveQualification } from './qualification-repo';
import { conversationVoice, returningCustomerProfile } from './conversation-context-repo';
import { logInfo, logWarn } from '../shared/log';

const UNSUPPORTED_MESSAGE =
  'Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida?';
const AUDIO_UNAVAILABLE_MESSAGE =
  'Não consegui entender seu áudio. Pode me enviar sua dúvida por escrito?';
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

async function prepareReplyImages(
  env: Env,
  job: ChannelReplyJob,
  tenant: Tenant,
  rows: InboundRow[],
  reservedKeys: string[],
) {
  const received = rows.reduce(
    (count, row) =>
      count +
      Math.max(
        row.inbound_image_count,
        Number(row.body === '[Imagem recebida]' || row.media_type === 'image'),
      ),
    0,
  );
  const images: ImageAttachment[] = [];
  if (!received) return { images, received };
  const candidates = await pendingReplyImages(env.DB, job);
  const maxBytes = instagramMediaLimit('image');
  for (const candidate of candidates) {
    if (!env.MEDIA_BUCKET || images.length === 3) break;
    let bytes: ArrayBuffer;
    let mimeType: string;
    try {
      const stored = await env.MEDIA_BUCKET.get(candidate.media_key);
      if (!stored || stored.size > maxBytes) continue;
      const mime = normalizeVisionMime(
        candidate.media_mime || stored.httpMetadata?.contentType || 'image/jpeg',
      );
      if (!mime) continue;
      mimeType = mime;
      bytes = await stored.arrayBuffer();
    } catch (error) {
      logWarn('REPLY_IMAGE_UNAVAILABLE', {
        tenant_id: tenant.id,
        conversation_id: job.conversationId,
        channel: job.channel ?? 'whatsapp',
        error,
        details: { message_id: candidate.message_id },
      });
      continue;
    }
    if (!bytes.byteLength || bytes.byteLength > maxBytes) continue;
    const key = `${replyKey(job)}:image:${candidate.message_id}:${candidate.position}`;
    const quota = await reservePlanUsage(env, tenant, 'images', key);
    if (quota === 'limit' || quota === 'workspace_limit') continue;
    if (quota !== 'replay') reservedKeys.push(key);
    images.push({ mimeType, base64Data: arrayBufferToBase64(bytes) });
  }
  return { images: images.reverse(), received: Math.max(received, candidates.length) };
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
  retriesExhausted = true,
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

  const usefulText = rows
    .map((row) => row.body?.trim())
    .filter((body) => body && !['[Mensagem de áudio recebida]', '[Imagem recebida]'].includes(body))
    .join('\n\n');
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

  const execution = await reserveClaudeExecution(env.DB, tenant.id);
  const unavailable =
    'O atendimento automático está temporariamente indisponível. Você pode mandar sua mensagem por aqui e tentar novamente mais tarde.';
  if (!execution) {
    logInfo('ATTENDANCE_CLAUDE_CIRCUIT_FALLBACK', {
      tenant_id: tenant.id,
      conversation_id: job.conversationId,
      channel,
    });
    return { signature: expected, text: unavailable, parts: [unavailable], staticFallback: true };
  }
  let outcome: 'success' | 'failure' | 'neutral' = 'neutral';
  let engineResult: Awaited<ReturnType<typeof runAttendanceEngine>> | undefined;
  const imageUsageKeys: string[] = [];
  let imageNotice = '';
  try {
    const { images, received } = await prepareReplyImages(env, job, tenant, rows, imageUsageKeys);
    if (received > images.length) {
      imageNotice = images.length
        ? `Consegui analisar ${images.length} de ${received} fotos. Você pode descrever as demais por escrito.`
        : 'Não consegui analisar as fotos. Pode descrevê-las por escrito?';
    }
    if (!images.length && !usefulText) {
      const text =
        imageNotice || (rows.some((row) => row.audio_unavailable) ? AUDIO_UNAVAILABLE_MESSAGE : '');
      if (text) return { signature: expected, text, parts: [text] };
      return formatDelivery(env, job, run, tenant, rule, rows, expected, {
        reply: UNSUPPORTED_MESSAGE,
      });
    }

    const qualify = rule?.objective_type === 'qualify_handoff';
    const currentText = qualify
      ? rows.flatMap((row) => (row.body ? [`[Mensagem ${row.id}] ${row.body}`] : [])).join('\n\n')
      : usefulText;
    const history = await replyHistory(env, job, rows[0].id, currentText, qualify);
    const progress = qualify
      ? await readQualification(env.DB, tenant.id, job.conversationId, rule)
      : null;
    const [appointments, professionals] = canBookAny
      ? await Promise.all([
          getUpcomingAppointments(env.DB, tenant.id),
          listProfessionals(env.DB, tenant.id, true),
        ])
      : [[], []];
    const runtime: AttendanceRuntime = {
      qualification:
        qualify && progress
          ? {
              answered: progress.results.map((evidence) => evidence.question_id),
              save: (evidence) => saveQualification(env.DB, job, rule, evidence),
            }
          : undefined,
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
        return {
          ok: true,
          scheduledAt: booking.scheduled_at,
          formattedTime,
          professionalName: booking.professional_name ?? undefined,
          message: `📅 ${booking.procedure} · ${formattedTime} · com ${booking.professional_name}`,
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

      recordPaymentClaim: (claim) =>
        recordPaymentClaim(env.DB, {
          tenantId: tenant.id,
          conversationId: job.conversationId,
          productId: claim.productId,
          productName: claim.productName,
          valueCents: claim.valueCents,
        }),
    };

    try {
      engineResult = await runAttendanceEngine({
        env,
        mode: 'production',
        tenantId: tenant.id,
        channel,
        config,
        rule,
        modules: access.modules,
        allowCatalogActions,
        canBookCatalog,
        scheduleMode: tenant.schedule_mode,
        returningCustomer,
        customerProfile: returningCustomer
          ? await returningCustomerProfile(env.DB, tenant.id, job.conversationId)
          : undefined,
        nowBrasiliaStr: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
        existingAppointments: appointments.map((item) => ({
          scheduled_at: item.scheduled_at,
          duration: item.duration || '30 min',
          professional_id: item.professional_id,
          professional_name: item.professional_name,
        })),
        professionals,
        history,
        contactMessage: usefulText,
        attachments: images,
        runtime,
      });
      if (engineResult) outcome = 'success';
    } catch (error) {
      if (!(error instanceof ClaudeRequestError) || (!retriesExhausted && !execution.probe))
        throw error;
      outcome = 'failure';
      return { signature: expected, text: unavailable, parts: [unavailable], staticFallback: true };
    }
  } finally {
    await Promise.all([
      finishClaudeExecution(env.DB, tenant.id, execution.probe, outcome),
      ...imageUsageKeys.map((key) => finishPlanUsage(env, tenant.id, 'images', key, !engineResult)),
    ]);
  }

  if (!engineResult) return null;
  if (!(await currentReply(env, job, run, expected))) return null;

  if (imageNotice) engineResult.reply += '\n\n' + imageNotice;
  return formatDelivery(env, job, run, tenant, rule, rows, expected, engineResult);
}

function voiceFallbackLog(
  tenantId: string,
  job: ChannelReplyJob,
  reason: 'voice_unavailable' | 'synthesis_error' | 'rule_disabled',
  error?: unknown,
) {
  logInfo('ATTENDANCE_VOICE_TEXT_FALLBACK', {
    tenant_id: tenantId,
    conversation_id: job.conversationId,
    channel: job.channel ?? 'whatsapp',
    error,
    details: { reason },
  });
}

async function formatDelivery(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  tenant: Tenant,
  rule: ResolvedRule | null,
  rows: InboundRow[],
  expected: string,
  result: {
    reply: string;
    forceText?: boolean;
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
  const text = result.reply.trim() || (result.handoff ? WAIT_FOR_TEAM : EMPTY_REPLY_MESSAGE);
  const followUpLink = result.followUpLink;
  const instagram = job.channel === 'instagram';

  let voiceKey: string | undefined;
  const preference = instagram
    ? null
    : await conversationVoice(env.DB, job, run, async () => {
        const voice = format.voice_id || env.ELEVENLABS_VOICE_ID;
        if (
          format.voice_replies &&
          voice &&
          (rows[0].media_type === 'audio' || rows[0].body?.startsWith('[Áudio transcrito]:')) &&
          (await planUsage(env, tenant)).available.voice !== 0
        )
          return 'voice:' + voice;
        return 'text';
      });
  if (
    !instagram &&
    !result.forceText &&
    !followUpLink &&
    !hasReplyUrl(text) &&
    text.length <= whatsappReplyLimit &&
    format.voice_replies &&
    preference?.startsWith('voice:')
  ) {
    try {
      voiceKey = (await prepareVoice(env, tenant, replyKey(job), text, preference.slice(6)))?.key;
      if (!voiceKey) voiceFallbackLog(tenant.id, job, 'voice_unavailable');
    } catch (error) {
      voiceFallbackLog(tenant.id, job, 'synthesis_error', error);
    }
  } else if (!format.voice_replies && preference?.startsWith('voice:')) {
    voiceFallbackLog(tenant.id, job, 'rule_disabled');
  }

  const paragraphs =
    format.split_messages && !voiceKey
      ? text
          .split(/\r?\n(?:[ \t]*\r?\n)+/)
          .map((part) => part.trim())
          .filter(Boolean)
      : [text];
  const groups =
    paragraphs.length <= 3
      ? paragraphs
      : [...paragraphs.slice(0, 2), paragraphs.slice(2).join('\n\n')];

  if (followUpLink) {
    if (instagram) groups.push(followUpLink);
    else groups[groups.length - 1] += '\n\n' + followUpLink;
  }
  const parts = groups.flatMap((part) => splitReplyText(part, instagram));

  return {
    signature: expected,
    text: parts.join('\n\n'),
    parts,
    voiceKey,
    handoff: result.handoff,
    supportHandoff: result.supportHandoff,
    catalogReply: result.catalogAction,
    tags: result.tags,
    meetingOffer: result.meetingOffer,
  };
}
