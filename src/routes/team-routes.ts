// Handlers HTTP finos para gestão de equipe (pazo.dev) e aceite de convite (<slug>.pazo.dev).
import type { Env } from '../shared/types';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { createSessionToken, hasAuthSecret, makeSessionCookie } from '../account';
import type { RequestPortalContext } from '../account';
import { teamPortalOrigin } from '../account';
import { resolvePortalLandingPath } from '../account';
import { tooManyRequestsError } from '../account';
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
  teamInviteRoutes,
  teamRoutes,
  updateTeamMember,
  upsertAccountTeam,
} from '../account';
import { logError, resolveRequestId } from '../shared/log';
import { requireAccountAuth } from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const noStore = { 'Cache-Control': 'no-store' };

export async function handleTeamRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute({ ...teamRoutes, ...teamInviteRoutes }, request, url);
  if (unmatched) return unmatched;

  try {
    const inspected = matchRoute(teamInviteRoutes.inspect, request, url);
    const accepted = matchRoute(teamInviteRoutes.accept, request, url);
    if (inspected || accepted) {
      // Aceite de convite: público e só no endereço da equipe.
      if (portal.kind !== 'team') {
        return jsonResponse(
          { error: 'Abra o link de convite pelo endereço exclusivo da equipe.' },
          404,
        );
      }
      if (inspected) {
        const result = await inspectTeamInvite(env.DB, portal.team, inspected.token);
        return routeResponse(teamInviteRoutes.inspect, result, result.valid ? 200 : 404, noStore);
      }
      if (accepted) return await acceptInvite(request, env, isSecure, portal, accepted.token);
    }
    return await manageTeam(request, env, url, portal);
  } catch (error) {
    if (error instanceof TeamError && error.retryAfterSeconds !== undefined) {
      throw tooManyRequestsError(error.message, error.retryAfterSeconds);
    }
    if (error instanceof AppError) throw error;
    logError('TEAM_ROUTE_ERROR', { request_id: resolveRequestId(request), error });
    return jsonResponse({ error: 'Não foi possível concluir a operação da equipe.' }, 500);
  }
}

async function acceptInvite(
  request: Request,
  env: Env,
  isSecure: boolean,
  portal: Extract<RequestPortalContext, { kind: 'team' }>,
  token: string,
): Promise<Response> {
  if (!hasAuthSecret(env.AUTH_SECRET)) {
    return jsonResponse({ error: 'Autenticação temporariamente indisponível.' }, 503);
  }
  const body = await readRouteBody(teamInviteRoutes.accept, request);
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
  return routeResponse(teamInviteRoutes.accept, { success: true, redirect }, 200, {
    'Set-Cookie': makeSessionCookie(sessionToken, isSecure),
    ...noStore,
  });
}

/** Gestão da equipe: só o titular, no painel principal. */
async function manageTeam(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (portal.kind !== 'main') {
    return jsonResponse(
      { error: 'A gestão da equipe está disponível apenas no painel principal do titular.' },
      403,
    );
  }
  const { user } = await requireAccountAuth(request, env, portal);

  if (matchRoute(teamRoutes.details, request, url)) {
    const details = await listTeamDetails(env.DB, env, url, user.id);
    return routeResponse(teamRoutes.details, details, 200, noStore);
  }
  if (matchRoute(teamRoutes.savePortal, request, url)) {
    const body = await readRouteBody(teamRoutes.savePortal, request);
    const result = await upsertAccountTeam(env.DB, user.id, body);
    return routeResponse(
      teamRoutes.savePortal,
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
  if (matchRoute(teamRoutes.checkSlug, request, url)) {
    const { slug = '' } = readRouteQuery(teamRoutes.checkSlug, url);
    const availability = await checkTeamSlugAvailability(env.DB, user.id, slug);
    return routeResponse(teamRoutes.checkSlug, availability, 200, noStore);
  }
  if (matchRoute(teamRoutes.createInvite, request, url)) {
    const body = await readRouteBody(teamRoutes.createInvite, request);
    const created = await createTeamInvite(env.DB, env, url, user, body);
    return routeResponse(teamRoutes.createInvite, { success: true, ...created }, 201, noStore);
  }
  const resend = matchRoute(teamRoutes.resendInvite, request, url);
  if (resend) {
    const resent = await resendTeamInvite(env.DB, env, url, user, resend.inviteId);
    return routeResponse(teamRoutes.resendInvite, { success: true, ...resent }, 200, noStore);
  }
  const cancel = matchRoute(teamRoutes.cancelInvite, request, url);
  if (cancel) {
    await cancelTeamInvite(env.DB, user.id, cancel.inviteId);
    return routeResponse(teamRoutes.cancelInvite, { success: true }, 200, noStore);
  }
  const update = matchRoute(teamRoutes.updateMember, request, url);
  if (update) {
    const body = await readRouteBody(teamRoutes.updateMember, request);
    await updateTeamMember(env.DB, user.id, update.memberId, body);
    return routeResponse(teamRoutes.updateMember, { success: true }, 200, noStore);
  }
  const revoke = matchRoute(teamRoutes.revokeMember, request, url);
  if (revoke) {
    await revokeTeamMember(env.DB, user.id, revoke.memberId);
    return routeResponse(teamRoutes.revokeMember, { success: true }, 200, noStore);
  }
  return null;
}
