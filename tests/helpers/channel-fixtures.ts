import type { TestContext } from 'node:test';
import type { InboundJob, InstagramInboundJob } from '../../src/shared/types';
import {
  deliver,
  seedTenantWithMultiAccounts,
  setupMultiConnectionEnv,
} from './isolation-fixtures';
import { claudeText } from './rule-fixtures';

export const CHANNELS = ['whatsapp', 'instagram'] as const;
export type TestChannel = (typeof CHANNELS)[number];

export const TENANT = 'bela-canais';
export const WA_PHONE = '1101';
export const IG_ACCOUNT = '2101';
export const CONTACT = { whatsapp: '5511977770001', instagram: '3301' } as const;
const PHOTO = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);

export interface SentMessage {
  account: string;
  token: string;
  to: string;
  text: string;
}

/** Negócio com a IA ligada em um WhatsApp e em um Instagram, com a Meta e o Claude de mentira. */
export async function channelHarness(t: TestContext, replyDelaySeconds = 0) {
  const { db, env, pending, bucket } = setupMultiConnectionEnv();
  t.after(() => db.sqlite.close());
  const clock = { now: Date.UTC(2026, 6, 15, 15, 0, 0) };
  t.mock.method(Date, 'now', () => clock.now);
  const seeded = await seedTenantWithMultiAccounts(db, env, clock.now, TENANT, 'canais@bela.test', {
    wa1: { phone: WA_PHONE, waba: '9001', token: 'tok-wa' },
    wa2: { phone: '1102', waba: '9001', token: 'tok-wa-2', aiEnabled: false },
    ig1: { externalId: IG_ACCOUNT, username: 'bela', token: 'tok-ig' },
    ig2: { externalId: '2102', username: 'bela2', token: 'tok-ig-2', aiEnabled: false },
  });
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(TENANT, seeded.ig1Id);
  db.sqlite
    .prepare('UPDATE attendance_settings SET behavior_json=? WHERE tenant_id=?')
    .run(
      JSON.stringify({ response_delay_seconds: replyDelaySeconds, split_messages: false }),
      TENANT,
    );

  const sent: SentMessage[] = [];
  const state = {
    sent,
    aiCalls: 0,
    /** Resposta da Meta ao próximo envio; sem ela, o envio dá certo. */
    onSend: undefined as ((index: number) => Response | undefined) | undefined,
  };
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('api.anthropic.com')) {
      state.aiCalls++;
      return Response.json(claudeText('O curso custa R$ 197.'));
    }
    if (url.startsWith('https://lookaside.fbsbx.com/'))
      return new Response(PHOTO, { headers: { 'content-type': 'image/jpeg' } });
    if (url.endsWith('/photo-1'))
      return Response.json({ url: 'https://lookaside.fbsbx.com/photo', mime_type: 'image/jpeg' });
    if (url.endsWith('/messages') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as {
        status?: string;
        to?: string;
        recipient?: string | { id: string };
        text?: { body: string };
        message?: { text: string };
      };
      if (body.status === 'read') return Response.json({ success: true });
      const recipient =
        typeof body.recipient === 'object' ? body.recipient.id : (body.recipient ?? body.to);
      sent.push({
        account: url.split('/').at(-2)!,
        token: new Headers(init.headers).get('authorization')!.replace('Bearer ', ''),
        to: recipient!,
        text: body.text?.body ?? body.message!.text,
      });
      const id = `out-${sent.length}`;
      return state.onSend?.(sent.length) ?? Response.json({ messages: [{ id }], message_id: id });
    }
    return Response.json({});
  });

  const accountId = { whatsapp: seeded.wa1Id, instagram: seeded.ig1Id };
  const one = (sql: string, ...params: (string | number)[]) => {
    const row = db.sqlite.prepare(sql).get(...params);
    return row ? { ...row } : undefined;
  };
  return {
    db,
    env,
    pending,
    bucket,
    clock,
    state,
    cookie: seeded.cookie,
    accountId,
    one,
    messages: (channel: TestChannel) =>
      db.sqlite
        .prepare(
          'SELECT direction,body,status FROM messages WHERE tenant_id=? AND channel=? ORDER BY id',
        )
        .all(TENANT, channel)
        .map((row) => ({ ...row })),
    conversation: (channel: TestChannel) =>
      one(
        `SELECT id,ai_paused,handoff_reason,reply_scheduled_for FROM conversations
         WHERE tenant_id=? AND channel=?`,
        TENANT,
        channel,
      ) as {
        id: string;
        ai_paused: number;
        handoff_reason: string | null;
        reply_scheduled_for: number | null;
      },
    account: (channel: TestChannel) =>
      one(
        `SELECT status,health_status,access_token_enc IS NOT NULL AS has_token,connection_version,
           ai_enabled
         FROM channel_accounts WHERE id=?`,
        accountId[channel],
      ),
    /** Conversa já aberta pelo cliente, sem passar pela IA. */
    openConversation(channel: TestChannel, contact: string = CONTACT[channel], lastInboundMs = 0) {
      const at = new Date(clock.now - lastInboundMs).toISOString();
      const id = `conv-${channel}`;
      db.sqlite
        .prepare(
          `INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,last_inbound_at)
           VALUES(?,?,?,?,?,?)`,
        )
        .run(id, TENANT, channel, accountId[channel], contact, at);
      db.sqlite
        .prepare(
          `INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,
             direction,external_message_id,body,status,provider_received_at)
           VALUES(?,?,?,?,?,'in',?,'Oi','answered',?)`,
        )
        .run(TENANT, channel, accountId[channel], id, contact, `in-${channel}`, at);
      db.sqlite.prepare('UPDATE conversations SET last_inbound_at=? WHERE id=?').run(at, id);
      return id;
    },
    inbound(
      channel: TestChannel,
      id: string,
      options: { photo?: true; text?: string; timestampMs?: number } = {},
    ): InboundJob | InstagramInboundJob {
      const common = {
        tenantId: TENANT,
        channelAccountId: accountId[channel],
        connectionVersion: 1,
        traceId: 'trace-1',
      };
      const text = options.photo ? null : (options.text ?? 'Quanto custa o curso?');
      const timestampMs = options.timestampMs ?? clock.now;
      return channel === 'instagram'
        ? {
            ...common,
            channel,
            externalAccountId: IG_ACCOUNT,
            externalContactId: CONTACT.instagram,
            externalMessageId: id,
            timestampMs,
            text,
            attachments: options.photo
              ? [{ type: 'image', url: 'https://lookaside.fbsbx.com/photo' }]
              : [],
          }
        : ({
            ...common,
            channel,
            phoneNumberId: WA_PHONE,
            wabaId: '9001',
            from: CONTACT.whatsapp,
            contactName: 'Ana',
            waMessageId: id,
            timestamp: Math.floor(timestampMs / 1000),
            type: options.photo ? 'image' : 'text',
            text,
            ...(options.photo ? { mediaId: 'photo-1' } : {}),
          } as InboundJob);
    },
    deliver: (job: Parameters<typeof deliver>[1], attempts = 1) => deliver(env, job, attempts),
  };
}

export type ChannelHarness = Awaited<ReturnType<typeof channelHarness>>;
