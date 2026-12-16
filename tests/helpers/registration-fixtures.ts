import assert from 'node:assert/strict';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import type { MockD1Database } from './d1-mock';
import { createRegistrationVerification } from '../../src/account/registration-verification';

export function createTestEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: {
      send: async () => {},
      sendBatch: async () => {},
    } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta_app_secret_primary,meta_app_secret_secondary',
    WA_VERIFY_TOKEN: 'verify_token_test',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    WA_LAB_TOKEN: 'wa_lab_fallback_token',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'claude-haiku-5-5',
    CLAUDE_EFFORT: 'low',
    META_APP_ID: '123456789012345',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    ...overrides,
  };
}

export async function registerTestAccount(
  env: Env,
  email: string,
  password = 'password123',
  origin = 'https://pazo.test',
) {
  const code = await createRegistrationVerification(env.DB, email.toLowerCase(), env.AUTH_SECRET!);
  const verify = await worker.fetch(
    new Request(`${origin}/api/auth/register/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, code }),
    }),
    env,
  );
  assert.equal(verify.status, 200);
  const verificationToken = ((await verify.json()) as any).verificationToken;
  return worker.fetch(
    new Request(`${origin}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, confirmPassword: password, verificationToken }),
    }),
    env,
  );
}
