import assert from 'node:assert/strict';
import worker from '../../src/index';
import type { RuleBehavior } from '../../src/rules/contract';
import type { Env, QueueJob, WhatsAppReplyJob } from '../../src/shared/types';
import { serviceRule, claudeText } from './rule-fixtures';
import { api } from './account-fixtures';

export type MockClaudeReply = string | ((body: any, callIndex: number) => Record<string, unknown>);

export function mockNetwork(reply: MockClaudeReply = 'Resposta de demonstração', fail = false) {
  const original = globalThis.fetch;
  const calls: { url: string; body: any }[] = [];
  let aiCall = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes('anthropic')) {
      if (fail) return new Response('unavailable', { status: 503 });
      if (typeof reply === 'function') return Response.json(reply(body, ++aiCall));
      return Response.json(claudeText(reply));
    }
    if (url.endsWith('/messages'))
      return new Response(JSON.stringify({ messages: [{ id: 'sent-' + crypto.randomUUID() }] }));
    throw new Error('Unexpected external request: ' + url);
  };
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

export async function queueJob(env: Env, job: QueueJob, attempts = 1) {
  let retried = false;
  let acked = false;
  await worker.queue(
    {
      messages: [
        {
          body: job,
          attempts,
          ack() {
            acked = true;
          },
          retry() {
            retried = true;
          },
        },
      ],
    } as any,
    env,
  );
  return { retried, acked };
}

export function inbound(env: Env, id: string, messageId = crypto.randomUUID(), text = 'Olá') {
  return queueJob(env, {
    phoneNumberId: 'phone-' + id,
    from: '5511999999999',
    channel: 'whatsapp' as const,
    waMessageId: messageId,
    type: 'text',
    text,
  });
}

export async function setChannelConfig(
  env: Env,
  cookie: string,
  _channel: string,
  patch: { rule_id?: string | null; allow_catalog_actions?: boolean },
) {
  const profilesRes = await api(env, '/api/attendance/profiles', cookie);
  if (!profilesRes.ok) return profilesRes;
  const { profiles } = (await profilesRes.json()) as any;
  const profile = profiles.find((p: any) => p.isDefault) ?? profiles[0];
  const path = '/api/attendance/profiles/' + profile.id + '/rule';
  const body = {
    ruleId: Object.hasOwn(patch, 'rule_id') ? (patch.rule_id ?? null) : (profile.ruleId ?? null),
    allowCatalogActions: Object.hasOwn(patch, 'allow_catalog_actions')
      ? patch.allow_catalog_actions === true
      : profile.allowCatalogActions === true,
    expectedRevision: profile.revision,
  };
  const initial = await api(env, path, cookie, body, 'PUT');
  if (initial.status !== 409) return initial;
  const result = (await initial.clone().json()) as {
    code?: string;
    impact?: { impactId?: string };
  };
  return result.code === 'IMPACT_REVIEW_REQUIRED' && result.impact?.impactId
    ? api(env, path, cookie, { ...body, impactId: result.impact.impactId }, 'PUT')
    : initial;
}

export async function setLinkedRuleBehavior(
  env: Env,
  cookie: string,
  _channel: string,
  behavior: RuleBehavior,
) {
  const { profiles } = (await (await api(env, '/api/attendance/profiles', cookie)).json()) as any;
  const profile = profiles?.find((p: any) => p.isDefault) ?? profiles?.[0];
  if (!profile?.ruleId) {
    const path = '/api/attendance/settings';
    const { settings } = (await (await api(env, path, cookie)).json()) as any;
    const response = await api(env, path, cookie, { ...settings, behavior }, 'PUT');
    assert.equal(response.status, 200, await response.clone().text());
    return { ...serviceRule, behavior };
  }
  const path = '/api/rules/' + profile.ruleId;
  const { rule } = (await (await api(env, path, cookie)).json()) as any;
  const patch = { updated_at: rule.updated_at, behavior };
  let response = await api(env, path, cookie, patch, 'PATCH');
  if (response.status === 409) {
    const review = (await response.json()) as any;
    assert.equal(review.code, 'RULE_CONFIRMATION');
    response = await api(
      env,
      path,
      cookie,
      { ...patch, confirmation: review.confirmation },
      'PATCH',
    );
  }
  assert.equal(response.status, 200);
  return ((await response.json()) as any).rule;
}

export function captureReplyJobs(env: Env) {
  const jobs: Array<{ job: WhatsAppReplyJob; delay: number }> = [];
  env.INBOX.send = async (job, options) => {
    assert.ok('kind' in job && job.kind === 'reply');
    jobs.push({ job, delay: options?.delaySeconds ?? 0 });
  };
  return jobs;
}
