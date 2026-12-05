// Handlers HTTP finos para gestão de equipe (pazo.dev) e aceite de convite (<slug>.pazo.dev).
import type { Env } from '../shared/types';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { authenticateAccount } from '../account';
import {
  createSessionToken,
  hasAuthSecret,
  isSuperAdminAuthorized,
  makeSessionCookie,
} from '../account';
import type { RequestPortalContext } from '../account';
import { teamPortalOrigin } from '../account';
import { resolvePortalLandingPath } from '../account';
import { tooManyRequestsResponse } from '../account';
import {
  acceptTeamInvite,
  cancelTeamInvite,
  checkTeamSlugAvailability,
  createTeamInvite,
  inspectTeamInvite,
  listTeamDetails,
  resendTeamInvite,
  revokeTeamMember,
  TeamError,
  updateTeamMember,
  upsertAccountTeam,
} from '../account';

import {
  teamInviteAcceptBody,
  teamInviteBody,
  teamMemberBody,
  teamPortalBody,
  type TeamDetailsResponse,
  type TeamSlugAvailabilityResponse,
} from '../account';
import { logError, resolveRequestId } from '../shared/log';

const noStore = { 'Cache-Control': 'no-store' };
const teamBodyLimit = 32 * 1024;

export async function handleTeamRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/team' && !path.startsWith('/api/team/')) return null;

  try {
    // 1) Rotas públicas de aceite de convite (exclusivas do subdomínio da equipe)
    const inviteInspectMatch = path.match(/^\/api\/team\/invite\/([^/]+)$/);
    if (inviteInspectMatch?.[1]) {
      if (portal.kind !== 'team') {
        return jsonResponse(
          { error: 'Abra o link de convite pelo endereço exclusivo da equipe.' },
          404,
        );
      }
      if (request.method !== 'GET') return jsonResponse({ error: 'Método não permitido.' }, 405);
      const token = decodeURIComponent(inviteInspectMatch[1]);
      const result = await inspectTeamInvite(env.DB, portal.team, token);
      return jsonResponse(result, result.valid ? 200 : 404, noStore);
    }

    const inviteAcceptMatch = path.match(/^\/api\/team\/invite\/([^/]+)\/accept$/);
    if (inviteAcceptMatch?.[1]) {
      if (portal.kind !== 'team') {
        return jsonResponse(
          { error: 'Abra o link de convite pelo endereço exclusivo da equipe.' },
          404,
        );
      }
      if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      if (!hasAuthSecret(env.AUTH_SECRET)) {
        return jsonResponse({ error: 'Autenticação temporariamente indisponível.' }, 503);
      }
      const token = decodeURIComponent(inviteAcceptMatch[1]);
      const body = await readJsonBody(request, teamInviteAcceptBody, teamBodyLimit);
      const { user } = await acceptTeamInvite(env.DB, portal.team, token, body);
      const redirect = await resolvePortalLandingPath(env.DB, user, portal);
      const sessionToken = await createSessionToken(
        {
          userId: user.id,
          userSlug: user.slug,
          tenantId: '',
          activeWorkspaceSlug: '',
          teamId: portal.team.id,
          email: user.email,
          name: user.name,
          role: user.role,
          sessionVersion: user.session_version ?? 1,
        },
        env.AUTH_SECRET,
      );
      return jsonResponse({ success: true, redirect }, 200, {
        'Set-Cookie': makeSessionCookie(sessionToken, isSecure),
        ...noStore,
      });
    }

    // 2) Rotas de gestão de equipe (exclusivas do titular no domínio principal)
    if (portal.kind !== 'main') {
      return jsonResponse(
        { error: 'A gestão da equipe está disponível apenas no painel principal do titular.' },
        403,
      );
    }

    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    const { user } = account;
    if (isSuperAdminAuthorized(user.email, user.role, env)) {
      return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
    }

    if (path === '/api/team') {
      if (request.method === 'GET') {
        return jsonResponse(
          (await listTeamDetails(env.DB, env, url, user.id)) satisfies TeamDetailsResponse,
          200,
          noStore,
        );
      }
      if (request.method === 'PUT') {
        const body = await readJsonBody(request, teamPortalBody, teamBodyLimit);
        const result = await upsertAccountTeam(env.DB, user.id, body);
        return jsonResponse(
          {
            success: true,
            team: result.team,
            portalUrl: teamPortalOrigin(url, env, result.team.slug),
            created: result.created,
            slugChanged: result.slugChanged,
          },
          result.created ? 201 : 200,
          noStore,
        );
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    if (path === '/api/team/slug-check' && request.method === 'GET') {
      const slug = url.searchParams.get('slug') ?? '';
      return jsonResponse(
        (await checkTeamSlugAvailability(
          env.DB,
          user.id,
          slug,
        )) satisfies TeamSlugAvailabilityResponse,
        200,
        noStore,
      );
    }

    if (path === '/api/team/invites' && request.method === 'POST') {
      const body = await readJsonBody(request, teamInviteBody, teamBodyLimit);
      const created = await createTeamInvite(env.DB, env, url, user, body);
      return jsonResponse({ success: true, ...created }, 201, noStore);
    }

    const resendMatch = path.match(/^\/api\/team\/invites\/([^/]+)\/resend$/);
    if (resendMatch?.[1] && request.method === 'POST') {
      const resent = await resendTeamInvite(
        env.DB,
        env,
        url,
        user,
        decodeURIComponent(resendMatch[1]),
      );
      return jsonResponse({ success: true, ...resent }, 200, noStore);
    }

    const inviteDeleteMatch = path.match(/^\/api\/team\/invites\/([^/]+)$/);
    if (inviteDeleteMatch?.[1] && request.method === 'DELETE') {
      await cancelTeamInvite(env.DB, user.id, decodeURIComponent(inviteDeleteMatch[1]));
      return jsonResponse({ success: true }, 200, noStore);
    }

    const memberMatch = path.match(/^\/api\/team\/members\/([^/]+)$/);
    if (memberMatch?.[1]) {
      const memberId = decodeURIComponent(memberMatch[1]);
      if (request.method === 'PATCH') {
        const body = await readJsonBody(request, teamMemberBody, teamBodyLimit);
        await updateTeamMember(env.DB, user.id, memberId, body);
        return jsonResponse({ success: true }, 200, noStore);
      }
      if (request.method === 'DELETE') {
        await revokeTeamMember(env.DB, user.id, memberId);
        return jsonResponse({ success: true }, 200, noStore);
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof TeamError && error.retryAfterSeconds !== undefined)
      return tooManyRequestsResponse(error.message, error.retryAfterSeconds);
    if (error instanceof AppError) throw error;
    logError('TEAM_ROUTE_ERROR', { request_id: resolveRequestId(request), error });
    return jsonResponse({ error: 'Não foi possível concluir a operação da equipe.' }, 500);
  }
}
