import test from 'node:test';
import assert from 'node:assert/strict';
import { inboxHtml } from '../../src/views/inbox';
import { dom, workspaceAccess } from '../helpers/panel-dom';
import { panelModule } from '../helpers/panel-scripts';

type Panel = Awaited<ReturnType<typeof dom>>;

const address = (window: Panel) =>
  window.location.pathname + window.location.search + window.location.hash;
const view = (window: Panel) => window.document.body.dataset.view;
const open = (window: Panel, tab: string, options?: Record<string, unknown>) =>
  panelModule(window, 'core/router').selectNavigationTab(tab, options);

/** Abre o painel do negócio `salao` no endereço pedido, como ao recarregar a página. */
async function panel(
  path: string,
  {
    connected = ['whatsapp'],
    canManage = true,
    workspace = 'salao',
  }: { connected?: string[]; canManage?: boolean; workspace?: string } = {},
) {
  const window = await dom(inboxHtml(undefined, 'ana', workspace), [
    'public/js/inbox/core.js',
    'public/js/inbox/chat.js',
  ]);
  const requests: string[] = [];
  const access = workspaceAccess({
    vertical: 'consultive',
    can_read_history: true,
    modules: { crm: true },
  });
  for (const channel of connected)
    (access.channels as Record<string, { connected: boolean }>)[channel]!.connected = true;
  const conversation = (id: string) => ({
    id,
    external_contact_id: id,
    contact_name: id,
    ai_paused: 0,
    can_send: 1,
  });
  window.setInterval = (() => 1) as unknown as typeof window.setInterval;
  window.fetch = (async (input: string) => {
    const url = String(input);
    requests.push(url);
    if (url === '/api/auth/me')
      return window.Response.json({
        user: { slug: 'ana', tenantId: 'salao', canManageWorkspace: canManage },
        access,
      });
    if (url === '/api/workspaces') return window.Response.json({ workspaces: [] });
    if (/\/conversations(\?|$)/.test(url)) {
      const channel = url.split('/')[3]!;
      return window.Response.json({
        conversations: [conversation(`${channel}-1`), conversation(`${channel}-2`)],
      });
    }
    if (url.includes('/messages')) return window.Response.json({ messages: [] });
    // As outras telas mostram o próprio aviso de falha: aqui só interessa o endereço.
    return window.Response.json({}, { status: 503 });
  }) as any;
  window.history.replaceState(null, '', path);
  await panelModule(window, 'core/session').init();
  await window.happyDOM.whenAsyncComplete();
  return { window, requests };
}

/** O happy-dom não guarda o histórico entre endereços: o teste põe o endereço e avisa, como o Voltar. */
async function goBack(window: Panel, path: string) {
  window.history.replaceState(null, '', path);
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  await window.happyDOM.whenAsyncComplete();
}

test('Recarregar a página volta à mesma conversa do mesmo canal', async () => {
  const { window, requests } = await panel(
    '/ana/salao/conversas?canal=instagram&conversa=instagram-2',
  );
  try {
    assert.equal(view(window), 'conversas');
    const state = panelModule(window, 'core/state');
    assert.equal(state.activeChannel.value, 'instagram');
    assert.equal(state.activeConversationId.value, 'instagram-2');
    assert.equal(address(window), '/ana/salao/conversas?canal=instagram&conversa=instagram-2');
    assert.ok(!requests.some((url) => url.startsWith('/api/channels/whatsapp/conversations')));
  } finally {
    await window.happyDOM.close();
  }
});

test('Sem canal no endereço, Conversas abre o que está conectado e completa o endereço', async () => {
  const { window } = await panel('/ana/salao/conversas', { connected: ['instagram'] });
  try {
    assert.equal(panelModule(window, 'core/state').activeChannel.value, 'instagram');
    assert.equal(address(window), '/ana/salao/conversas?canal=instagram&conversa=instagram-1');
  } finally {
    await window.happyDOM.close();
  }
});

test('Trocar de tela cria um passo no Voltar; entrar e voltar não criam', async () => {
  const { window } = await panel('/ana/salao');
  try {
    assert.equal(address(window), '/ana/salao/inicio');
    const pushed: string[] = [];
    const push = window.history.pushState.bind(window.history);
    window.history.pushState = (data: unknown, title: string, url?: any) => {
      pushed.push(String(url));
      push(data as any, title, url);
    };
    open(window, 'crm');
    open(window, 'crm');
    open(window, 'conexoes/instagram');
    assert.deepEqual(pushed, ['/ana/salao/funil', '/ana/salao/conexoes?canal=instagram']);

    await goBack(window, '/ana/salao/funil');
    assert.equal(view(window), 'crm');
    await goBack(window, '/ana/salao/conexoes?canal=whatsapp');
    assert.equal(view(window), 'conexoes');
    assert.equal(window.document.body.dataset.channel, 'whatsapp');
    assert.equal(pushed.length, 2);

    // A volta de um login guarda o que a tela ainda vai ler e tira sozinha.
    await goBack(window, '/ana/salao/inicio?origem=atalho');
    assert.equal(address(window), '/ana/salao/inicio?origem=atalho');
    open(window, 'crm');
    assert.equal(address(window), '/ana/salao/funil');
  } finally {
    await window.happyDOM.close();
  }
});

test('Voltar com uma ficha aberta pergunta antes e devolve o endereço se a pessoa ficar', async () => {
  const { window } = await panel('/ana/salao/conversas');
  try {
    open(window, 'workspace-settings');
    const edits = panelModule(window, 'core/pending-edits');
    let dirty = true;
    edits.registerPendingEdit({
      id: 'teste',
      screenKey: 'workspace-settings',
      sectionLabel: 'Configurações',
      workspaceSlug: 'salao',
      isDirty: () => dirty,
      save: async () => false,
      discard: () => {
        dirty = false;
      },
      guardTabChange: true,
    });
    await goBack(window, '/ana/salao/conversas?canal=whatsapp');
    assert.equal(address(window), '/ana/salao/configuracoes');
    edits.pendingEditPrompt.value.resolve('stay');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(view(window), 'workspace-settings');

    await goBack(window, '/ana/salao/conversas?canal=whatsapp');
    edits.pendingEditPrompt.value.resolve('discard');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(view(window), 'conversas');
    assert.equal(window.location.pathname, '/ana/salao/conversas');
  } finally {
    await window.happyDOM.close();
  }
});

test('Link para outra tela do mesmo negócio abre sem recarregar; de outro negócio, não', async () => {
  const { window } = await panel('/ana/salao/conversas');
  try {
    const click = (href: string, init: Record<string, unknown> = {}) => {
      const link = window.document.createElement('a');
      link.href = href;
      window.document.body.append(link);
      const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
      // O destino de um link comum não existe no emulador: basta saber se o painel o assumiu.
      let taken = false;
      window.addEventListener(
        'click',
        (last) => {
          taken = last.defaultPrevented;
          last.preventDefault();
        },
        { once: true },
      );
      link.dispatchEvent(event);
      return taken;
    };
    assert.equal(click('/ana/salao/funil'), true);
    assert.equal(view(window), 'crm');
    assert.equal(address(window), '/ana/salao/funil');
    assert.equal(click('/ana/filial/conversas'), false);
    assert.equal(click('/ana/plano'), false);
    assert.equal(click('/ana/salao/conversas', { ctrlKey: true }), false);
    assert.equal(view(window), 'crm');
  } finally {
    await window.happyDOM.close();
  }
});

test('Quem só atende cai nas Conversas ao abrir uma tela de quem cuida do negócio', async () => {
  const { window } = await panel('/ana/salao/configuracoes?item=x', { canManage: false });
  try {
    assert.equal(view(window), 'conversas');
    assert.equal(window.location.pathname, '/ana/salao/conversas');
    assert.equal(new URLSearchParams(window.location.search).get('item'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('As perguntas de criação mantêm o endereço delas por cima da Conta', async () => {
  const { window } = await panel('/ana/novo-negocio', { workspace: '' });
  try {
    assert.equal(view(window), 'overview');
    assert.equal(address(window), '/ana/novo-negocio');
    const creation = panelModule(window, 'creation/creation-flow');
    creation.openBusinessCreation();
    creation.closeBusinessCreation();
    assert.equal(address(window), '/ana/negocios');
  } finally {
    await window.happyDOM.close();
  }
});

test('Voltar com a ficha de um serviço alterada pergunta antes de descartar', async () => {
  const { window } = await panel('/ana/salao/inicio');
  try {
    const offline = window.fetch;
    window.fetch = (async (input: string) =>
      input === '/api/catalog'
        ? window.Response.json({ items: [], professionals: [], revision: 'r1' })
        : offline(input)) as any;
    const access = panelModule(window, 'core/state').currentAccess;
    access.value = { ...access.value, preset_id: 'agenda_services_products' };
    for (const [page, path] of [
      ['servicos', '/ana/salao/servicos'],
      ['produtos', '/ana/salao/produtos'],
    ] as const) {
      open(window, page);
      await window.happyDOM.whenAsyncComplete();
      const { document } = window;
      (document.getElementById('catalogCreateManual') as unknown as HTMLButtonElement).click();
      const form = document.getElementById('catalogForm')!;
      const name = form.querySelector<HTMLInputElement>('[name="name"]' as any)!;
      name.value = 'Corte';
      name.dispatchEvent(new window.Event('input', { bubbles: true }) as any);

      const prompt = panelModule(window, 'core/pending-edits').pendingEditPrompt;
      await goBack(window, '/ana/salao/inicio');
      assert.ok(prompt.value, 'O Voltar descartou a ficha sem perguntar.');
      assert.equal(address(window), path);
      await goBack(window, '/ana/salao/inicio');
      prompt.value.resolve('stay');
      await window.happyDOM.whenAsyncComplete();
      assert.equal(view(window), page);
      assert.equal(name.isConnected && name.value, 'Corte');

      await goBack(window, '/ana/salao/inicio');
      prompt.value.resolve('discard');
      await window.happyDOM.whenAsyncComplete();
      assert.equal(view(window), 'inicio');
      assert.equal(address(window), '/ana/salao/inicio');
      assert.equal(prompt.value, null);
    }
  } finally {
    await window.happyDOM.close();
  }
});

test('Voltar do catálogo para o Atendimento pergunta antes de recarregar a regra em edição', async () => {
  const { window } = await panel('/ana/salao/conversas');
  try {
    open(window, 'crm');
    const edits = panelModule(window, 'core/pending-edits');
    const entry = {
      id: 'regra',
      screenKey: 'atendimento',
      sectionLabel: 'Editor de atendimento',
      workspaceSlug: 'salao',
      isDirty: () => true,
      save: async () => false,
      discard: () => {},
    };
    edits.registerPendingEdit(entry);
    await goBack(window, '/ana/salao/conversas?canal=whatsapp');
    assert.equal(
      edits.pendingEditPrompt.value,
      null,
      'A regra não está em nenhuma das duas telas.',
    );
    assert.equal(view(window), 'conversas');

    await goBack(window, '/ana/salao/atendimento');
    assert.equal(edits.pendingEditPrompt.value.sectionLabel, 'Editor de atendimento');
    assert.equal(view(window), 'conversas');
    edits.pendingEditPrompt.value.resolve('stay');
  } finally {
    await window.happyDOM.close();
  }
});

test('Ver meu plano fecha as perguntas de criação, e Voltar e Avançar as reabrem', async () => {
  const { window } = await panel('/ana/novo-negocio', { workspace: '' });
  try {
    panelModule(window, 'core/state').availableWorkspaces.value = [
      { id: 'salao', slug: 'salao', name: 'Salão', is_owner: true },
    ];
    const creation = panelModule(window, 'creation/creation-flow');
    creation.openBusinessCreation();
    creation.creationState.value = {
      ...creation.creationState.value,
      error: 'Seu plano permite um negócio.',
      planUrl: '/ana/plano',
    };
    await window.happyDOM.whenAsyncComplete();
    const link = window.document.querySelector('#businessCreationError a')!;
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(address(window), '/ana/plano');
    assert.equal(view(window), 'plan');
    assert.equal(creation.creationState.value.open, false, 'As perguntas cobrem a tela do plano.');

    await goBack(window, '/ana/novo-negocio');
    assert.equal(creation.creationState.value.open, true);
    creation.closeBusinessCreation();
    assert.equal(address(window), '/ana/plano', 'O endereço deve ser o da tela que ficou.');
  } finally {
    await window.happyDOM.close();
  }
});

/** Clica no item do menu lateral, como a pessoa faz. */
async function clickMenu(window: Panel, label: string) {
  const item = [...window.document.querySelectorAll('#dashboardSidebar button, aside button')].find(
    (button) => button.textContent?.trim() === label,
  ) as unknown as HTMLButtonElement | undefined;
  assert.ok(item, `O menu não tem ${label}.`);
  item.click();
  await window.happyDOM.whenAsyncComplete();
}

test('Clicar no menu com a ficha de uma oferta alterada pergunta antes de descartar', async () => {
  const { window } = await panel('/ana/salao/inicio');
  try {
    const offline = window.fetch;
    window.fetch = (async (input: string) =>
      input === '/api/catalog'
        ? window.Response.json({ items: [], professionals: [], revision: 'r1' })
        : offline(input)) as any;
    const access = panelModule(window, 'core/state').currentAccess;
    access.value = { ...access.value, preset_id: 'agenda_services_products' };
    open(window, 'servicos');
    await window.happyDOM.whenAsyncComplete();
    const { document } = window;
    const prompt = panelModule(window, 'core/pending-edits').pendingEditPrompt;
    (document.getElementById('catalogCreateManual') as unknown as HTMLButtonElement).click();
    await clickMenu(window, 'Início');
    assert.equal(view(window), 'inicio', 'Sem mudança na ficha, o menu troca direto.');

    open(window, 'servicos');
    await window.happyDOM.whenAsyncComplete();
    (document.getElementById('catalogCreateManual') as unknown as HTMLButtonElement).click();
    const name = document.querySelector(
      '#catalogForm [name="name"]',
    ) as unknown as HTMLInputElement;
    name.value = 'Corte';
    name.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
    for (const label of ['Início', 'Serviços']) {
      await clickMenu(window, label);
      assert.ok(prompt.value, `${label} descartou a ficha sem perguntar.`);
      prompt.value.resolve('stay');
      await window.happyDOM.whenAsyncComplete();
      assert.equal(view(window), 'servicos');
      assert.equal(name.isConnected && name.value, 'Corte');
    }
    await clickMenu(window, 'Início');
    prompt.value.resolve('discard');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(view(window), 'inicio');
  } finally {
    await window.happyDOM.close();
  }
});

test('Cadastrar um item a partir da regra mantém o rascunho dela sem perguntar, e o menu pergunta', async () => {
  const { window } = await panel('/ana/salao/atendimento');
  try {
    const access = panelModule(window, 'core/state').currentAccess;
    access.value = { ...access.value, preset_id: 'agenda_services_products' };
    const { dirtyRef } = panelModule(window, 'rules/rules-page');
    const prompt = panelModule(window, 'core/pending-edits').pendingEditPrompt;
    dirtyRef.value = true;
    open(window, 'servicos', { createCatalogItem: true, returnToRule: true });
    await window.happyDOM.whenAsyncComplete();
    assert.equal(prompt.value, null);
    assert.equal(view(window), 'servicos');

    await clickMenu(window, 'Atendimento');
    assert.equal(prompt.value?.sectionLabel, 'Editor de atendimento');
    prompt.value.resolve('stay');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(view(window), 'servicos');
    assert.equal(dirtyRef.value, true);

    open(window, 'atendimento', { resumeCatalog: true });
    assert.equal(prompt.value, null, 'Voltar à regra pelo cadastro continua o rascunho.');
    assert.equal(view(window), 'atendimento');
    await window.happyDOM.whenAsyncComplete();
    dirtyRef.value = true;
    await clickMenu(window, 'Início');
    assert.equal(prompt.value?.sectionLabel, 'Editor de atendimento');
    prompt.value.resolve('discard');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(view(window), 'inicio');
  } finally {
    await window.happyDOM.close();
  }
});
