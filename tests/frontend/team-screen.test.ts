import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { TeamScreen } from '../../src/client/team/team-screen';
import { preactDom } from '../helpers/preact-dom';
import { isVisible } from '../helpers/visibility';

type Props = Parameters<typeof TeamScreen>[0];

const member = {
  id: 'm1',
  name: 'Marina',
  email: 'marina@example.com',
  role: 'member' as const,
  workspaces: 'Todos os negócios',
};

function props(patch: Partial<Props> = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const base: Props = {
    active: true,
    name: 'Estúdio',
    slug: 'estudio',
    suffix: '.pazo.dev',
    status: '',
    tone: 'neutral',
    url: 'https://estudio.pazo.dev',
    workspaces: [{ id: 'w1', name: 'Loja' }],
    members: [member],
    invites: [],
    busy: { portal: false, invite: false, member: false },
    onName: (value) => calls.push(['name', value]),
    onSlug: (value) => calls.push(['slug', value]),
    onPortal: () => calls.push(['portal']),
    onCopy: (url) => calls.push(['copy', url]),
    onInvite: async (draft) => {
      calls.push(['invite', draft.name, draft.email]);
      return true;
    },
    onEdit: (id) => calls.push(['edit', id]),
    onClose: () => calls.push(['close']),
    onAction: (action, id) => calls.push([action, id]),
    ...patch,
  };
  return { calls, props: base };
}

test('O convite vem primeiro: só pede um negócio, e o endereço aparece depois que existe', () => {
  const dom = preactDom();
  const visible = (id: string) => isVisible(dom.document.getElementById(id));
  try {
    render(h(TeamScreen, props({ active: false, url: '' }).props), dom.container);
    assert.equal(visible('teamInviteForm'), true);
    assert.equal(dom.document.getElementById('teamPortalCard'), null);

    render(h(TeamScreen, props({ active: false, url: '', workspaces: [] }).props), dom.container);
    assert.equal(visible('teamInviteForm'), false);
    assert.match(
      dom.document.getElementById('teamInviteLockNotice')!.textContent!,
      /Crie um negócio primeiro/,
    );

    const origin = { name: 'Loja', href: '/u/loja', teamHref: '/u/loja/equipe' };
    render(h(TeamScreen, props({ origin }).props), dom.container);
    const order = [...dom.container.querySelectorAll('section')].map((section) => section.id);
    assert.ok(order.indexOf('teamPortalCard') > order.indexOf('teamInviteCard'));
    assert.equal(
      dom.document.getElementById('teamBackToBusiness')!.getAttribute('href'),
      '/u/loja',
    );
    assert.equal(
      dom.document.querySelector('#teamGuidance a')!.getAttribute('href'),
      '/u/loja/equipe',
    );
  } finally {
    dom.cleanup();
  }
});

test('Equipe envia o convite pelo formulário e limpa os campos depois', async () => {
  const dom = preactDom();
  try {
    const { calls, props: base } = props();
    render(h(TeamScreen, base), dom.container);
    const field = (id: string) => dom.document.getElementById(id) as unknown as HTMLInputElement;
    const type = (id: string, value: string) => {
      field(id).value = value;
      field(id).dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    };
    await act(() => {
      type('teamInviteName', 'Rafa');
      type('teamInviteEmail', 'rafa@example.com');
    });
    await act(async () => {
      dom.document
        .getElementById('teamInviteForm')!
        .dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
        );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.deepEqual(calls, [['invite', 'Rafa', 'rafa@example.com']]);
    assert.equal(field('teamInviteName').value, '');
    assert.equal(field('teamInviteEmail').value, '');
  } finally {
    dom.cleanup();
  }
});

test('Equipe devolve as ações da lista e abre a edição do membro', () => {
  const dom = preactDom();
  try {
    const { calls, props: base } = props();
    render(h(TeamScreen, base), dom.container);
    dom.document.querySelector<HTMLButtonElement>('[data-team-action="edit-member"]')!.click();
    (dom.document.getElementById('btnCopyTeamPortalUrl') as HTMLButtonElement).click();
    assert.deepEqual(calls, [
      ['edit-member', 'm1'],
      ['copy', 'https://estudio.pazo.dev'],
    ]);
    assert.equal(dom.document.getElementById('teamEditMemberModal'), null);
    const editing = {
      id: 'm1',
      name: 'Marina',
      email: 'marina@example.com',
      role: 'member',
      all_workspaces: true,
      workspace_ids: [],
    } as unknown as NonNullable<Props['editing']>;
    render(h(TeamScreen, { ...base, editing }), dom.container);
    assert.ok(dom.document.getElementById('teamEditMemberModal'));
    assert.match(dom.document.getElementById('teamEditMemberSubtitle')!.textContent!, /Marina/);
  } finally {
    dom.cleanup();
  }
});

test('Convite novo começa limitado sem acesso global, pré-seleciona negócio de origem e resume permissões por modelo', async () => {
  const dom = preactDom();
  try {
    const workspaces = [
      { id: 'w-agenda', name: 'Studio Bela', preset_id: 'agenda_services' as const, addons: [] },
      { id: 'w-pedidos', name: 'Pizzaria Centro', preset_id: 'orders_menu' as const, addons: [] },
      {
        id: 'w-orc',
        name: 'Reforma Certa',
        preset_id: 'quotes_services' as const,
        addons: ['crm' as const],
      },
    ];
    // Pelo painel da conta: começa sem acesso global e sem negócios marcados
    render(h(TeamScreen, props({ workspaces }).props), dom.container);
    const allCheckbox = dom.document.getElementById('teamInviteAllWorkspaces') as HTMLInputElement;
    assert.equal(allCheckbox.checked, false);
    const checkedBoxes = dom.container.querySelectorAll<HTMLInputElement>(
      'input[name="teamInviteWorkspaceIds"]:checked',
    );
    assert.equal(checkedBoxes.length, 0);

    // Abrindo a partir de um negócio: pré-seleciona somente ele e resume capacidades
    await act(() => {
      render(
        h(TeamScreen, props({ workspaces, preselectedWorkspaceId: 'w-pedidos' }).props),
        dom.container,
      );
    });
    const selectedAfter = dom.container.querySelectorAll<HTMLInputElement>(
      'input[name="teamInviteWorkspaceIds"]:checked',
    );
    assert.equal(selectedAfter.length, 1);
    assert.equal(selectedAfter[0]!.value, 'w-pedidos');
    assert.match(
      dom.document.getElementById('teamInviteCapabilitiesSummary')!.textContent!,
      /Atualizar pedidos/,
    );

    // Ao marcar também o negócio de orçamentos e agenda, mostra o resumo de cada modelo
    const orcBox = dom.container.querySelector<HTMLInputElement>(
      'input[name="teamInviteWorkspaceIds"][value="w-orc"]',
    )!;
    const agendaBox = dom.container.querySelector<HTMLInputElement>(
      'input[name="teamInviteWorkspaceIds"][value="w-agenda"]',
    )!;
    await act(() => {
      orcBox.click();
    });
    await act(() => {
      agendaBox.click();
    });
    const summaryText = dom.document.getElementById('teamInviteCapabilitiesSummary')!.textContent!;
    assert.match(summaryText, /Responder orçamentos/);
    assert.match(summaryText, /Acompanhar funil/);
    assert.match(summaryText, /Gerenciar horários/);
  } finally {
    dom.cleanup();
  }
});

test('O convite oferece Cliente, Atendente e Gestor, e diz para que serve o primeiro', () => {
  const dom = preactDom();
  try {
    render(h(TeamScreen, props().props), dom.container);
    const form = dom.document.getElementById('teamInviteForm')!;
    const roles = [...form.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map(
      (input) => input.value,
    );
    assert.deepEqual(
      roles.filter((value) => ['viewer', 'member', 'admin'].includes(value)),
      ['viewer', 'member', 'admin'],
    );
    assert.match(form.textContent!, /Cliente\s*Só acompanha\. Não responde nem muda nada\./);
    const guidance = dom.document.getElementById('teamGuidance')!.textContent!;
    assert.match(guidance, /Cuida do negócio de um cliente\? Convide a pessoa para acompanhar\./);
    assert.doesNotMatch(guidance, /cobrança/);
  } finally {
    dom.cleanup();
  }
});
