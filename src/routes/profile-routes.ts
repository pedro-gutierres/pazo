import type { Env } from '../shared/types';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { createSessionToken, hashPassword, makeSessionCookie } from '../account';
import { authenticateAccount, workspacePermissions } from '../account';
import { profileRoutes } from '../account';
import {
  AUTH_RATE_LIMITS,
  confirmEmailChange,
  peekRateLimit,
  requestEmailChange,
  requireCurrentPassword,
  tooManyPasswordAttempts,
} from '../account';
import type { RequestPortalContext } from '../account';
import { requireBusiness } from '../app/workspace/workspace-session';
import { updateBusinessProfile, resetUserPassword, updateUserName } from '../account';
import { serializeWorkspaceSummary, buildWhatsAppConnectionStatus } from './workspace-common';
import { logError } from '../shared/log';
import { requireWorkspaceManager } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleProfileRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(profileRoutes, request, url);
  if (unmatched) return unmatched;

  // 1) DADOS CADASTRAIS E PERFIL DO NEGÓCIO
  if (url.pathname === profileRoutes.business.path) {
    if (matchRoute(profileRoutes.business, request, url)) {
      const {
        tenant,
        user,
        canManageWorkspace,
        portal: activePortal,
      } = await requireWorkspaceManager(request, env, portal);

      const { canManageBilling: isOwner } = await workspacePermissions(
        env.DB,
        tenant,
        user.id,
        activePortal,
      );

      return routeResponse(profileRoutes.business, {
        business: serializeWorkspaceSummary(tenant),
        whatsapp: buildWhatsAppConnectionStatus(tenant, env, url.origin),
        canManageWorkspace,
        isOwner,
        workspaceSlug: tenant.slug || tenant.id,
        userSlug: user.slug || undefined,
      });
    }

    if (matchRoute(profileRoutes.updateBusiness, request, url)) {
      const { tenant: current } = await requireWorkspaceManager(request, env, portal);

      const body = await readRouteBody(profileRoutes.updateBusiness, request);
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

        const updated = await updateBusinessProfile(env.DB, current.id, {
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

        const tenant = await requireBusiness(env.DB, current.id);
        return routeResponse(profileRoutes.updateBusiness, {
          success: true,
          business: serializeWorkspaceSummary(tenant),
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        logError('API_ROUTE_FAILED', {
          tenant_id: current.id,
          error: err,
          details: { method: 'PATCH', route: '/api/business/profile' },
        });
        return jsonResponse({ error: 'Erro ao atualizar os dados cadastrais do negócio.' }, 500);
      }
    }

    return null;
  }

  if (matchRoute(profileRoutes.updateName, request, url)) {
    const { user } = await authenticateAccount(request, env, portal);
    const body = await readRouteBody(profileRoutes.updateName, request);
    const name = await updateUserName(env.DB, user.id, body.name ?? '');
    return routeResponse(profileRoutes.updateName, { success: true, name });
  }

  if (matchRoute(profileRoutes.requestEmailCode, request, url)) {
    const account = await authenticateAccount(request, env, portal);
    const body = await readRouteBody(profileRoutes.requestEmailCode, request);
    const sent = await requestEmailChange(env, account, body);
    return routeResponse(profileRoutes.requestEmailCode, sent);
  }

  if (matchRoute(profileRoutes.updateEmail, request, url)) {
    const account = await authenticateAccount(request, env, portal);
    const body = await readRouteBody(profileRoutes.updateEmail, request);
    const { email, sessionVersion } = await confirmEmailChange(env, account, body);
    const refreshedToken = await createSessionToken(
      { ...account.session, email, sessionVersion },
      env.AUTH_SECRET,
    );
    return routeResponse(profileRoutes.updateEmail, { success: true, email }, 200, {
      'Set-Cookie': makeSessionCookie(refreshedToken, isSecure),
    });
  }

  // 2) ALTERAR PRÓPRIA SENHA (PBKDF2)
  if (matchRoute(profileRoutes.updatePassword, request, url)) {
    const account = await authenticateAccount(request, env, portal);
    const dbUser = account.user;

    try {
      // 429 cedo, antes de ler o corpo de quem já está bloqueado.
      const status = await peekRateLimit(
        env.DB,
        AUTH_RATE_LIMITS.PASSWORD_CHANGE_USER,
        String(dbUser.id),
      );
      if (!status.allowed) throw tooManyPasswordAttempts(status.retryAfterSeconds);

      const body = await readRouteBody(profileRoutes.updatePassword, request);
      const currentPassword = body.currentPassword ?? '';
      const newPassword = body.newPassword ?? '';

      if (!currentPassword || !newPassword) {
        return jsonResponse({ error: 'Informe a senha atual e a nova senha.' }, 400);
      }
      if (newPassword.length < 8 || newPassword.length > 256) {
        return jsonResponse({ error: 'A nova senha deve ter entre 8 e 256 caracteres.' }, 400);
      }

      await requireCurrentPassword(env, dbUser, currentPassword);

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

      return routeResponse(profileRoutes.updatePassword, { success: true }, 200, {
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
