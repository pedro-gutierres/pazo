import { observeWhatsAppSend, recordWhatsAppHealth } from './whatsapp-health';
import { commercialAccess, tenantConfig } from './access';
import { reservePlanUsage, finishPlanUsage, effectivePlan, graceUntil } from './plans';
import { audioSeconds } from './audio-duration';
import { prepareVoice } from './voice';
import type { Env, InboundJob, ProfessionalRecord, QueueJob, Tenant, WhatsAppReplyJob } from './types';
import { arrayBufferToBase64, WhatsAppSendError } from './whatsapp';
import { whatsappTransport } from './channel-transport';
import { askClaude, type ChatTurn, type ImageAttachment } from './claude';
import { buildSystemPromptParts } from './prompt';
import { resolveAttendance } from './channel-config';
import { getTenantById, getTenantByPhoneNumberId, isConfiguredPhoneNumberId, createAppointment,
  getUpcomingAppointments, confirmUpcomingAppointmentForContact, listProfessionals } from './db';
import { resolveTenantAccessToken } from './auth';
import { mimeToExtension } from './media';
import { channelAccountExternalId, conversationForTenant, ensureConversation } from './repositories/channel-conversations';
import { beginReplyPart, claimMedia, claimReply, completeMedia, confirmReplyPart, releaseMedia, recordReplyOptOut,
  finishReply, pendingReplyMessages, recordWhatsAppInbound, replyKey, retryReply, saveReplyDelivery,
  type InboundRow, type ReplyRun } from './repositories/whatsapp-replies';

const { downloadMedia, sendText, sendAudio } = whatsappTransport;
const unsupportedMessage = 'Por enquanto consigo atender por texto, áudio ou foto. Pode escrever ou enviar um áudio com sua dúvida?';
const waitForTeam = 'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.';
const schedulingUnavailable = 'A equipe pode ajudar com horários e disponibilidade por aqui.';

type Delivery = {
  signature: string;
  text: string;
  parts?: string[];
  voiceKey?: string;
  handoff?: string;
  tags?: string[];
};

export class DeferredWhatsAppReply extends Error {
  constructor(readonly delaySeconds: number) {
    super('Processamento de WhatsApp adiado.');
  }
}

function signature(tenant: Tenant) {
  return JSON.stringify([tenant.bot_config, tenant.modules_json, tenant.schedule_mode, effectivePlan(tenant), tenant.plan_offer_id, graceUntil(tenant)]);
}

export async function processJob(job: QueueJob, env: Env, attempt = 1): Promise<void> {
  if ('kind' in job) return processReply(env, job, attempt);
  return ingest(env, job, attempt);
}

async function ingest(env: Env, job: InboundJob, attempt: number) {
  const tenant = await getTenantByPhoneNumberId(env.DB, job.phoneNumberId);
  if (!tenant || tenant.active !== 1 || !isConfiguredPhoneNumberId(tenant.phone_number_id)) return;
  const conversation = await ensureConversation(env.DB, tenant.id, 'whatsapp', job.phoneNumberId, job.from, job.contactName);
  const access = commercialAccess(tenant);
  const delay = resolveAttendance(tenantConfig(tenant), 'whatsapp', access.modules.agenda).response_delay_seconds;
  const body = job.text?.trim() || (job.type === 'audio' || job.type === 'voice' ? '[Mensagem de áudio recebida]' : job.type === 'image' ? '[Imagem recebida]' : null);
  const message = await recordWhatsAppInbound(env.DB, conversation, job, body, Date.now() + delay * 1000, access.can_operate);
  if (!message) return;
  if (tenant.wa_health_status === 'unknown') await recordWhatsAppHealth(env,tenant,'inbound');

  if (!message.media_prepared) {
    const lease = await claimMedia(env.DB, message.id);
    if (!lease) throw new DeferredWhatsAppReply(15);
    try {
      const media = await prepareInboundMedia(env, tenant, job, message.id, body);
      await completeMedia(env.DB, message.id, lease, media);
    } catch (error) {
      await releaseMedia(env.DB, message.id, lease);
      throw error;
    }
  }

  const latest = await conversationForTenant(env.DB, tenant.id, 'whatsapp', conversation.id);
  if (message.status !== 'received' || latest?.last_inbound_msg_id !== message.id || latest.reply_scheduled_for == null) return;
  const reply: WhatsAppReplyJob = {
    kind: 'reply', tenantId: tenant.id, conversationId: conversation.id, triggerMessageId: message.id,
    phoneNumberId: job.phoneNumberId, from: job.from, contactName: job.contactName,
  };
  const remaining = Math.max(0, Math.ceil((latest.reply_scheduled_for - Date.now()) / 1000));
  if (delay === 0 && remaining === 0) await processReply(env, reply, attempt);
  else await env.INBOX.send(reply, { delaySeconds: remaining });
}

async function prepareInboundMedia(env: Env, tenant: Tenant, job: InboundJob, messageId: number, body: string | null) {
  const audio = job.type === 'audio' || job.type === 'voice';
  const image = job.type === 'image';
  const token = await resolveTenantAccessToken(tenant, env);
  if ((!audio && !image) || !job.mediaId || !token) return { body };
  try {
    const media = await downloadMedia(env, token, job.mediaId, (image ? 5 : 10) * 1024 * 1024);
    const key = env.MEDIA_BUCKET
      ? `tenants/${tenant.id}/${new Date().toISOString().slice(0, 7)}/in-${messageId}.${mimeToExtension(media.mimeType)}`
      : undefined;
    if (key) await env.MEDIA_BUCKET!.put(key, media.bytes, { httpMetadata: { contentType: media.mimeType } });

    const stored = { body, key, mime: media.mimeType, type: audio ? 'audio' : 'image' };
    if (!audio || !env.AI) return stored;

    try {
      const duration = audioSeconds(media.bytes, media.mimeType);
      const quota = duration === null ? 'limit' : await reservePlanUsage(env, tenant, 'transcription', job.waMessageId, duration);
      if (quota !== 'pending' && quota !== 'reserved') return stored;

      let transcript = '';
      try {
        const result = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
          audio: arrayBufferToBase64(media.bytes), language: 'pt', vad_filter: true,
        }) as { text?: string };
        transcript = result.text?.trim() || '';
        if (transcript) stored.body = '[Áudio transcrito]: ' + transcript;
      } finally {
        await finishPlanUsage(env, tenant.id, 'transcription', job.waMessageId, !transcript);
      }
    } catch {
      console.warn('[WHISPER_ERR]', { tenantId: tenant.id, messageId });
    }
    return stored;
  } catch {
    console.warn('[WHATSAPP_MEDIA_UNAVAILABLE]', { tenantId: tenant.id, messageId });
    return { body };
  }
}

async function getReplyContext(env: Env, job: WhatsAppReplyJob) {
  const conversation = await conversationForTenant(env.DB, job.tenantId, 'whatsapp', job.conversationId);
  if (!conversation || conversation.external_contact_id !== job.from) return null;
  const account = await channelAccountExternalId(env.DB, job.tenantId, conversation.channel_account_id);
  const tenant = await getTenantById(env.DB, job.tenantId);
  if (!tenant || account !== job.phoneNumberId) return null;
  return { conversation, tenant };
}

async function currentReply(env: Env, job: WhatsAppReplyJob, run: ReplyRun, expected: string) {
  const context = await getReplyContext(env, job);
  if (!context || context.tenant.phone_number_id !== job.phoneNumberId
    || context.conversation.last_inbound_msg_id !== job.triggerMessageId
    || context.conversation.reply_epoch !== run.reply_epoch || context.conversation.reply_scheduled_for == null
    || context.conversation.ai_paused || !commercialAccess(context.tenant).can_operate) return null;
  if (signature(context.tenant) !== expected) throw new Error('REPLY_CONFIGURATION_CHANGED');
  return context;
}

async function replyHistory(env: Env, job: WhatsAppReplyJob, rows: InboundRow[]) {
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

async function draftReply(env: Env, job: WhatsAppReplyJob, tenant: Tenant, rows: InboundRow[]) {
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
  if (!image && !usefulText) return unsupportedMessage;

  const attendance = resolveAttendance(config, 'whatsapp', access.modules.agenda);
  const [appointments, professionals] = attendance.canSchedule ? await Promise.all([
    getUpcomingAppointments(env.DB, tenant.id), listProfessionals(env.DB, tenant.id, true),
  ]) : [[], []];
  const prompt = buildSystemPromptParts(config, {
    businessNiche: access.businessNiche,
    agendaEnabled: access.modules.agenda,
    nowBrasiliaStr: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    existingAppointments: appointments.map(item => ({
      scheduled_at: item.scheduled_at, duration: item.duration || '30 min',
      professional_id: item.professional_id, professional_name: item.professional_name,
    })),
    professionals,
  });
  if (access.modules.crm || access.modules.followup) {
    prompt.dynamicContext += '\nSe a mensagem nova trouxer um pedido explícito de parar de receber mensagens, sinalize opt_out. ' +
      'Opcionalmente classifique o assunto comercial em até três tags curtas, sem nomes, telefone ou dados sensíveis. ' +
      'Use apenas metadados que você inferiu das mensagens novas. Ao final use <<<CRM: {"tags":["interesse"],"opt_out":false}>>>. Nunca exponha esses metadados na resposta.';
  }
  const text = await askClaude(env, prompt, await replyHistory(env, job, rows), image);
  if (image) await finishPlanUsage(env, tenant.id, 'images', replyKey(job), !text);
  return text || waitForTeam;
}

function action(text: string, name: 'TRANSFERIR' | 'AGENDAR' | 'CONFIRMAR' | 'CRM') {
  const match = new RegExp(`<<<${name}:\\s*([\\s\\S]*?)>>>`, 'i').exec(text);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(match[1]);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function field(value: unknown, fallback = '', max = 160) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0,max) : fallback;
}

function findProfessional(professionals: ProfessionalRecord[], input: Record<string, unknown>) {
  const name = field(input.professional_name).toLowerCase();
  return professionals.find(p => String(p.id) === String(input.professional_id))
    || professionals.find(p => name && p.name.toLowerCase() === name)
    || (professionals.length === 1 ? professionals[0] : undefined);
}

async function prepareDelivery(env: Env, job: WhatsAppReplyJob, run: ReplyRun, tenant: Tenant, draft: Delivery, rows: InboundRow[]) {
  const config = tenantConfig(tenant), access = commercialAccess(tenant);
  const attendance = resolveAttendance(config, 'whatsapp', access.modules.agenda);
  const transition = action(draft.text, 'TRANSFERIR');
  const reason = attendance.canHandoff ? field(transition?.reason, '', 240).replace(/[\r\n]+/g, ' ') : '';
  const hasBookingTag = /<<<(?:AGENDAR|CONFIRMAR)\b/i.test(draft.text);
  const hasHandoffTag = /<<<TRANSFERIR\b/i.test(draft.text);
  const book = action(draft.text, 'AGENDAR');
  const confirm = action(draft.text, 'CONFIRMAR');
  const crm = access.modules.crm || access.modules.followup ? action(draft.text, 'CRM') : null;
  if (crm?.opt_out === true) await recordReplyOptOut(env.DB,job,run);
  const tags = access.modules.crm && Array.isArray(crm?.tags) ? crm.tags.filter((tag): tag is string => typeof tag === 'string') : undefined;
  let text = draft.text.replace(/<<<[\s\S]*?(?:>>>|$)/g, '').trim();
  if (reason) text ||= waitForTeam;
  else if (hasHandoffTag) text = 'A equipe pode ajudar com essa solicitação.';
  else if (hasBookingTag) {
    if (!attendance.canSchedule || tenant.schedule_mode === 'request' || (!book && !confirm)) {
      text = schedulingUnavailable;
    } else {
      const source = { key:replyKey(job), conversationId:job.conversationId, triggerMessageId:job.triggerMessageId, lease:run.lease_token };
      if (book) {
        const professional = findProfessional(await listProfessionals(env.DB, tenant.id, true), book);
        const context = await currentReply(env, job, run, draft.signature);
        if (!context) return null;
        const created = await createAppointment(env.DB, tenant.id, job.from,
          field(book.patient_name, context.conversation.contact_name || 'Contato'), field(book.procedure, 'Atendimento'),
          field(book.scheduled_at), 'agendado', field(book.notes, 'Agendado via IA WhatsApp', 500),
          field(book.duration, '30 min', 40), professional?.id, professional?.name, 'IA', job.phoneNumberId, source);
        if (!created.success) text = 'Esse horário ficou indisponível. Qual outro dia ou horário funciona para você?';
      } else if (!await confirmUpcomingAppointmentForContact(env.DB, tenant.id, job.from, job.phoneNumberId, source)) {
        text = 'A equipe pode ajudar a verificar o agendamento.';
      }
    }
  }

  text = text.trim().slice(0,4000) || waitForTeam;
  let voiceKey: string | undefined;
  if (attendance.voice_replies && rows.some(row => row.body?.startsWith('[Áudio transcrito]:'))) {
    try { voiceKey = (await prepareVoice(env, tenant, replyKey(job), text, config))?.key; }
    catch { console.warn('[VOICE_UNAVAILABLE]', { tenantId: tenant.id }); }
  }
  const paragraphs = attendance.split_messages && !voiceKey ? text.split(/\r?\n(?:[ \t]*\r?\n)+/).map(part => part.trim()).filter(Boolean) : [text];
  const parts = paragraphs.length <= 3 ? paragraphs : [...paragraphs.slice(0, 2), paragraphs.slice(2).join('\n\n')];
  return { signature: draft.signature, text, parts, voiceKey, handoff: reason || undefined, tags };
}

async function processReply(env: Env, job: WhatsAppReplyJob, attempt: number) {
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
      console.warn('[WHATSAPP_SEND_UNCERTAIN]', { conversationId:job.conversationId, messageId:job.triggerMessageId, part:run.sending_part });
      await finishReply(env.DB, job, run, { throughTrigger:true });
      return;
    }
    if (delivery?.parts && confirmed === delivery.parts.length) {
      await finishReply(env.DB, job, run, { throughTrigger:true, handoff:delivery.handoff, tags:delivery.tags,
        confirmed:true, followup:commercialAccess(initial.tenant).modules.followup });
      return;
    }
    const expected = signature(initial.tenant);
    const context = await currentReply(env, job, run, expected);
    if (!context) {
      await finishReply(env.DB, job, run, { throughTrigger:scheduled || confirmed > 0 });
      return;
    }
    const token = await resolveTenantAccessToken(context.tenant, env);
    const rows = await pendingReplyMessages(env.DB, job);
    if (!token || !rows.length) {
      await finishReply(env.DB, job, run, { throughTrigger:true });
      return;
    }
    if (rows.some(row => !row.media_prepared)) throw new DeferredWhatsAppReply(10);

    if (delivery?.signature !== expected) {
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
        delivery = { signature:expected, text:await draftReply(env, job, context.tenant, rows) };
        if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) return;
      }
      if (!await currentReply(env, job, run, expected)) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      delivery = await prepareDelivery(env, job, run, context.tenant, delivery, rows);
      if (!delivery) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) return;
    }
    const parts = delivery.parts!;
    const voice = delivery.voiceKey && env.MEDIA_BUCKET ? await env.MEDIA_BUCKET.get(delivery.voiceKey) : null;
    const voiceBytes = voice ? new Uint8Array(await voice.arrayBuffer()) : null;
    for (let index = confirmed; index < parts.length; index++) {
      if (!await currentReply(env, job, run, expected) || !await beginReplyPart(env.DB, job, run, index)) {
        await finishReply(env.DB, job, run, { throughTrigger:confirmed > 0 });
        return;
      }
      let sent: string | null;
      try {
        sent = await observeWhatsAppSend(env,context.tenant,() => voiceBytes
          ? sendAudio(env, job.phoneNumberId, token, job.from, voiceBytes)
          : sendText(env, job.phoneNumberId, token, job.from, parts[index]));
        if (!sent) throw new Error('WHATSAPP_SEND_NOT_CONFIRMED');
      } catch (error) {
        if (error instanceof WhatsAppSendError && error.definitelyUnsent && error.retryable && attempt < 5) {
          await retryReply(env.DB, job, run, true);
          throw error;
        }
        const uncertain = !(error instanceof WhatsAppSendError && error.definitelyUnsent);
        console.warn(uncertain ? '[WHATSAPP_SEND_UNCERTAIN]' : '[WHATSAPP_SEND_REJECTED]',
          { conversationId:job.conversationId, messageId:job.triggerMessageId, part:index });
        await finishReply(env.DB, job, run, { throughTrigger:true });
        return;
      }
      if (!await confirmReplyPart(env.DB, job, run, index, sent, parts[index], voiceBytes ? delivery.voiceKey : undefined)) return;
      confirmed++;
    }
    await finishReply(env.DB, job, run, { throughTrigger:true, handoff:delivery.handoff, tags:delivery.tags,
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
