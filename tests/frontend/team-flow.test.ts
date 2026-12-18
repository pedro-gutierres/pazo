import test from 'node:test';
import assert from 'node:assert/strict';
import { inboxHtml } from '../../src/views/inbox';
import { dom } from '../helpers/panel-dom';
import { loadScripts, panelModule } from '../helpers/panel-scripts';

const inviteUrl = 'https://viva.pazo.dev/convite/novo';

async function teamPage(t: { after: (done: () => Promise<void>) => void }) {
  const window = await dom(inboxHtml(undefined, 'u_ana', ''), []);
  t.after(() => window.happyDOM.close());
  window.setInterval = (() => 1) as typeof window.setInterval;
  const requests: string[] = [];
  const businesses = [
    { id: 'w1', slug: 'viva', name: 'Clínica Viva' },
    { id: 'w2', slug: 'sol', name: 'Ateliê Sol' },
  ];
  const team = {
    team: { id: 't', name: 'Viva', slug: 'viva' },
    portalUrl: 'https://viva.pazo.dev',
    baseDomain: 'pazo.dev',
    members: [
      {
        id: 'm1',
        name: 'Marina',
        email: 'marina@b.co',
        role: 'viewer',
        all_workspaces: false,
        // Um negócio ativo e um arquivado, que não vem mais na lista de negócios.
        workspace_ids: ['w1', 'velho'],
      },
    ],
    invites: [] as object[],
    workspaces: businesses,
  };
  const invite = {
    id: 'i1',
    name: 'Rui',
    email: 'rui@b.co',
    role: 'viewer',
    all_workspaces: false,
    workspace_ids: ['w2'],
  };
  let failure = '';
  window.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      requests.push(`${method} ${url} ${init?.body ?? ''}`.trim());
      if (failure) return window.Response.json({ error: failure }, { status: 409 });
    }
    if (url === '/api/team' && method === 'GET') return window.Response.json(team);
    if (url === '/api/workspaces') return window.Response.json({ workspaces: [] });
    if (url.startsWith('/api/team/invites')) {
      team.invites = [invite];
      return window.Response.json({ success: true, invite, inviteUrl, emailSent: true });
    }
    return window.Response.json({ success: true });
  }) as any;
  loadScripts(window, ['inbox/core']);
  const settle = () => window.happyDOM.whenAsyncComplete();
  const open = async (businessId?: string) => {
    panelModule(window, 'core/router').selectNavigationTab('acessos', { businessId });
    await settle();
  };
  await open();
  const doc = window.document;
  const get = (selector: string) => doc.querySelector<HTMLElement>(selector)!;
  const press = async (selector: string) => {
    get(selector).click();
    await settle();
  };
  const type = async (selector: string, value: string) => {
    const input = get(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    await settle();
  };
  const submit = (dialog: string) =>
    get(`${dialog} form`).dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
    );
  const isOpen = (selector: string) => (get(selector) as HTMLDialogElement).open;
  const checked = () =>
    [...doc.querySelectorAll<HTMLInputElement>('[name="teamBusiness"]:checked')].map(
      (input) => input.value,
    );
  return {
    ...{ requests, team, open, get, press, type, submit, settle, isOpen, checked },
    fail: (message: string) => {
      failure = message;
    },
  };
}

test('Enviar o convite duas vezes faz um pedido só e mostra o link na janela', async (t) => {
  const page = await teamPage(t);
  await page.open('w2');
  await page.press('#btnInvitePerson');
  assert.deepEqual(page.checked(), ['w2'], 'o negócio de onde a pessoa veio já vem marcado');
  await page.type('#teamInviteName', 'Rui');
  await page.type('#teamInviteEmail', 'Rui@b.co');
  page.submit('#teamInviteDialog');
  page.submit('#teamInviteDialog');
  await page.settle();
  assert.deepEqual(page.requests, [
    'POST /api/team/invites {"name":"Rui","email":"rui@b.co","role":"viewer","all_workspaces":false,"workspace_ids":["w2"]}',
  ]);
  assert.equal(page.get('#teamInviteLink').textContent, inviteUrl);
  assert.match(page.get('[data-team-person="i1"]').textContent!, /Rui.*Convite enviado/);
});

test('Com um negócio só ele já vem marcado, e um erro não apaga o que foi digitado', async (t) => {
  const page = await teamPage(t);
  await page.press('#btnInvitePerson');
  assert.deepEqual(page.checked(), []);
  await page.type('#teamInviteName', 'Rui');
  await page.type('#teamInviteEmail', 'rui@b.co');
  page.submit('#teamInviteDialog');
  await page.settle();
  assert.match(page.get('#teamInviteDialog').textContent!, /Escolha pelo menos um negócio/);
  assert.deepEqual(page.requests, []);

  await page.press('#teamInviteDialog [type="button"]');
  assert.equal(page.isOpen('#pazoConfirmDialog'), true, 'pergunta antes de descartar');
  await page.press('[data-confirm-cancel]');
  assert.equal(page.isOpen('#teamInviteDialog'), true);
  await page.press('#teamInviteDialog [type="button"]');
  await page.press('[data-confirm-accept]');
  assert.equal(page.isOpen('#teamInviteDialog'), false);

  page.team.workspaces.pop();
  await page.open();
  await page.press('#btnInvitePerson');
  assert.deepEqual(page.checked(), ['w1']);
  await page.type('#teamInviteName', 'Rui');
  await page.type('#teamInviteEmail', 'rui@b.co');
  page.fail('Essa pessoa já tem acesso.');
  page.submit('#teamInviteDialog');
  await page.settle();
  assert.match(page.get('#teamInviteDialog').textContent!, /Essa pessoa já tem acesso/);
  assert.equal((page.get('#teamInviteName') as HTMLInputElement).value, 'Rui');
});

test('Mudar o acesso ignora negócio arquivado e confirma ao liberar todos', async (t) => {
  const page = await teamPage(t);
  await page.press('[data-team-action="edit"]');
  await page.press('#teamAccessDialog [value="admin"]');
  page.submit('#teamAccessDialog');
  await page.settle();
  assert.equal(
    page.requests.at(-1),
    'PATCH /api/team/members/m1 {"role":"admin","all_workspaces":false,"workspace_ids":["w1"]}',
  );
  assert.equal(page.isOpen('#teamAccessDialog'), false);

  await page.press('[data-team-action="edit"]');
  await page.press('[name="teamAllBusinesses"]');
  page.submit('#teamAccessDialog');
  await page.settle();
  assert.equal(page.requests.length, 1, 'espera a confirmação');
  await page.press('[data-confirm-accept]');
  assert.match(page.requests.at(-1)!, /"all_workspaces":true,"workspace_ids":\[\]/);
});

test('Reenviar mostra o link novo, e trocar o endereço confirma a mudança no pedido', async (t) => {
  const page = await teamPage(t);
  page.team.invites = [
    { id: 'i1', name: 'Rui', email: 'rui@b.co', role: 'viewer', workspace_ids: [], expired: true },
  ];
  await page.open();
  assert.match(page.get('[data-team-person="i1"]').textContent!, /Convite venceu/);
  await page.press('[data-team-action="resend"]');
  assert.deepEqual(page.requests, ['POST /api/team/invites/i1/resend']);
  assert.equal(page.get('#teamInviteLink').textContent, inviteUrl);
  page.submit('#teamInviteDialog');
  await page.settle();
  assert.equal(page.isOpen('#teamInviteDialog'), false);

  await page.press('#btnChangeTeamAddress');
  await page.type('#teamSlugInput', 'Nova Viva');
  page.submit('#teamAddressDialog');
  await page.settle();
  assert.equal(
    page.requests.at(-1),
    'PUT /api/team {"name":"Viva","slug":"novaviva","confirmSlugChange":true}',
  );
  assert.equal(page.isOpen('#teamAddressDialog'), false);
});
