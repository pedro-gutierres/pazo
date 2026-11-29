import { commercialAccess } from '../../account/access';
import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from '../../account/auth';
import { generateReplyDelivery } from '../../attendance/reply-engine';
import { finishPlanUsage, reservePlanUsage } from '../../billing/plans';
import type { ChannelReplyJob, Env } from '../../shared/types';
import { InstagramSendError } from '../instagram/instagram';
import { invalidateInstagramCredential } from '../instagram/instagram-accounts-repo';
import { instagramTransport, whatsappTransport } from './transport';
import { WhatsAppSendError } from '../whatsapp/whatsapp';
import { observeWhatsAppSend } from '../whatsapp/whatsapp-health';
import {
  beginReplyPart,
  claimReply,
  confirmReplyPart,
  finishReply,
  pendingReplyMessages,
  releaseCanceledReplyUsage,
  replyKey,
  retryReply,
  saveReplyDelivery,
} from '../whatsapp/whatsapp-replies-repo';
import {
  currentReply,
  DeferredWhatsAppReply,
  getReplyContext,
  replySignature,
  type Delivery,
} from './reply-context';

const { sendText, sendAudio } = whatsappTransport;

export async function processReply(env: Env, job: ChannelReplyJob, attempt: number) {
  const initial = await getReplyContext(env, job);
  if (!initial) return;
  const conversation = initial.conversation;
  const scheduled =
    conversation.last_inbound_msg_id === job.triggerMessageId &&
    conversation.reply_scheduled_for != null;
  if (scheduled && conversation.reply_scheduled_for! > Date.now()) {
    throw new DeferredWhatsAppReply(
      Math.max(1, Math.ceil((conversation.reply_scheduled_for! - Date.now()) / 1000)),
    );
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
      console.warn('[CHANNEL_SEND_UNCERTAIN]', {
        channel: job.channel ?? 'whatsapp',
        conversationId: job.conversationId,
        messageId: job.triggerMessageId,
        part: run.sending_part,
      });
      await finishReply(env.DB, job, run, { throughTrigger: true });
      return;
    }
    if (delivery?.parts && confirmed === delivery.parts.length) {
      await finishReply(env.DB, job, run, {
        throughTrigger: true,
        handoff: delivery.handoff,
        supportHandoff: delivery.supportHandoff,
        tags: delivery.tags,
        confirmed: true,
        followup: commercialAccess(initial.tenant).modules.followup,
      });
      return;
    }
    const expected = replySignature(initial.tenant, job.channel, initial.rule);
    const context = await currentReply(env, job, run, expected);
    if (!context) {
      await finishReply(env.DB, job, run, { throughTrigger: scheduled || confirmed > 0 });
      return;
    }
    const token = context.account
      ? await decryptEncryptedTenantTokenForEnv(context.account.access_token_enc, env)
      : await resolveTenantAccessToken(context.tenant, env);
    if (context.account && !token) await invalidateInstagramCredential(env.DB, context.account);
    const rows = await pendingReplyMessages(env.DB, job);
    if (!token || !rows.length) {
      await finishReply(env.DB, job, run, { throughTrigger: true });
      return;
    }
    if (rows.some((row) => !row.media_prepared)) throw new DeferredWhatsAppReply(10);

    if (delivery?.signature !== expected) {
      if (confirmed) {
        await finishReply(env.DB, job, run, { throughTrigger: true });
        return;
      }
      if (delivery) await finishPlanUsage(env, job.tenantId, 'voice', replyKey(job), true);
      delivery = null;
    }
    if (!delivery?.parts) {
      const quota = await reservePlanUsage(env, context.tenant, 'responses', replyKey(job));
      if (quota === 'limit' || quota === 'workspace_limit' || quota === 'replay') {
        await finishReply(env.DB, job, run, { throughTrigger: true });
        return;
      }
      delivery = await generateReplyDelivery(
        env,
        job,
        run,
        context.tenant,
        context.rule,
        rows,
        expected,
        context.conversation.returning_customer === 1,
      );
      if (!delivery) {
        await finishReply(env.DB, job, run, { throughTrigger: confirmed > 0 });
        if (!confirmed) await releaseCanceledReplyUsage(env.DB, job);
        return;
      }
      if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) {
        await releaseCanceledReplyUsage(env.DB, job);
        return;
      }
    }
    const parts = delivery.parts!;
    const voice =
      delivery.voiceKey && env.MEDIA_BUCKET ? await env.MEDIA_BUCKET.get(delivery.voiceKey) : null;
    const voiceBytes = voice ? new Uint8Array(await voice.arrayBuffer()) : null;
    for (let index = confirmed; index < parts.length; index++) {
      const active = await currentReply(env, job, run, expected);
      if (
        !active ||
        !(await beginReplyPart(
          env.DB,
          job,
          run,
          index,
          delivery.catalogReply ? context.tenant.bot_config : undefined,
        ))
      ) {
        await finishReply(env.DB, job, run, { throughTrigger: confirmed > 0 });
        return;
      }
      let sent: string | null;
      try {
        const recipient =
          active.conversation.wa_contact_bsuid ??
          active.conversation.wa_contact_phone ??
          active.conversation.external_contact_id;
        sent =
          job.channel === 'instagram'
            ? await instagramTransport.sendText(
                env,
                job.externalAccountId,
                token,
                job.externalContactId,
                parts[index],
              )
            : await observeWhatsAppSend(env, context.tenant, () =>
                voiceBytes
                  ? sendAudio(env, job.phoneNumberId, token, recipient, voiceBytes)
                  : sendText(env, job.phoneNumberId, token, recipient, parts[index]),
              );
        if (!sent) throw new Error('CHANNEL_SEND_NOT_CONFIRMED');
      } catch (error) {
        if (error instanceof InstagramSendError && error.accountError && context.account) {
          await invalidateInstagramCredential(env.DB, context.account);
        }
        const providerError =
          error instanceof WhatsAppSendError || error instanceof InstagramSendError;
        if (providerError && error.definitelyUnsent && error.retryable && attempt < 5) {
          await retryReply(env.DB, job, run, true);
          throw error;
        }
        const uncertain = !(providerError && error.definitelyUnsent);
        console.warn(uncertain ? '[CHANNEL_SEND_UNCERTAIN]' : '[CHANNEL_SEND_REJECTED]', {
          channel: job.channel ?? 'whatsapp',
          conversationId: job.conversationId,
          messageId: job.triggerMessageId,
          part: index,
        });
        await finishReply(env.DB, job, run, { throughTrigger: true });
        return;
      }
      if (
        !(await confirmReplyPart(
          env.DB,
          job,
          run,
          index,
          sent,
          parts[index],
          voiceBytes ? delivery.voiceKey : undefined,
        ))
      )
        return;
      confirmed++;
    }
    await finishReply(env.DB, job, run, {
      throughTrigger: true,
      handoff: delivery.handoff,
      supportHandoff: delivery.supportHandoff,
      tags: delivery.tags,
      confirmed: true,
      followup: commercialAccess(context.tenant).modules.followup,
    });
  } catch (error) {
    if (attempt >= 5) {
      await finishReply(env.DB, job, run, { throughTrigger: scheduled || confirmed > 0 });
    } else {
      await retryReply(env.DB, job, run);
    }
    throw error;
  }
}
