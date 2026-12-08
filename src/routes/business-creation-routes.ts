import {
  authenticateAccount,
  consumeRateLimit,
  isSuperAdminAuthorized,
  tooManyRequestsError,
  type RequestPortalContext,
} from '../account';
import { runCreationStep } from '../app/business-creation';
import { creationStepBody } from '../app/business-creation-contract';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const STEP_BODY_LIMIT = 16 * 1024;

/** Cada passo chama o Sonnet: um teto por pessoa segura o custo de quem fica testando. */
const CREATION_STEP_LIMIT = {
  scope: 'business_creation_step',
  maxAttempts: 60,
  windowSeconds: 60 * 60,
  lockoutSeconds: 60 * 60,
};

export async function handleBusinessCreationRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname !== '/api/business-creation/step') return null;
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const { user } = await authenticateAccount(request, env, portal);
  if (portal.kind !== 'main' || isSuperAdminAuthorized(user.email, user.role, env)) {
    throw new AppError(
      403,
      'CREATION_FORBIDDEN',
      'Novos negócios são criados pelo titular da conta.',
    );
  }
  const limit = await consumeRateLimit(env.DB, CREATION_STEP_LIMIT, `user:${user.id}`);
  if (!limit.allowed) {
    throw tooManyRequestsError(
      'Foram muitas tentativas seguidas. Espere um pouco e tente de novo.',
      limit.retryAfterSeconds,
    );
  }
  const body = await readJsonBody(request, creationStepBody, STEP_BODY_LIMIT);
  return jsonResponse(await runCreationStep(env, body.turns), 200, {
    'cache-control': 'no-store',
  });
}
