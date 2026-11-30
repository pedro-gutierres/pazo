import { decryptEncryptedTenantTokenForEnv } from '../../account/auth';
import type { Env } from '../../shared/types';
import { ingestInbound } from '../core/inbound';
import type { InstagramAccount } from './instagram-accounts-repo';
import { instagramGraphGet, instagramId } from './instagram';

export async function instagramWebhookStatus(env: Env, account: InstagramAccount | null) {
  if (account?.status !== 'connected') return { status: 'disconnected' };
  try {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    if (!token) return { status: 'credential_unavailable' };
    const { data } = await instagramGraphGet<{
      data?: {
        id?: string | number;
        app_id?: string | number;
        application?: { id?: string | number };
        subscribed_fields?: string[];
      }[];
    }>(
      `/${account.external_account_id}/subscribed_apps`,
      token,
      'verify_instagram_webhook_subscription',
    );
    if (!Array.isArray(data)) return { status: 'unrecognized_response' };
    const appId = env.META_APP_ID?.trim();
    const matching = data.find((entry) =>
      [entry.id, entry.app_id, entry.application?.id].some((id) => id && String(id) === appId),
    );
    const entriesWithFields = data.filter((entry) => Array.isArray(entry.subscribed_fields));
    return {
      status: matching ? 'subscribed' : data.length ? 'app_not_identified' : 'no_subscriptions',
      subscriptions: data.length,
      messages: matching?.subscribed_fields?.includes('messages') ?? null,
      anyMessages: entriesWithFields.length
        ? entriesWithFields.some((entry) => entry.subscribed_fields?.includes('messages'))
        : null,
      responseFields: [...new Set(data.flatMap((entry) => Object.keys(entry)))],
    };
  } catch {
    return { status: 'verification_failed' };
  }
}

interface InboxConversation {
  id: string;
  participants?: { data?: { id?: string; username?: string }[] };
}

async function findInstagramConversation(
  account: InstagramAccount,
  token: string,
  username: string,
) {
  const query = new URLSearchParams({
    platform: 'instagram',
    fields: 'id,participants{id,username}',
    limit: '25',
  });
  const { data, paging } = await instagramGraphGet<{
    data?: InboxConversation[];
    paging?: { next?: string };
  }>(
    `/${account.external_account_id}/conversations?${query}`,
    token,
    'list_instagram_conversations',
  );
  if (!Array.isArray(data)) throw new Error('INSTAGRAM_CONVERSATIONS_INVALID');
  for (const entry of data) {
    const contact = entry.participants?.data?.find(
      (item) => item.username?.toLowerCase() === username,
    );
    const contactId = instagramId(contact?.id);
    if (contactId && contactId !== account.external_account_id && entry.id) {
      return {
        conversation: { id: entry.id, contactId },
        count: data.length,
        hasMore: Boolean(paging?.next),
      };
    }
  }
  return { conversation: null, count: data.length, hasMore: Boolean(paging?.next) };
}

export async function instagramConversationStatus(
  env: Env,
  account: InstagramAccount | null,
  contact: string,
) {
  if (account?.status !== 'connected') return { status: 'disconnected' };
  try {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    if (!token) return { status: 'credential_unavailable' };
    const { conversation, count, hasMore } = await findInstagramConversation(
      account,
      token,
      contact,
    );
    if (!conversation) return { status: 'contact_not_listed', conversations: count, hasMore };
    const { is_owner: isOwner } = await instagramGraphGet<{ is_owner?: boolean }>(
      `/${encodeURIComponent(conversation.id)}?fields=is_owner`,
      token,
      'read_instagram_conversation_owner',
    ).catch(() => ({ is_owner: undefined }));
    return { status: 'contact_listed', isOwner: isOwner ?? null };
  } catch {
    return { status: 'verification_failed' };
  }
}

export async function recoverInstagramText(
  env: Env,
  account: InstagramAccount | null,
  username: string,
) {
  if (account?.status !== 'connected' || !account.connected_at) return 'disconnected';
  const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
  if (!token) return 'disconnected';
  const { conversation } = await findInstagramConversation(account, token, username);
  if (!conversation) return 'not_found';

  const { data } = await instagramGraphGet<{
    data?: { id?: string; from?: { id?: string }; message?: string; created_time?: string }[];
  }>(
    `/${encodeURIComponent(conversation.id)}/messages?fields=id,from,message,created_time&limit=20`,
    token,
    'read_instagram_inbox_messages',
  );

  const connectedAt = Date.parse(account.connected_at);
  const now = Date.now();
  const recent = (data ?? [])
    .filter(
      ({ id, from, message }) =>
        typeof id === 'string' &&
        !!id.trim() &&
        id.length <= 512 &&
        from?.id === conversation.contactId &&
        typeof message === 'string' &&
        !!message.trim(),
    )
    .map((item) => ({ ...item, timestampMs: Date.parse(item.created_time ?? '') }))
    .filter((item) => item.timestampMs >= connectedAt && item.timestampMs <= now + 60_000)
    .sort((a, b) => b.timestampMs - a.timestampMs)[0];
  if (!recent?.id || !recent.message) return 'not_found';

  const saved = await ingestInbound(
    env,
    {
      channel: 'instagram',
      tenantId: account.tenant_id,
      channelAccountId: account.id,
      connectionVersion: account.connection_version,
      externalAccountId: account.external_account_id,
      externalContactId: conversation.contactId,
      externalMessageId: recent.id,
      timestampMs: recent.timestampMs,
      text: recent.message.slice(0, 10_000),
      attachments: [],
    },
    1,
    { skipReply: true },
  );
  return saved ? 'recovered' : 'disconnected';
}
