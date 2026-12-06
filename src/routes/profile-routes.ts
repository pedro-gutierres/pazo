import type { Env } from '../shared/types';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { createSessionToken, hashPassword, makeSessionCookie, verifyPassword } from '../account';
import { authenticateAccount, workspacePermissions } from '../account';
import { accountEmailBody, accountPasswordBody, businessProfileBody } from '../account';
import {
  AUTH_RATE_LIMITS,
  consumeRateLimit,
  clearRateLimit,
  peekRateLimit,
  tooManyRequestsResponse,
} from '../account';
import type { RequestPortalContext } from '../account';
import { getTenantById } from '../app/tenant';
import {
  updateBusinessProfile,
  resetUserPassword,
  updateUserEmailAndBumpSession,
} from '../account';
import {
  requireActiveWorkspaceUser,
  serializeWorkspaceSummary,
  buildWhatsAppConnectionStatus,
} from './workspace-common';
import { logError } from '../shared/log';

const profileBodyLimit = 32 * 1024;

export async function handleProfileRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  // 1) DADOS CADASTRAIS E PERFIL DO NEGÓCIO
  if (url.pathname === '/api/business/profile') {
    if (request.method === 'GET') {
      const check = await requireActiveWorkspaceUser(request, env, true, isSecure, portal);
      if ('response' in check) return check.response;
      const { dbUser, canManageWorkspace, portal: activePortal } = check.auth;

      const tenant = await getTenantById(env.DB, dbUser.tenant_id);
      if (!tenant) {
        return jsonResponse({ error: 'Negócio não encontrado.' }, 404);
      }

      const { canManageBilling: isOwner } = await workspacePermissions(
        env.DB,
        tenant,
        dbUser.id,
        activePortal,
      );

      return jsonResponse({
        business: serializeWorkspaceSummary(tenant),
        whatsapp: buildWhatsAppConnectionStatus(tenant, env, url.origin),
        canManageWorkspace,
        isOwner,
        workspaceSlug: tenant.slug || tenant.id,
        userSlug: dbUser.slug || undefined,
      });
    }

    if (request.method === 'PATCH') {
      const check = await requireActiveWorkspaceUser(request, env, true, isSecure, portal);
      if ('response' in check) return check.response;
      const { dbUser } = check.auth;

      const body = await readJsonBody(request, businessProfileBody, profileBodyLimit);
      try {
        if (body.name !== undefined) {
          const cleanName = body.name.trim();
          if (!cleanName) {
            return jsonResponse({ error: 'O nome do negócio não pode ficar vazio.' }, 400);
          }
          if (cleanName.length > 120) {
            return jsonResponse(
              { error: 'Nome do negócio muito longo (máx. 120 caracteres).' },
              400,
            );
          }
        }

        const contactEmail = body.contact_email?.trim();
        if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
          return jsonResponse({ error: 'E-mail administrativo inválido.' }, 400);
        }

        const updated = await updateBusinessProfile(env.DB, dbUser.tenant_id, {
          name: body.name,
          legalName: body.legal_name,
          cnpj: body.cnpj,
          adminPhone: body.admin_phone,
          responsibleName: body.responsible_name,
          contactEmail: body.contact_email,
        });

        if (!updated) {
          return jsonResponse({ error: 'Negócio não encontrado ou sem alterações.' }, 404);
        }

        const tenant = await getTenantById(env.DB, dbUser.tenant_id);
        return jsonResponse({
          success: true,
          business: tenant ? serializeWorkspaceSummary(tenant) : null,
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        logError('API_ROUTE_FAILED', {
          tenant_id: dbUser.tenant_id,
          error: err,
          details: { method: 'PATCH', route: '/api/business/profile' },
        });
        return jsonResponse({ error: 'Erro ao atualizar os dados cadastrais do negócio.' }, 500);
      }
    }

    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  if (url.pathname === '/api/account/email' && request.method === 'PATCH') {
    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    if (account.portal.kind === 'team') {
      return jsonResponse(
        { error: 'A alteração de e-mail é feita pelo titular ou no painel principal.' },
        403,
      );
    }
    const body = await readJsonBody(request, accountEmailBody, profileBodyLimit);
    try {
      const email = (body.email ?? '').trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
      const nextSessionVersion = await updateUserEmailAndBumpSession(
        env.DB,
        account.user.id,
        email,
      );
      if (!nextSessionVersion) {
        return jsonResponse({ error: 'Não foi possível atualizar o e-mail.' }, 500);
      }
      const refreshedToken = await createSessionToken(
        {
          ...account.session,
          email,
          sessionVersion: nextSessionVersion,
        },
        env.AUTH_SECRET,
      );
      return jsonResponse({ success: true, email }, 200, {
        'Set-Cookie': makeSessionCookie(refreshedToken, isSecure),
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (String(err).includes('UNIQUE'))
        return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
      return jsonResponse({ error: 'Não foi possível atualizar o e-mail.' }, 500);
    }
  }

  // 2) ALTERAR PRÓPRIA SENHA (PBKDF2)
  if (url.pathname === '/api/account/password' && request.method === 'POST') {
    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    const dbUser = account.user;

    try {
      const userKey = String(dbUser.id);
      // 429 cedo para quem já está bloqueado; depois a tentativa é reservada de forma
      // atômica antes de conferir a senha atual, e quem acerta zera a conta.
      const policy = AUTH_RATE_LIMITS.PASSWORD_CHANGE_USER;
      const tooManyChanges = (retryAfterSeconds: number) =>
        tooManyRequestsResponse(
          'Muitas tentativas incorretas de senha. Aguarde alguns minutos antes de tentar novamente.',
          retryAfterSeconds,
        );
      const status = await peekRateLimit(env.DB, policy, userKey);
      if (!status.allowed) return tooManyChanges(status.retryAfterSeconds);

      const body = await readJsonBody(request, accountPasswordBody, profileBodyLimit);
      const currentPassword = body.currentPassword ?? '';
      const newPassword = body.newPassword ?? '';

      if (!currentPassword || !newPassword) {
        return jsonResponse({ error: 'Informe a senha atual e a nova senha.' }, 400);
      }
      if (newPassword.length < 8 || newPassword.length > 256) {
        return jsonResponse({ error: 'A nova senha deve ter entre 8 e 256 caracteres.' }, 400);
      }

      const limit = await consumeRateLimit(env.DB, policy, userKey);
      if (!limit.allowed) return tooManyChanges(limit.retryAfterSeconds);

      const validCurrent = await verifyPassword(currentPassword, dbUser.password_hash);
      if (!validCurrent) {
        return jsonResponse({ error: 'Senha atual incorreta.' }, 400);
      }

      await clearRateLimit(env.DB, policy, userKey);

      const newHash = await hashPassword(newPassword);
      const nextSessionVersion = await resetUserPassword(env.DB, dbUser.id, newHash);
      if (!nextSessionVersion) {
        return jsonResponse({ error: 'Não foi possível atualizar a senha.' }, 500);
      }

      // Reemite o cookie para a sessão atual enquanto revoga imediatamente todas as outras sessões.
      const refreshedToken = await createSessionToken(
        {
          ...account.session,
          sessionVersion: nextSessionVersion,
        },
        env.AUTH_SECRET,
      );

      return jsonResponse({ success: true }, 200, {
        'Set-Cookie': makeSessionCookie(refreshedToken, isSecure),
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'POST', route: '/api/account/password' },
      });
      return jsonResponse({ error: 'Erro ao alterar senha.' }, 500);
    }
  }

  return null;
}
