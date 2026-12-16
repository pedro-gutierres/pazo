import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { slugifyTeamName, validateTeamSlug } from '../../src/account/team-slug';
import { extractPortalSubdomain, resolvePortalHost } from '../../src/account/portal-host';
import { testDb } from '../helpers/fixtures';
import { registerOwner, teamEnv } from '../helpers/team-fixtures';

test('Team slug derivation, RFC 1123 validation, reserved blocklist, and host resolution', async () => {
  assert.equal(slugifyTeamName('Clínica Viva & Saúde!'), 'clinica-viva-saude');
  assert.equal(slugifyTeamName('  ---Estúdio   Ágatha---  '), 'estudio-agatha');

  assert.equal(validateTeamSlug('clinica-viva').valid, true);
  assert.equal(validateTeamSlug('ab').valid, false);
  assert.equal(validateTeamSlug('-clinica').valid, false);
  assert.equal(validateTeamSlug('clinica-').valid, false);
  assert.equal(validateTeamSlug('clinica--viva').valid, false);
  assert.equal(validateTeamSlug('sub.clinica').valid, false);

  for (const reserved of [
    'www',
    'send',
    'rsend',
    'api',
    'admin',
    'equipe',
    'pazo',
    'login',
    'billing',
  ]) {
    assert.equal(validateTeamSlug(reserved).valid, false, `${reserved} should be reserved`);
  }

  assert.equal(extractPortalSubdomain('pazo.dev', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('www.pazo.dev', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('localhost', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('clinica-viva.pazo.dev', 'pazo.dev'), 'clinica-viva');
  assert.equal(extractPortalSubdomain('clinica-viva.localhost', 'pazo.dev'), 'clinica-viva');
  assert.equal(extractPortalSubdomain('a.b.pazo.dev', 'pazo.dev'), 'a.b');

  const db = testDb();
  const env = teamEnv(db);

  const mainCtx = await resolvePortalHost(new URL('https://pazo.dev/login'), env.DB, env);
  assert.equal(mainCtx.kind, 'main');

  const unknownCtx = await resolvePortalHost(
    new URL('https://inexistente.pazo.dev/login'),
    env.DB,
    env,
  );
  assert.equal(unknownCtx.kind, 'unknown_subdomain');

  const notFoundHtml = await worker.fetch(new Request('https://inexistente.pazo.dev/'), env);
  assert.equal(notFoundHtml.status, 404);
  assert.match(await notFoundHtml.text(), /Portal de equipe não encontrado/);

  const notFoundApi = await worker.fetch(
    new Request('https://inexistente.pazo.dev/api/auth/me'),
    env,
  );
  assert.equal(notFoundApi.status, 404);
});

test('Dynamic team subdomain setup, uniqueness conflict, slug edit confirmation, and immediate cutover', async () => {
  const db = testDb();
  const env = teamEnv(db);

  const owner1 = await registerOwner(env, 'dono1@pazo.dev');
  const owner2 = await registerOwner(env, 'dono2@pazo.dev');

  // Initial state: no team configured
  const initialRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
    }),
    env,
  );
  assert.equal(initialRes.status, 200);
  const initial = (await initialRes.json()) as any;
  assert.equal(initial.team, null);

  // Slug check available & reserved
  const checkOk = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/team/slug-check?slug=clinica-viva', {
        headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(checkOk.available, true);
  const checkReserved = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/team/slug-check?slug=send', {
        headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(checkReserved.available, false);

  // Create team portal
  const createRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({ name: 'Clínica Viva', slug: 'clinica-viva' }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as any;
  assert.equal(created.portalUrl, 'https://clinica-viva.pazo.dev');

  // Second owner cannot steal the same slug
  const conflictRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner2.cookie,
      },
      body: JSON.stringify({ name: 'Outra Clínica', slug: 'clinica-viva' }),
    }),
    env,
  );
  assert.equal(conflictRes.status, 409);

  // Team portal serves branded login and blocks public registration/admin/checkout
  const portalRoot = await worker.fetch(new Request('https://clinica-viva.pazo.dev/'), env);
  assert.equal(portalRoot.status, 302);
  assert.equal(portalRoot.headers.get('location'), 'https://clinica-viva.pazo.dev/login');

  const portalLogin = await worker.fetch(new Request('https://clinica-viva.pazo.dev/login'), env);
  assert.equal(portalLogin.status, 200);
  const loginHtml = await portalLogin.text();
  assert.match(loginHtml, /<title>Entrar · Clínica Viva \| Pazo<\/title>/);
  assert.match(loginHtml, /id="authRoot"[^>]+data-auth-page="login"/);
  assert.match(loginHtml, /"teamName":"Clínica Viva"/);
  assert.doesNotMatch(loginHtml, /\/cadastro/);

  for (const blockedPath of ['/cadastro', '/register', '/admin', '/checkout']) {
    const res = await worker.fetch(new Request('https://clinica-viva.pazo.dev' + blockedPath), env);
    assert.equal(res.status, 404, blockedPath);
  }

  // Changing slug requires explicit confirmation
  const needConfirm = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({ name: 'Clínica Viva Plus', slug: 'viva-plus' }),
    }),
    env,
  );
  assert.equal(needConfirm.status, 409);
  assert.equal(((await needConfirm.json()) as any).code, 'SLUG_CHANGE_CONFIRM_REQUIRED');

  const confirmed = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({
        name: 'Clínica Viva Plus',
        slug: 'viva-plus',
        confirmSlugChange: true,
      }),
    }),
    env,
  );
  assert.equal(confirmed.status, 200);

  // Old subdomain returns 404 immediately; new subdomain is live
  assert.equal(
    (await worker.fetch(new Request('https://clinica-viva.pazo.dev/login'), env)).status,
    404,
  );
  assert.equal(
    (await worker.fetch(new Request('https://viva-plus.pazo.dev/login'), env)).status,
    200,
  );
});
