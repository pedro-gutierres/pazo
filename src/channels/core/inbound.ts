import { parseRequiredChannel } from './channel-registry';
import {
  attendanceBehavior,
  loadChannelAttendance,
  readAttendanceSettings,
} from '../../attendance';
import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from '../../account';
import { finishPlanUsage, reservePlanUsage } from '../../billing';
import { audioSeconds } from '../../shared/audio-duration';
import { arrayBufferToBase64, mimeToExtension } from '../../shared/media';
import type {
  ChannelInboundJob,
  ChannelReplyJob,
  Env,
  InstagramAttachment,
  InstagramInboundJob,
  Tenant,
  WhatsAppAccount,
} from '../../shared/types';
import { conversationForTenant, type StoredMedia } from './channel-conversations-repo';
import { loadConnection, resolveInboundConnection } from './connection';
import { processReply } from './delivery';
import { getInstagramAttachments, instagramWindowMs } from '../instagram/instagram';
import {
  ensureInstagramConversation,
  setInstagramContact,
} from '../instagram/instagram-conversations-repo';
import { ensureWhatsAppConversation } from '../whatsapp/whatsapp-conversations-repo';
import { getInstagramContact } from '../instagram/instagram-profile';
import {
  instagramAccountFrom,
  instagramConnectionMatches,
} from '../instagram/instagram-accounts-repo';
import { DeferredWhatsAppReply, type ChannelPipelineRuntime } from './reply-context';
import { instagramTransport, whatsappTransport } from './transport';
import { claimInboundIndicator, scheduleInboundBatch } from './inbound-timing-repo';
import { sendTypingIndicator } from '../whatsapp/whatsapp';
import { whatsappAccountFrom } from '../whatsapp/whatsapp-accounts-repo';
import { recordWhatsAppHealth } from '../whatsapp/whatsapp-health';
import { claimMedia, completeMedia, releaseMedia } from './inbound-messages-repo';
import { recordInstagramInbound } from '../instagram/instagram-inbound-repo';
import { recordWhatsAppInbound } from '../whatsapp/whatsapp-inbound-repo';
import { logInfo, logWarn } from '../../shared/log';

async function transcribeAudio(
  env: Env,
  tenant: Tenant,
  key: string,
  messageId: number,
  media: { bytes: ArrayBuffer; mimeType: string },
) {
  if (!env.AI) return '';
  try {
    const duration = audioSeconds(media.bytes, media.mimeType);
    const quota =
      duration === null
        ? 'limit'
        : await reservePlanUsage(env, tenant, 'transcription', key, duration);
    if (quota !== 'pending' && quota !== 'reserved') return '';
    let transcript = '';
    try {
      const result = (await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: arrayBufferToBase64(media.bytes),
        language: 'pt',
        vad_filter: true,
      })) as { text?: string };
      transcript = result.text?.trim() || '';
      return transcript;
    } finally {
      await finishPlanUsage(env, tenant.id, 'transcription', key, !transcript);
    }
  } catch (error) {
    logWarn('WHISPER_ERR', { tenant_id: tenant.id, error, details: { message_id: messageId } });
    return '';
  }
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

const typingIndicatorLog = (tenantId: string, conversationId: string, success: boolean) =>
  logInfo('WHATSAPP_TYPING_INDICATOR', {
    tenant_id: tenantId,
    conversation_id: conversationId,
    channel: 'whatsapp',
    details: { success },
  });

export async function prepareInstagramMedia(
  env: Env,
  tenant: Tenant,
  job: InstagramInboundJob,
  messageId: number,
  body: string | null,
  accessToken?: () => Promise<string | null>,
) {
  // O token da conta abre o servidor de mídia da Meta e, se o link do webhook falhar, busca
  // o link do anexo pela API (plano B).
  let token: Promise<string | null> | undefined;
  const accountToken = () => (token ??= accessToken ? accessToken() : Promise.resolve(null));
  let graphLinks: Promise<InstagramAttachment[]> | undefined;
  const graphAttachment = async (position: number) => {
    graphLinks ??= accountToken().then((value) =>
      value ? getInstagramAttachments(value, job.externalMessageId) : [],
    );
    const attachment = job.attachments[position];
    if (!attachment) return undefined;
    const type = attachment.type;
    const sameType = job.attachments.slice(0, position).filter((item) => item.type === type).length;
    return (await graphLinks).filter((item) => item.type === type)[sameType];
  };
  const download = async (attachment: InstagramAttachment, position: number) => {
    try {
      return await instagramTransport.downloadMedia(attachment, await accountToken());
    } catch (error) {
      const fallback = await graphAttachment(position);
      if (!fallback) throw error;
      try {
        return await instagramTransport.downloadMedia(fallback, await accountToken());
      } catch (second) {
        throw new Error(`${reasonOf(error)} | api: ${reasonOf(second)}`);
      }
    }
  };
  const files: StoredMedia[] = [];
  const transcripts: string[] = [];
  const month = new Date(Math.min(job.timestampMs, Date.now())).toISOString().slice(0, 7);
  for (const [position, attachment] of job.attachments.entries()) {
    try {
      const media = await download(attachment, position);
      if (env.MEDIA_BUCKET) {
        const key = `tenants/${tenant.id}/${month}/ig-in-${messageId}-${position}.${mimeToExtension(media.mimeType)}`;
        await env.MEDIA_BUCKET.put(key, media.bytes, {
          httpMetadata: { contentType: media.mimeType },
        });
        files.push({ key, mime: media.mimeType, type: attachment.type, position });
      }
      if (attachment.type === 'audio') {
        const transcript = await transcribeAudio(
          env,
          tenant,
          `instagram:${job.channelAccountId}:${job.externalMessageId}:${position}`,
          messageId,
          media,
        );
        if (transcript) transcripts.push('[Áudio transcrito]: ' + transcript);
      }
    } catch (error) {
      logWarn('INSTAGRAM_MEDIA_UNAVAILABLE', {
        tenant_id: tenant.id,
        channel: 'instagram',
        error,
        details: { message_id: messageId, position },
      });
    }
  }

  const primaryIndex = files.findIndex((file) => file.type === 'image');
  const [primary] = files.splice(Math.max(primaryIndex, 0), 1);
  return {
    ...primary,
    body: [job.text?.trim(), ...transcripts].filter(Boolean).join('\n\n') || body,
    audioUnavailable: !transcripts.length && job.attachments.some((item) => item.type === 'audio'),
    extras: files,
  };
}

async function prepareInboundMedia(
  env: Env,
  tenant: Tenant,
  job: ChannelInboundJob,
  messageId: number,
  body: string | null,
  whatsapp: WhatsAppAccount | null,
  instagramToken?: () => Promise<string | null>,
) {
  if (job.channel === 'instagram')
    return prepareInstagramMedia(env, tenant, job, messageId, body, instagramToken);
  const audio = job.type === 'audio' || job.type === 'voice';
  const image = job.type === 'image';
  const token = await resolveTenantAccessToken(whatsapp, env);
  if ((!audio && !image) || !job.mediaId || !token) return { body, audioUnavailable: audio };

  try {
    const media = await whatsappTransport.downloadMedia(
      env,
      token,
      job.mediaId,
      (image ? 5 : 10) * 1024 * 1024,
    );
    const key = env.MEDIA_BUCKET
      ? `tenants/${tenant.id}/${new Date().toISOString().slice(0, 7)}/in-${messageId}.${mimeToExtension(media.mimeType)}`
      : undefined;
    if (key)
      await env.MEDIA_BUCKET!.put(key, media.bytes, {
        httpMetadata: { contentType: media.mimeType },
      });
    const transcriptKey = whatsapp
      ? `whatsapp:${whatsapp.account_id}:${job.waMessageId}`
      : job.waMessageId;
    const transcript = audio
      ? await transcribeAudio(env, tenant, transcriptKey, messageId, media)
      : '';
    return {
      body: transcript ? '[Áudio transcrito]: ' + transcript : body,
      key,
      mime: media.mimeType,
      type: audio ? 'audio' : 'image',
      audioUnavailable: audio && !transcript,
    };
  } catch (error) {
    logWarn('WHATSAPP_MEDIA_UNAVAILABLE', {
      tenant_id: tenant.id,
      channel: 'whatsapp',
      error,
      details: { message_id: messageId },
    });
    return { body, audioUnavailable: audio };
  }
}

export async function ingestInbound(
  env: Env,
  job: ChannelInboundJob,
  attempt: number,
  runtime: ChannelPipelineRuntime,
  { skipReply = false }: { skipReply?: boolean } = {},
) {
  const startedAt = Date.now();
  const instagram = job.channel === 'instagram';
  const channel = parseRequiredChannel(job.channel);
  const connection = instagram
    ? await loadConnection(env.DB, {
        tenantId: job.tenantId,
        channelAccountId: job.channelAccountId,
        channel: 'instagram',
        expectedVersion: job.connectionVersion,
      })
    : job.channelAccountId !== undefined
      ? job.tenantId
        ? await loadConnection(env.DB, {
            tenantId: job.tenantId,
            channelAccountId: job.channelAccountId,
            channel: 'whatsapp',
            expectedVersion: job.connectionVersion,
          })
        : null
      : await resolveInboundConnection(env.DB, {
          channel: 'whatsapp',
          externalAccountId: job.phoneNumberId,
          wabaId: job.wabaId,
        });
  if (!connection) return;
  const whatsapp = whatsappAccountFrom(connection);
  const account = instagramAccountFrom(connection);
  if (!instagram) {
    if (
      !whatsapp ||
      connection.externalAccountId !== job.phoneNumberId ||
      whatsapp.health_status === 'disconnected' ||
      (job.wabaId && whatsapp.waba_id && whatsapp.waba_id !== job.wabaId)
    ) {
      return;
    }
  }
  const tenant = await runtime.loadTenant(env.DB, connection.tenantId);
  if (tenant?.active !== 1) return;
  if (instagram && !instagramConnectionMatches(account, job, job.externalAccountId)) return;
  if (
    !instagram &&
    whatsapp?.connection_mode &&
    ((job.wabaId && job.wabaId !== whatsapp.waba_id) ||
      (job.timestamp &&
        whatsapp.connected_at &&
        job.timestamp < Math.floor(Date.parse(whatsapp.connected_at) / 1000)))
  )
    return;
  const conversation = instagram
    ? await ensureInstagramConversation(env.DB, job)
    : await ensureWhatsAppConversation(env.DB, tenant.id, job.phoneNumberId, {
        address: job.from,
        bsuid: job.fromUserId,
        name: job.contactName,
        username: job.contactUsername,
      });
  if (!conversation || conversation.channel_account_id !== connection.channelAccountId) return;
  if (instagram && account && !conversation.contact_name) {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    const contact = token
      ? await getInstagramContact(token, job.externalContactId, job.externalAccountId)
      : null;
    await setInstagramContact(
      env.DB,
      conversation,
      contact?.name ?? null,
      contact?.username ?? null,
    );
  }

  const effective = runtime.loadAttendance
    ? await runtime.loadAttendance(env.DB, tenant, channel, connection.channelAccountId)
    : {
        profileId: 'default',
        profileRevision: 1,
        overrides: {},
        rule: await loadChannelAttendance(env.DB, tenant, channel),
      };
  const rule = effective.rule;
  const canOperate = runtime.canOperate(tenant, Date.now(), channel, account, rule, whatsapp);
  const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
  const { response_delay_seconds: configuredDelay } = attendanceBehavior(
    settings,
    rule?.behavior,
    effective.overrides,
  );
  const type = instagram ? job.attachments[0]?.type : job.type;
  const body =
    job.text?.trim() ||
    (type === 'audio' || type === 'voice'
      ? '[Mensagem de áudio recebida]'
      : type === 'image'
        ? '[Imagem recebida]'
        : null);
  const now = Date.now();
  const scheduledFor = now + Math.min(configuredDelay ?? 90, 90) * 1000;
  const message = instagram
    ? await recordInstagramInbound(
        env.DB,
        conversation,
        job,
        body,
        scheduledFor,
        !skipReply && canOperate && Date.now() - job.timestampMs < instagramWindowMs,
        account?.ai_version ?? 0,
      )
    : await recordWhatsAppInbound(
        env.DB,
        conversation,
        job,
        body,
        scheduledFor,
        canOperate,
        whatsapp?.ai_version ?? 0,
        connection.connectionVersion,
      );
  if (!message) return;
  if (message.status === 'received' && configuredDelay !== 0) {
    await scheduleInboundBatch(
      env.DB,
      tenant.id,
      conversation.id,
      message.id,
      now,
      configuredDelay,
    );
  }
  const indicator =
    !instagram &&
    tenant.account_settings[connection.channelAccountId]?.typing_indicator === true &&
    message.status === 'received'
      ? (async () => {
          if (!(await claimInboundIndicator(env.DB, tenant.id, conversation.id, message.id)))
            return;
          const success = await (async () => {
            const token = await resolveTenantAccessToken(whatsapp, env);
            return token
              ? sendTypingIndicator(env, job.phoneNumberId, token, job.waMessageId)
              : false;
          })().catch(() => false);
          typingIndicatorLog(tenant.id, conversation.id, success);
        })().catch(() => typingIndicatorLog(tenant.id, conversation.id, false))
      : undefined;

  try {
    if (!instagram && whatsapp?.health_status === 'unknown')
      await recordWhatsAppHealth(env, whatsapp, 'inbound');

    if (!message.media_prepared) {
      const lease = await claimMedia(env.DB, message.id);
      if (!lease) throw new DeferredWhatsAppReply(15);
      try {
        await completeMedia(
          env.DB,
          message.id,
          lease,
          await prepareInboundMedia(env, tenant, job, message.id, body, whatsapp, async () =>
            account ? decryptEncryptedTenantTokenForEnv(account.access_token_enc, env) : null,
          ),
        );
      } catch (error) {
        await releaseMedia(env.DB, message.id, lease);
        throw error;
      }
    }

    if (skipReply) return message.id;
    const latest = await conversationForTenant(env.DB, tenant.id, channel, conversation.id);
    if (
      message.status !== 'received' ||
      latest?.last_inbound_msg_id !== message.id ||
      latest.reply_scheduled_for == null
    )
      return;
    const source = {
      kind: 'reply' as const,
      tenantId: tenant.id,
      conversationId: conversation.id,
      triggerMessageId: message.id,
      ...(job.traceId ? { traceId: job.traceId } : {}),
    };
    const reply: ChannelReplyJob = instagram
      ? {
          ...source,
          channel: 'instagram',
          externalAccountId: job.externalAccountId,
          externalContactId: job.externalContactId,
          channelAccountId: connection.channelAccountId,
          connectionVersion: connection.connectionVersion,
          aiVersion: account?.ai_version ?? 0,
        }
      : {
          ...source,
          channel: 'whatsapp',
          channelAccountId: connection.channelAccountId,
          connectionVersion: connection.connectionVersion,
          aiVersion: whatsapp?.ai_version ?? 0,
          phoneNumberId: job.phoneNumberId,
          from: conversation.external_contact_id,
          contactName: job.contactName,
        };
    const remaining = Math.max(0, Math.ceil((latest.reply_scheduled_for - Date.now()) / 1000));
    logInfo('CHANNEL_INBOUND_PROCESSED', {
      trace_id: job.traceId,
      tenant_id: tenant.id,
      conversation_id: conversation.id,
      channel,
      duration_ms: Date.now() - startedAt,
      details: { delay_seconds: remaining },
    });
    if (configuredDelay === 0 && remaining === 0) await processReply(env, reply, attempt, runtime);
    else await env.INBOX.send(reply, { delaySeconds: remaining });
  } finally {
    await indicator;
  }
}
