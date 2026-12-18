import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TeamScreen } from '../../src/client/team/team-screen';
import type { TeamActions, TeamPerson, TeamState } from '../../src/client/team/team-view';
import { preactDom } from '../helpers/preact-dom';

const person = (patch: Partial<TeamPerson> = {}): TeamPerson => ({
  id: 'm1',
  kind: 'member',
  name: 'Marina Costa',
  email: 'marina@example.com',
  role: 'admin',
  workspaces: 'Todos os negócios',
  ...patch,
});
const draft = {
  name: '',
  email: '',
  role: 'viewer' as const,
  all_workspaces: false,
  workspace_ids: ['w1'],
};

function screen(t: { after: (done: () => void) => void }) {
  const dom = preactDom();
  t.after(() => {
    act(() => render(null, dom.container));
    dom.cleanup();
  });
  const calls: unknown[][] = [];
  const actions = new Proxy({} as TeamActions, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args]),
  });
  const show = (patch: Partial<TeamState> = {}) =>
    act(() =>
      render(
        h(TeamScreen, {
          state: {
            people: [person()],
            businesses: [{ id: 'w1', name: 'Clínica Viva' }],
            suffix: '.pazo.dev',
            ...patch,
          },
          actions,
        }),
        dom.container,
      ),
    );
  const get = (selector: string) => dom.container.querySelector<HTMLElement>(selector)!;
  const press = (selector: string) => act(() => get(selector).click());
  return { dom, calls, show, get, press };
}

test('Pessoas e convites ficam numa lista só, com o que cada um pode fazer', (t) => {
  const { dom, calls, show, get, press } = screen(t);
  show({
    address: 'viva.pazo.dev',
    people: [
      person(),
      person({ id: 'm2', name: 'Rui', role: 'viewer', workspaces: 'Nenhum negócio ativo' }),
      person({ id: 'i1', kind: 'invite', name: 'João', role: 'viewer', workspaces: 'Viva' }),
      person({ id: 'i2', kind: 'invite', name: 'Bia', role: 'viewer', expired: true }),
    ],
  });
  const row = (id: string) => get(`[data-team-person="${id}"]`).textContent!;
  assert.match(row('m1'), /Marina Costa.*Todos os negócios.*Cuida do negócio/);
  assert.match(row('m2'), /Nenhum negócio ativo.*Só acompanha/);
  assert.match(row('i1'), /Viva · Convite enviado/);
  assert.match(row('i2'), /Convite venceu/);
  assert.doesNotMatch(row('m1'), /marina@example\.com|Convite/);
  const last = get('#teamPeople').lastElementChild!;
  assert.match(last.textContent!, /Convidar pessoa/);
  assert.doesNotMatch(dom.container.textContent!, /Atendente|Gestor|Cliente/);

  for (const [id, action] of [
    ['m1', 'edit'],
    ['m1', 'remove'],
    ['i1', 'resend'],
    ['i1', 'cancel'],
  ])
    press(`[data-team-person="${id}"] [data-team-action="${action}"]`);
  press('#btnInvitePerson');
  press('#btnCopyTeamAddress');
  press('#btnChangeTeamAddress');
  assert.deepEqual(
    calls.map((call) => call.slice(0, 3)).map((call) => (call[0] === 'onPerson' ? call : call[0])),
    [
      ['onPerson', 'edit', 'm1'],
      ['onPerson', 'remove', 'm1'],
      ['onPerson', 'resend', 'i1'],
      ['onPerson', 'cancel', 'i1'],
      'onInvite',
      'onAddressCopy',
      'onAddressOpen',
    ],
  );
});

test('Nomes iguais mostram o e-mail de cada um', (t) => {
  const { show, get } = screen(t);
  show({ people: [person(), person({ id: 'm2', name: 'marina costa', email: 'outra@b.co' })] });
  assert.match(get('[data-team-person="m1"]').textContent!, /marina@example\.com/);
  assert.match(get('[data-team-person="m2"]').textContent!, /outra@b\.co/);
});

test('Sem negócio pede para criar um; sem convite ainda não há endereço', (t) => {
  const { calls, show, get, press } = screen(t);
  show({ people: [], businesses: [] });
  assert.equal(get('#btnInvitePerson'), null);
  assert.equal(get('#teamPeople'), null);
  press('#btnTeamCreateBusiness');
  assert.equal(calls[0]![0], 'onCreateBusiness');
  show({ people: [] });
  assert.equal(get('#teamNeedsBusiness'), null);
  assert.equal(get('#teamAddress'), null);
  assert.ok(get('#btnInvitePerson'));
});

test('A janela do convite oferece dois acessos e depois entrega o link', (t) => {
  const { calls, show, get, press } = screen(t);
  show();
  const dialog = get('#teamInviteDialog') as HTMLDialogElement;
  assert.equal(dialog.open, false);
  show({ invite: { draft } });
  assert.equal(dialog.open, true);
  const roles = [...dialog.querySelectorAll<HTMLInputElement>('[name="teamRole"]')];
  assert.deepEqual(
    roles.map((input) => [input.value, input.checked]),
    [
      ['viewer', true],
      ['admin', false],
    ],
  );
  assert.match(dialog.textContent!, /Só acompanhar.*Não muda nada\..*Cuidar do negócio/);
  press('[name="teamRole"][value="admin"]');
  assert.deepEqual(calls.at(-1), [
    'onInviteChange',
    { role: 'admin', all_workspaces: false, workspace_ids: ['w1'] },
  ]);

  show({ invite: { draft, saving: true } });
  assert.equal((get('#btnSendTeamInvite') as HTMLButtonElement).disabled, true);
  show({ invite: { draft, error: 'Essa pessoa já tem acesso.' } });
  assert.match(get('#teamInviteDialog [role="alert"]').textContent!, /já tem acesso/);

  const sent = { email: 'rui@b.co', url: 'https://viva.pazo.dev/convite/abc', emailSent: true };
  show({ invite: { draft, sent } });
  assert.match(dialog.textContent!, /Convite enviado.*rui@b\.co.*convite\/abc/);
  press('#btnCopyInviteLink');
  assert.equal(calls.at(-1)![0], 'onInviteCopy');
  show({ invite: { draft, sent: { ...sent, emailSent: false } } });
  assert.match(dialog.textContent!, /Falta mandar o link.*não saiu/);
  show();
  assert.equal(dialog.open, false);
});

test('Todos os negócios recolhe a lista; trocar o endereço avisa que o antigo para', (t) => {
  const { show, get } = screen(t);
  const editing = { id: 'm1', name: 'Marina', email: 'marina@example.com' };
  show({ editing: { ...editing, access: { ...draft, all_workspaces: true } } });
  assert.match(get('#teamAccessDialog').textContent!, /Marina.*marina@example\.com/);
  assert.equal(get('[name="teamBusiness"]'), null);
  show({ editing: { ...editing, access: draft } });
  assert.equal((get('[name="teamBusiness"]') as HTMLInputElement).checked, true);

  show({ changingAddress: { name: 'Viva', slug: 'viva', current: 'viva' } });
  assert.equal(get('#teamAddressWarning'), null);
  show({ changingAddress: { name: 'Viva', slug: 'nova', current: 'viva' } });
  assert.match(get('#teamAddressWarning').textContent!, /viva\.pazo\.dev para de funcionar/);
});
