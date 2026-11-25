import { attendanceCatalog, bookableCatalogServices, catalogCheckoutReply, catalogName, professionalOffersService, selectedCatalogItems, serviceIds } from './catalog';
import { resolveAttendance, funnelMeeting, funnelWhatsAppLink, meetingAllowsProfessional, type ResolvedFunnel } from './funnel-contract';
import { validLocalDate } from './dates';
import { funnelReference, loadChannelFunnel } from './repositories/funnels';
import { attendanceAction, hasQualifiedLead } from './attendance-actions';
import { classifyAttendanceIntent, clarifyAttendance, funnelForAttendanceIntent, type AttendanceIntent } from './attendance-intent';
import { assistFromCatalog, catalogBookingService, catalogBookingTime, catalogSupportReason, catalogTeamNextStep,
  futureCatalogSlot, type CatalogBooking } from './attendance-catalog';
import { channelConfig } from './channel-config';
import { observeWhatsAppSend, recordWhatsAppHealth } from './whatsapp-health';
import { commercialAccess, tenantConfig } from './access';
import { reservePlanUsage, finishPlanUsage, effectivePlan, graceUntil } from './plans';
import { audioSeconds } from './audio-duration';
import { prepareVoice } from './voice';
import type { ChannelInboundJob, ChannelReplyJob, Env, InstagramInboundJob, ProfessionalRecord, QueueJob, Tenant } from './types';
import { arrayBufferToBase64, WhatsAppSendError } from './whatsapp';
import { instagramTransport, whatsappTransport } from './channel-transport';
import { getInstagramContact, InstagramSendError, instagramWindowMs, splitInstagramText } from './instagram';
import { connectedInstagramForConversation, instagramConnectionMatches, invalidateInstagramCredential } from './repositories/instagram-accounts';
import { askClaude, type ChatTurn, type ImageAttachment } from './claude';
import { buildSystemPromptParts } from './prompt';
import { getTenantById, getTenantByPhoneNumberId, isConfiguredPhoneNumberId, createAppointment,
  findNextMeetingSlot, getUpcomingAppointments, confirmUpcomingAppointmentForContact, listProfessionals } from './db';
import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from './auth';
import { mimeToExtension } from './media';
import { channelAccountExternalId, conversationForTenant, ensureConversation, ensureInstagramConversation,
  lastInstagramInboundMs, setInstagramContact, type StoredMedia } from './repositories/channel-conversations';
import { beginReplyPart, claimMedia, claimReply, completeMedia, confirmReplyPart, releaseMedia, recordReplyOptOut,
  finishReply, pendingReplyMessages, recordInstagramInbound, recordWhatsAppInbound, releaseCanceledReplyUsage, replyKey, retryReply, saveReplyDelivery,
  lastMeetingOffer, type InboundRow, type MeetingOffer, type ReplyRun } from './repositories/whatsapp-replies';

const { downloadMedia, sendText, sendAudio } = whatsappTransport;
const unsupportedMessage = 'Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida?';
const waitForTeam = 'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';
const schedulingUnavailable = 'A equipe pode ajudar com horários e disponibilidade por aqui.';
const continueQualification = 'Para seguir com o atendimento, preciso entender melhor o que você está buscando. Pode me contar um pouco mais?';

type Delivery = {
  signature: string;
  text: string;
  intent?: AttendanceIntent;
  parts?: string[];
  voiceKey?: string;
  handoff?: string;
  supportHandoff?: true;
  catalogReply?: true;
  catalogBooking?: CatalogBooking;
  meetingOffer?: MeetingOffer;
  tags?: string[];
};

export class DeferredWhatsAppReply extends Error {
  constructor(readonly delaySeconds: number) {
    super('Processamento da mensagem adiado.');
  }
}

function signature(tenant: Tenant, channel: ChannelReplyJob['channel'], funnel: ResolvedFunnel | null) {
  const { channels, ...business } = tenantConfig(tenant);
  const config = { ...business, channels: { [channel ?? 'whatsapp']: channels?.[channel ?? 'whatsapp'] } };
  return JSON.stringify([config, funnelReference(funnel), tenant.modules_json, tenant.schedule_mode,
    effectivePlan(tenant), tenant.plan_offer_id, graceUntil(tenant)]);
}

export async function processJob(job: QueueJob, env: Env, attempt = 1): Promise<void> {
  if ('kind' in job) return processReply(env, job, attempt);
  return ingest(env, job, attempt);
}

async function ingest(env: Env, job: ChannelInboundJob, attempt: number) {
  const instagram = job.channel === 'instagram';
  const channel = job.channel ?? 'whatsapp';
  const tenant = instagram ? await getTenantById(env.DB,job.tenantId) : await getTenantByPhoneNumberId(env.DB,job.phoneNumberId);
  if (!tenant || tenant.active !== 1 || (!instagram && !isConfiguredPhoneNumberId(tenant.phone_number_id))) return;
  const account = instagram ? await connectedInstagramForConversation(env.DB,job.tenantId,job.channelAccountId) : null;
  if (instagram && !instagramConnectionMatches(account,job,job.externalAccountId)) return;
  const conversation = instagram ? await ensureInstagramConversation(env.DB,job)
    : await ensureConversation(env.DB,tenant.id,channel,job.phoneNumberId,job.from,job.contactName);
  if (!conversation) return;
  if (instagram && account && !conversation.contact_name) {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc,env);
    const contact = token ? await getInstagramContact(token,job.externalContactId) : null;
    await setInstagramContact(env.DB,conversation,contact?.name ?? null,contact?.username ?? null);
  }

  const config = tenantConfig(tenant);
  const funnel = await loadChannelFunnel(env.DB, tenant.id, config, channel);
  const access = commercialAccess(tenant, Date.now(), channel, account, funnel);
  const delay = resolveAttendance(funnel, access.modules.agenda).response_delay_seconds;
  const type = instagram ? job.attachments[0]?.type : job.type;
  const body = job.text?.trim() || (type === 'audio' || type === 'voice' ? '[Mensagem de áudio recebida]' : type === 'image' ? '[Imagem recebida]' : null);
  const scheduledFor = Date.now() + delay * 1000;
  const message = instagram
    ? await recordInstagramInbound(env.DB,conversation,job,body,scheduledFor,
      access.can_operate && Date.now() - job.timestampMs < instagramWindowMs, account?.ai_version ?? 0)
    : await recordWhatsAppInbound(env.DB,conversation,job,body,scheduledFor,access.can_operate,tenant.whatsapp_ai_version ?? 0);
  if (!message) return;
  if (!instagram && tenant.wa_health_status === 'unknown') await recordWhatsAppHealth(env,tenant,'inbound');

  if (!message.media_prepared) {
    const lease = await claimMedia(env.DB,message.id);
    if (!lease) throw new DeferredWhatsAppReply(15);
    try {
      await completeMedia(env.DB,message.id,lease,await prepareInboundMedia(env,tenant,job,message.id,body));
    } catch (error) {
      await releaseMedia(env.DB,message.id,lease);
      throw error;
    }
  }

  const latest = await conversationForTenant(env.DB,tenant.id,channel,conversation.id);
  if (message.status !== 'received' || latest?.last_inbound_msg_id !== message.id || latest.reply_scheduled_for == null) return;
  const source = { kind: 'reply' as const, tenantId: tenant.id, conversationId: conversation.id, triggerMessageId: message.id };
  const reply: ChannelReplyJob = instagram ? {
    ...source, channel: 'instagram', externalAccountId: job.externalAccountId, externalContactId: job.externalContactId,
    channelAccountId: job.channelAccountId, connectionVersion: job.connectionVersion,
  } : { ...source, channel: 'whatsapp', phoneNumberId: job.phoneNumberId, from: job.from, contactName: job.contactName };
  const remaining = Math.max(0,Math.ceil((latest.reply_scheduled_for - Date.now()) / 1000));
  if (delay === 0 && remaining === 0) await processReply(env,reply,attempt);
  else await env.INBOX.send(reply,{ delaySeconds: remaining });
}

async function transcribeAudio(env: Env, tenant: Tenant, key: string, messageId: number,
  media: { bytes: ArrayBuffer; mimeType: string }) {
  if (!env.AI) return '';
  try {
    const duration = audioSeconds(media.bytes,media.mimeType);
    const quota = duration === null ? 'limit' : await reservePlanUsage(env,tenant,'transcription',key,duration);
    if (quota !== 'pending' && quota !== 'reserved') return '';
    let transcript = '';
    try {
      const result = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: arrayBufferToBase64(media.bytes), language: 'pt', vad_filter: true,
      }) as { text?: string };
      transcript = result.text?.trim() || '';
      return transcript;
    } finally {
      await finishPlanUsage(env,tenant.id,'transcription',key,!transcript);
    }
  } catch {
    console.warn('[WHISPER_ERR]',{ tenantId: tenant.id,messageId });
    return '';
  }
}

async function prepareInstagramMedia(env: Env, tenant: Tenant, job: InstagramInboundJob, messageId: number, body: string | null) {
  const files: StoredMedia[] = [];
  const transcripts: string[] = [];
  const month = new Date(Math.min(job.timestampMs,Date.now())).toISOString().slice(0,7);
  for (const [position, attachment] of job.attachments.entries()) {
    try {
      const media = await instagramTransport.downloadMedia(attachment);
      if (env.MEDIA_BUCKET) {
        const key = `tenants/${tenant.id}/${month}/ig-in-${messageId}-${position}.${mimeToExtension(media.mimeType)}`;
        await env.MEDIA_BUCKET.put(key,media.bytes,{ httpMetadata: { contentType: media.mimeType } });
        files.push({ key,mime:media.mimeType,type:attachment.type,position });
      }
      if (attachment.type === 'audio') {
        const transcript = await transcribeAudio(env,tenant,`instagram:${job.channelAccountId}:${job.externalMessageId}:${position}`,messageId,media);
        if (transcript) transcripts.push('[Áudio transcrito]: ' + transcript);
      }
    } catch {
      console.warn('[INSTAGRAM_MEDIA_UNAVAILABLE]',{ tenantId:tenant.id,messageId,position });
    }
  }

  const primaryIndex = files.findIndex(file => file.type === 'image');
  const [primary] = files.splice(Math.max(primaryIndex,0),1);
  return { ...primary, body: [job.text?.trim(),...transcripts].filter(Boolean).join('\n\n') || body, extras: files };
}

async function prepareInboundMedia(env: Env, tenant: Tenant, job: ChannelInboundJob, messageId: number, body: string | null) {
  if (job.channel === 'instagram') return prepareInstagramMedia(env,tenant,job,messageId,body);
  const audio = job.type === 'audio' || job.type === 'voice';
  const image = job.type === 'image';
  const token = await resolveTenantAccessToken(tenant,env);
  if ((!audio && !image) || !job.mediaId || !token) return { body };

  try {
    const media = await downloadMedia(env,token,job.mediaId,(image ? 5 : 10) * 1024 * 1024);
    const key = env.MEDIA_BUCKET
      ? `tenants/${tenant.id}/${new Date().toISOString().slice(0,7)}/in-${messageId}.${mimeToExtension(media.mimeType)}`
      : undefined;
    if (key) await env.MEDIA_BUCKET!.put(key,media.bytes,{ httpMetadata: { contentType: media.mimeType } });
    const transcript = audio ? await transcribeAudio(env,tenant,job.waMessageId,messageId,media) : '';
    return { body: transcript ? '[Áudio transcrito]: ' + transcript : body, key, mime: media.mimeType, type: audio ? 'audio' : 'image' };
  } catch {
    console.warn('[WHATSAPP_MEDIA_UNAVAILABLE]',{ tenantId:tenant.id,messageId });
    return { body };
  }
}

async function getReplyContext(env: Env, job: ChannelReplyJob) {
  const channel = job.channel ?? 'whatsapp';
  const [conversation,tenant] = await Promise.all([
    conversationForTenant(env.DB,job.tenantId,channel,job.conversationId), getTenantById(env.DB,job.tenantId),
  ]);
  const contactId = job.channel === 'instagram' ? job.externalContactId : job.from;
  if (!conversation || !tenant || conversation.external_contact_id !== contactId) return null;
  const funnel = await loadChannelFunnel(env.DB, tenant.id, tenantConfig(tenant), channel);
  if (job.channel === 'instagram') {
    const account = await connectedInstagramForConversation(env.DB,job.tenantId,conversation.channel_account_id);
    if (!instagramConnectionMatches(account,job,job.externalAccountId)) return null;
    return { conversation, tenant, account, funnel };
  }
  const accountId = await channelAccountExternalId(env.DB,job.tenantId,conversation.channel_account_id);
  if (accountId !== job.phoneNumberId) return null;
  return { conversation, tenant, account: null, funnel };
}

async function currentReply(env: Env, job: ChannelReplyJob, run: ReplyRun, expected: string) {
  const context = await getReplyContext(env,job);
  if (!context || (job.channel !== 'instagram' && context.tenant.phone_number_id !== job.phoneNumberId)
    || context.conversation.last_inbound_msg_id !== job.triggerMessageId
    || context.conversation.reply_epoch !== run.reply_epoch || context.conversation.reply_scheduled_for == null
    || context.conversation.ai_paused
    || !commercialAccess(context.tenant,Date.now(),job.channel ?? 'whatsapp',context.account,context.funnel).can_operate) return null;
  if (job.channel === 'instagram' && Date.now() - await lastInstagramInboundMs(env.DB,job.conversationId,job.tenantId) >= instagramWindowMs) return null;
  if (signature(context.tenant,job.channel,context.funnel) !== expected) {
    throw new Error('REPLY_CONFIGURATION_CHANGED');
  }
  return context;
}

async function replyHistory(env: Env, job: ChannelReplyJob, rows: InboundRow[]) {
  const { results } = await env.DB.prepare(`SELECT body,direction FROM messages WHERE tenant_id=?1 AND conversation_id=?2
    AND id<?3 AND body IS NOT NULL ORDER BY id DESC LIMIT 20`)
    .bind(job.tenantId, job.conversationId, rows[0].id).all<{ body: string; direction: 'in' | 'out' }>();
  const history: ChatTurn[] = results.reverse().map(message => ({
    role: message.direction === 'in' ? 'user' : 'assistant', content: message.body,
  }));
  while (history.length && history[0].role !== 'user') history.shift();
  // Keep all messages in the new turn even when the earlier history hit its limit.
  history.push({ role: 'user', content: rows.map(row => row.body).filter(Boolean).join('\n\n') || '[Mídia recebida]' });
  return history;
}

async function draftReply(env: Env, job: ChannelReplyJob, tenant: Tenant, selectedFunnel: ResolvedFunnel | null, rows: InboundRow[], run: ReplyRun, expected: string): Promise<Delivery | null> {
  const config = tenantConfig(tenant), access = commercialAccess(tenant);
  let image: ImageAttachment | undefined;
  const newestImage = rows.filter(row => row.media_type === 'image' && row.media_key).at(-1);
  if (env.MEDIA_BUCKET && newestImage?.media_key) {
    const object = await env.MEDIA_BUCKET.get(newestImage.media_key);
    if (object) {
      const quota = await reservePlanUsage(env, tenant, 'images', replyKey(job));
      if (quota === 'pending' || quota === 'reserved') {
        image = { base64Data: arrayBufferToBase64(await object.arrayBuffer()), mimeType: newestImage.media_mime || 'image/jpeg' };
      }
    }
  }
  const usefulText = rows.some(row => row.body?.trim() && !['[Mensagem de áudio recebida]', '[Imagem recebida]'].includes(row.body.trim()));
  if (!image && !usefulText) return { signature: expected, text: unsupportedMessage, intent: 'clarify' };

  const history = await replyHistory(env, job, rows);
  if (!await currentReply(env, job, run, expected)) return null;
  const { intent, catalog: request } = await classifyAttendanceIntent(history,
    (instructions, recent) => askClaude(env, instructions, recent, image, undefined, job.channel));
  const alternative = assistFromCatalog({
    config, funnel: selectedFunnel, intent, request, history,
    allowActions: channelConfig(config, job.channel ?? 'whatsapp').allow_catalog_actions === true,
    canBook: Boolean(access.modules.agenda && tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request'),
  });
  if (alternative) {
    if (image) await finishPlanUsage(env, tenant.id, 'images', replyKey(job), false);
    if ('booking' in alternative) {
      return { signature: expected, text: '', intent, catalogReply: true, catalogBooking: alternative.booking };
    }
    return { signature: expected, text: alternative.text, intent, catalogReply: true,
      ...(alternative.handoff ? { handoff: catalogSupportReason, supportHandoff: true } : {}) };
  }
  if (intent === 'clarify') return { signature: expected, text: clarifyAttendance, intent };

  const funnel = funnelForAttendanceIntent(selectedFunnel, intent);
  const attendance = resolveAttendance(funnel, access.modules.agenda);
  const [appointments, professionals] = attendance.canSchedule ? await Promise.all([
    getUpcomingAppointments(env.DB, tenant.id), listProfessionals(env.DB, tenant.id, true),
  ]) : [[], []];
  const catalog = attendanceCatalog(config, funnel, professionals);
  const prompt = buildSystemPromptParts(catalog.config, {
    modules: access.modules,
    support: intent === 'support',
    funnel: catalog.funnel,
    agendaEnabled: access.modules.agenda,
    nowBrasiliaStr: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    existingAppointments: appointments.map(item => ({
      scheduled_at: item.scheduled_at, duration: item.duration || '30 min',
      professional_id: item.professional_id, professional_name: item.professional_name,
    })),
    professionals: catalog.professionals,
  }, job.channel ?? 'whatsapp');
  if (access.modules.crm || access.modules.followup) {
    prompt.dynamicContext += '\nSe a mensagem nova trouxer um pedido explícito de parar de receber mensagens, sinalize opt_out. ' +
      'Opcionalmente classifique o assunto comercial em até três tags curtas, sem nomes, telefone ou dados sensíveis. ' +
      'Use apenas metadados que você inferiu das mensagens novas. Ao final use <<<CRM: {"tags":["interesse"],"opt_out":false}>>>. Nunca exponha esses metadados na resposta.';
  }
  if (!await currentReply(env, job, run, expected)) return null;
  const text = await askClaude(env, prompt, history, image, undefined, job.channel);
  if (image) await finishPlanUsage(env, tenant.id, 'images', replyKey(job), !text);
  return { signature: expected, text: text || waitForTeam, intent };
}


function field(value: unknown, fallback = '', max = 160) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0,max) : fallback;
}

function findProfessional(professionals: ProfessionalRecord[], input: Record<string, unknown>, strict = false) {
  const name = field(input.professional_name).toLowerCase();
  return professionals.find(p => String(p.id) === String(input.professional_id))
    || professionals.find(p => name && p.name.toLowerCase() === name)
    || (!strict && professionals.length === 1 ? professionals[0] : undefined);
}

async function outsideHoursReply(env: Env, job: ChannelReplyJob, rows: InboundRow[], instruction: string) {
  const staticPrompt = 'Responda em português. O horário pedido está fora do expediente. Avise que o horário não foi reservado. '
    + 'Use a orientação do negócio para informar o que o contato deve esperar. Não prometa reserva, não sugira outro horário e não adicione ações ou links.';
  const text = await askClaude(env, { staticPrompt, dynamicContext: 'Orientação do negócio: ' + instruction },
    await replyHistory(env, job, rows), undefined, undefined, job.channel);
  const reply = text?.trim();
  return reply && !reply.includes('<<<') ? reply : 'Esse horário está fora do expediente do especialista. A equipe pode orientar você.';
}

async function proposeMeeting(env: Env, tenant: Tenant, funnel: ResolvedFunnel, row: InboundRow, preferred: unknown, previous: MeetingOffer | null) {
  const meeting = funnelMeeting(funnel);
  const proactive = meeting?.scheduling_policy === 'earliest_available';
  if (!proactive && !validLocalDate(preferred)) return { text: 'Qual dia e horário você prefere para a reunião?' };
  const config = tenantConfig(tenant);
  const offer = selectedCatalogItems(config, funnel)?.[0];
  if (!offer?.duration) return { text: schedulingUnavailable };
  const eligible = (await listProfessionals(env.DB, tenant.id, true)).filter(pro =>
    meetingAllowsProfessional(meeting, pro.id) && professionalOffersService(pro, config, offer.id));
  const now = Date.now();
  const received = Date.parse(row.provider_received_at ?? (row.created_at.includes(' ') ? row.created_at.replace(' ', 'T') + 'Z' : row.created_at));
  const agreedAt = proactive ? previous?.agreedAt ?? (Number.isFinite(received) ? Math.min(now, received) : now) : undefined;
  const requestedAt = validLocalDate(preferred) && (!proactive || previous)
    ? Date.parse(preferred.replace(' ', 'T') + ':00-03:00') : now;
  const earliest = Math.max(now, requestedAt, agreedAt === undefined ? now : agreedAt + 3 * 60 * 60_000);
  const next = await findNextMeetingSlot(env.DB, tenant.id, eligible, offer.duration, earliest);
  if (!next) return { text: 'Não encontrei disponibilidade nas próximas duas semanas a partir desse horário. Qual outro dia funciona para você?' };
  return {
    text: `Posso marcar a reunião para ${catalogBookingTime(next.scheduledAt)} com ${next.professional.name}. Esse horário funciona para você?`,
    meetingOffer: { funnelId: funnel.id, funnelVersion: funnel.updated_at, scheduledAt: next.scheduledAt,
      professionalId: next.professional.id, agreedAt },
  };
}

async function prepareDelivery(env: Env, job: ChannelReplyJob, run: ReplyRun, tenant: Tenant, selectedFunnel: ResolvedFunnel | null, draft: Delivery, rows: InboundRow[]) {
  const alternate = draft.catalogBooking;
  const funnel = alternate ? selectedFunnel : funnelForAttendanceIntent(selectedFunnel, draft.intent ?? 'funnel');
  const config = tenantConfig(tenant), access = commercialAccess(tenant);
  const attendance = resolveAttendance(funnel, access.modules.agenda);
  const format = resolveAttendance(selectedFunnel, access.modules.agenda);
  const transition = attendanceAction(draft.text, 'TRANSFERIR');
  const reason = draft.supportHandoff ? draft.handoff : attendance.canHandoff && draft.intent !== 'support' && hasQualifiedLead(funnel, transition)
    ? field(transition?.reason, '', 240).replace(/[\r\n]+/g, ' ') : '';
  const hasBookingTag = Boolean(alternate) || /<<<(?:AGENDAR|CONFIRMAR)\b/i.test(draft.text);
  const hasHandoffTag = /<<<TRANSFERIR\b/i.test(draft.text);
  const book = alternate ? { patient_name: alternate.customerName, scheduled_at: alternate.scheduledAt,
    professional_name: alternate.professionalName } as Record<string, unknown> : attendanceAction(draft.text, 'AGENDAR');
  const meeting = alternate ? null : funnelMeeting(funnel);
  const proposal = attendanceAction(draft.text, 'OFERECER_REUNIAO');
  const previousOffer = funnel && meeting?.scheduling_policy && (book || proposal)
    ? await lastMeetingOffer(env.DB, job, run.reply_epoch, funnel.id, funnel.updated_at) : null;
  const confirmedOffer = previousOffer && field(book?.scheduled_at).replace('T', ' ') === previousOffer.scheduledAt
    && futureCatalogSlot(previousOffer.scheduledAt) ? previousOffer : null;
  const confirm = attendanceAction(draft.text, 'CONFIRMAR');
  const crm = access.modules.crm || access.modules.followup ? attendanceAction(draft.text, 'CRM') : null;
  if (job.channel !== 'instagram' && crm?.opt_out === true) await recordReplyOptOut(env.DB,job,run);
  const tags = access.modules.crm && Array.isArray(crm?.tags) ? crm.tags.filter((tag): tag is string => typeof tag === 'string') : undefined;
  const whatsappLink = reason && !draft.supportHandoff ? funnelWhatsAppLink(funnel) : undefined;
  let followUpLink = whatsappLink ? 'Envie uma mensagem pelo WhatsApp para continuar o atendimento: ' + whatsappLink : undefined;
  let meetingOffer: MeetingOffer | undefined;
  let text = draft.text.replace(/<<<[\s\S]*?(?:>>>|$)/g, '').trim();
  if (reason) text ||= whatsappLink ? 'Você pode seguir com nossa equipe.' : waitForTeam;
  else if (hasHandoffTag) text = hasQualifiedLead(funnel, transition) ? 'A equipe pode ajudar com essa solicitação.' : continueQualification;
  else if (funnel && meeting?.scheduling_policy && (proposal || book && !confirmedOffer)) {
    if (!hasQualifiedLead(funnel, proposal ?? book)) text = continueQualification;
    else if (!attendance.canSchedule || tenant.schedule_mode === 'request') text = schedulingUnavailable;
    else if (meeting.scheduling_policy === 'earliest_available' && !previousOffer && proposal?.agreed !== true) {
      text = 'Você quer prosseguir para a reunião?';
    } else {
      ({ text, meetingOffer } = await proposeMeeting(env, tenant, funnel, rows.at(-1)!, proposal?.preferred_at ?? book?.scheduled_at, previousOffer));
    }
  } else if (hasBookingTag) {
    const maySchedule = alternate
      ? channelConfig(config, job.channel ?? 'whatsapp').allow_catalog_actions === true && access.modules.agenda
        && Boolean(tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request')
        && futureCatalogSlot(alternate.scheduledAt)
      : attendance.canSchedule && tenant.schedule_mode !== 'request';
    if (book && !hasQualifiedLead(funnel, book)) {
      text = continueQualification;
    } else if (!funnel || !maySchedule || (!book && !confirm)) {
      text = schedulingUnavailable;
    } else {
      const source = { key:replyKey(job), conversationId:job.conversationId, triggerMessageId:job.triggerMessageId,
        lease:run.lease_token, channel:job.channel ?? 'whatsapp', funnelId:funnel.id, funnelVersion:funnel.updated_at,
        ...(alternate ? { catalog: true as const } : {}) };
      const phoneId = job.channel === 'instagram' ? undefined : job.phoneNumberId;
      const contactWaId = job.channel === 'instagram' ? null : job.from;
      if (book) {
        const selected = serviceIds(funnel) ? selectedCatalogItems(config, funnel) : undefined;
        const offers = selected ?? bookableCatalogServices(config);
        const name = catalogName(field(book.procedure));
        const offer = alternate ? catalogBookingService(config, alternate.serviceId)
          : meeting ? offers.find(item => item.id === meeting.service_id)
          : name ? offers.find(item => catalogName(item.name) === name) : offers.length === 1 ? offers[0] : undefined;
        if (!offer?.duration) {
          text = schedulingUnavailable;
        } else {
          const professionals = await listProfessionals(env.DB, tenant.id, true);
          const eligible = professionals.filter(pro => meetingAllowsProfessional(meeting, pro.id) && professionalOffersService(pro, config, offer.id));
          const requested = book.professional_id || book.professional_name;
          const assignedId = confirmedOffer?.professionalId ?? meeting?.professional_id;
          const scheduledAt = confirmedOffer?.scheduledAt ?? field(book.scheduled_at);
          const professional = assignedId != null ? eligible.find(item => item.id === assignedId)
            : findProfessional(eligible, book, Boolean(requested));
          const context = await currentReply(env, job, run, draft.signature);
          if (!context) return null;
          if (alternate && !professional) {
            text = eligible.length ? 'Qual profissional você prefere? As opções são ' + eligible.map(item => item.name).join(', ') + '.'
              : catalogTeamNextStep;
          }
          const created = professional ? await createAppointment(env.DB, tenant.id, contactWaId,
            field(book.patient_name, context.conversation.contact_name || 'Contato'), offer.name,
            scheduledAt, 'agendado', field(book.notes, job.channel === 'instagram' ? 'Agendado via IA Instagram' : 'Agendado via IA WhatsApp', 500),
            offer.duration, professional.id, professional.name, 'IA', phoneId, source, {
              id: offer.id, config: tenant.bot_config, scope: professional.catalog_scope_json ?? null, legacy: professional.procedures_json,
            }) : { success: false, outsideHours: false };
          if (!created.success && (!alternate || professional)) {
            if (meeting?.scheduling_policy && confirmedOffer) {
              ({ text, meetingOffer } = await proposeMeeting(env, tenant, funnel, rows.at(-1)!, scheduledAt, confirmedOffer));
              text = 'Esse horário ficou indisponível. ' + text;
            } else {
              text = created.outsideHours && meeting?.outside_hours_instruction
                ? await outsideHoursReply(env, job, rows, meeting.outside_hours_instruction)
                : 'Esse horário ficou indisponível. Qual outro dia ou horário funciona para você?';
            }
          } else if (created.success && alternate) {
            text = 'Horário reservado para ' + offer.name + ' em ' + catalogBookingTime(alternate.scheduledAt) + '.';
          } else if (meeting?.attendance_mode === 'local_agenda_with_room_link') {
            followUpLink = 'Link da sala: ' + meeting.room_link;
            text = confirmedOffer && professional
              ? `Reunião agendada para ${catalogBookingTime(scheduledAt)} com ${professional.name}.` : text || 'Horário reservado.';
          }
        }
      } else if (!await confirmUpcomingAppointmentForContact(env.DB, tenant.id, contactWaId ?? '', phoneId, source)) {
        text = 'A equipe pode ajudar a verificar o agendamento.';
      }
    }
  }

  if (!draft.catalogReply) text = catalogCheckoutReply(text, config, funnel);
  text = text.trim().slice(0,4000) || waitForTeam;
  let voiceKey: string | undefined;
  const shouldUseVoice = format.voice_replies && (
    typeof format.voice_reply_percentage === 'number'
      ? Math.random() * 100 < format.voice_reply_percentage
      : rows.some(row => row.body?.startsWith('[Áudio transcrito]:'))
  );
  if (job.channel !== 'instagram' && !followUpLink && shouldUseVoice) {
    try { voiceKey = (await prepareVoice(env, tenant, replyKey(job), text, format.voice_id))?.key; }
    catch { console.warn('[VOICE_UNAVAILABLE]', { tenantId: tenant.id }); }
  }
  const paragraphs = format.split_messages && !voiceKey ? text.split(/\r?\n(?:[ \t]*\r?\n)+/).map(part => part.trim()).filter(Boolean) : [text];
  const parts = paragraphs.length <= 3 ? paragraphs : [...paragraphs.slice(0, 2), paragraphs.slice(2).join('\n\n')];
  if (job.channel === 'instagram') {
    const instagramParts = parts.flatMap(splitInstagramText);
    if (followUpLink) instagramParts.push(followUpLink);
    return { ...draft, text, parts: instagramParts, handoff: reason || undefined, tags, meetingOffer };
  }
  if (followUpLink) {
    const last = parts.length - 1;
    parts[last] = parts[last].slice(0, 4000 - followUpLink.length - 2).trim() + '\n\n' + followUpLink;
  }
  return { ...draft, text, parts, voiceKey, handoff: reason || undefined, tags, meetingOffer };
}

async function processReply(env: Env, job: ChannelReplyJob, attempt: number) {
  const initial = await getReplyContext(env, job);
  if (!initial) return;
  const conversation = initial.conversation;
  const scheduled = conversation.last_inbound_msg_id === job.triggerMessageId && conversation.reply_scheduled_for != null;
  if (scheduled && conversation.reply_scheduled_for! > Date.now()) {
    throw new DeferredWhatsAppReply(Math.max(1, Math.ceil((conversation.reply_scheduled_for! - Date.now()) / 1000)));
  }
  const run = await claimReply(env.DB, job);
  if (run === 'done') return;
  if (!run) {
    if (scheduled) throw new DeferredWhatsAppReply(15);
    return;
  }
  let confirmed = run.confirmed_parts;
  try {
    let delivery: Delivery | null = run.delivery_json ? JSON.parse(run.delivery_json) : null;
    if (run.sending_part != null) {
      console.warn('[CHANNEL_SEND_UNCERTAIN]', { channel:job.channel ?? 'whatsapp', conversationId:job.conversationId, messageId:job.triggerMessageId, part:run.sending_part });
      await finishReply(env.DB, job, run, { throughTrigger:true });
      return;
    }
    if (delivery?.parts && confirmed === delivery.parts.length) {
      await finishReply(env.DB, job, run, { throughTrigger:true, handoff:delivery.handoff, supportHandoff:delivery.supportHandoff, tags:delivery.tags,
        confirmed:true, followup:commercialAccess(initial.tenant).modules.followup });
      return;
    }
    const expected = signature(initial.tenant,job.channel,initial.funnel);
    const context = await currentReply(env, job, run, expected);
    if (!context) {
      await finishReply(env.DB, job, run, { throughTrigger:scheduled || confirmed > 0 });
      return;
    }
    const token = context.account ? await decryptEncryptedTenantTokenForEnv(context.account.access_token_enc,env)
      : await resolveTenantAccessToken(context.tenant,env);
    if (context.account && !token) await invalidateInstagramCredential(env.DB,context.account);
    const rows = await pendingReplyMessages(env.DB, job);
    if (!token || !rows.length) {
      await finishReply(env.DB, job, run, { throughTrigger:true });
      return;
    }
    if (rows.some(row => !row.media_prepared)) throw new DeferredWhatsAppReply(10);

    if (delivery?.signature !== expected || (delivery && !delivery.parts && !delivery.intent)) {
      if (confirmed) {
        await finishReply(env.DB, job, run, { throughTrigger:true });
        return;
      }
      if (delivery) await finishPlanUsage(env, job.tenantId, 'voice', replyKey(job), true);
      delivery = null;
    }
    if (!delivery?.parts) {
      const quota = await reservePlanUsage(env, context.tenant, 'responses', replyKey(job));
      if (quota === 'limit' || quota === 'workspace_limit' || quota === 'replay') {
        await finishReply(env.DB, job, run, { throughTrigger:true });
        return;
      }
      if (!delivery) {
        delivery = await draftReply(env, job, context.tenant, context.funnel, rows, run, expected);
        if (!delivery) {
          await finishReply(env.DB, job, run, { throughTrigger:false });
          await releaseCanceledReplyUsage(env.DB, job);
          return;
        }
        if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) {
          await releaseCanceledReplyUsage(env.DB, job);
          return;
        }
      }
      if (!await currentReply(env, job, run, expected)) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      delivery = await prepareDelivery(env, job, run, context.tenant, context.funnel, delivery, rows);
      if (!delivery) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) {
        await releaseCanceledReplyUsage(env.DB, job);
        return;
      }
    }
    const parts = delivery.parts!;
    const voice = delivery.voiceKey && env.MEDIA_BUCKET ? await env.MEDIA_BUCKET.get(delivery.voiceKey) : null;
    const voiceBytes = voice ? new Uint8Array(await voice.arrayBuffer()) : null;
    for (let index = confirmed; index < parts.length; index++) {
      if (!await currentReply(env, job, run, expected)
        || !await beginReplyPart(env.DB, job, run, index, delivery.catalogReply ? context.tenant.bot_config : undefined)) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      let sent: string | null;
      try {
        sent = job.channel === 'instagram'
          ? await instagramTransport.sendText(env,job.externalAccountId,token,job.externalContactId,parts[index])
          : await observeWhatsAppSend(env,context.tenant,() => voiceBytes
            ? sendAudio(env,job.phoneNumberId,token,job.from,voiceBytes)
            : sendText(env,job.phoneNumberId,token,job.from,parts[index]));
        if (!sent) throw new Error('CHANNEL_SEND_NOT_CONFIRMED');
      } catch (error) {
        if (error instanceof InstagramSendError && error.accountError && context.account) {
          await invalidateInstagramCredential(env.DB,context.account);
        }
        const providerError = error instanceof WhatsAppSendError || error instanceof InstagramSendError;
        if (providerError && error.definitelyUnsent && error.retryable && attempt < 5) {
          await retryReply(env.DB, job, run, true);
          throw error;
        }
        const uncertain = !(providerError && error.definitelyUnsent);
        console.warn(uncertain ? '[CHANNEL_SEND_UNCERTAIN]' : '[CHANNEL_SEND_REJECTED]',
          { channel:job.channel ?? 'whatsapp', conversationId:job.conversationId, messageId:job.triggerMessageId, part:index });
        await finishReply(env.DB, job, run, { throughTrigger:true });
        return;
      }
      if (!await confirmReplyPart(env.DB, job, run, index, sent, parts[index], voiceBytes ? delivery.voiceKey : undefined)) return;
      confirmed++;
    }
    await finishReply(env.DB, job, run, { throughTrigger:true, handoff:delivery.handoff, supportHandoff:delivery.supportHandoff, tags:delivery.tags,
      confirmed:true, followup:commercialAccess(context.tenant).modules.followup });
  } catch (error) {
    if (attempt >= 5) {
      await finishReply(env.DB, job, run, { throughTrigger:scheduled || confirmed > 0 });
    } else {
      await retryReply(env.DB, job, run);
    }
    throw error;
  }
}
