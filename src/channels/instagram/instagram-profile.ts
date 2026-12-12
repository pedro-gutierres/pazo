import { logWarn } from '../../shared/log';
import { instagramGraph, instagramId } from './instagram';

type InstagramProfile = { username: string | null; name: string | null };
type GraphPage = {
  id?: string;
  access_token?: string;
  instagram_business_account?: { id?: string };
};

const noProfile: InstagramProfile = { username: null, name: null };

async function graphGet(path: string, token: string, stage: string) {
  try {
    const response = await fetch(instagramGraph + path, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) return { ok: true as const, body: await response.json<unknown>() };
    const failure = await response
      .json<{ error?: { code?: number; error_subcode?: number } }>()
      .catch(() => null);
    logWarn('INSTAGRAM_PROFILE_UNAVAILABLE', {
      channel: 'instagram',
      details: {
        stage,
        status: response.status,
        code: failure?.error?.code ?? 0,
        subcode: failure?.error?.error_subcode ?? 0,
      },
    });
  } catch (error) {
    logWarn('INSTAGRAM_PROFILE_UNAVAILABLE', { channel: 'instagram', details: { stage }, error });
  }
  return { ok: false as const };
}

function readProfile(body: unknown): InstagramProfile {
  const profile = (body ?? {}) as { username?: unknown; name?: unknown };
  return {
    username: typeof profile.username === 'string' ? profile.username.slice(0, 100) : null,
    name: typeof profile.name === 'string' ? profile.name.slice(0, 160) : null,
  };
}

/**
 * Chave da Página ligada ao perfil do Instagram. Com a conexão pelo Facebook, a Meta só
 * entrega o perfil de quem mandou DM com a chave da Página (exige `pages_read_engagement`).
 * A chave do usuário do sistema lista a Página em `/me/assigned_pages`; a de usuário, em
 * `/me/accounts`.
 */
async function linkedPageToken(token: string, instagramAccountId: string) {
  const fields = 'fields=id,access_token,instagram_business_account&limit=25';
  for (const edge of ['/me/assigned_pages', '/me/accounts']) {
    const result = await graphGet(`${edge}?${fields}`, token, 'list_pages');
    if (!result.ok) continue;
    const pages = ((result.body as { data?: GraphPage[] }).data ?? []).filter(
      (page) => page.instagram_business_account?.id === instagramAccountId,
    );
    for (const page of pages) {
      if (typeof page.access_token === 'string') return page.access_token;
      const pageId = instagramId(page.id);
      if (!pageId) continue;
      const detail = await graphGet(`/${pageId}?fields=access_token`, token, 'page_token');
      const pageToken = detail.ok ? (detail.body as GraphPage).access_token : undefined;
      if (typeof pageToken === 'string') return pageToken;
    }
  }
  return null;
}

/**
 * Nome e @ de quem mandou DM. Tenta com a chave da conexão (conexão pelo Instagram) e, se a
 * Meta recusar, com a chave da Página ligada (conexão pelo Facebook). O nome é opcional.
 */
export async function getInstagramContact(
  token: string,
  contactId: string,
  instagramAccountId: string,
): Promise<InstagramProfile> {
  const path = `/${encodeURIComponent(contactId)}?fields=name,username`;
  const direct = await graphGet(path, token, 'profile');
  if (direct.ok) return readProfile(direct.body);
  const pageToken = await linkedPageToken(token, instagramAccountId);
  if (!pageToken) return noProfile;
  const viaPage = await graphGet(path, pageToken, 'profile_via_page');
  return viaPage.ok ? readProfile(viaPage.body) : noProfile;
}
