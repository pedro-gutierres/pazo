import { groupSupportHistory } from '../../src/client/support/support-history';
import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { assetPath } from '../../src/views/assets';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';

test('Suporte preserva histórico, rascunho e identidade da retentativa', async () => {
  const window = await dom(INBOX_HTML, []);
  const field = (id: string) => window.document.getElementById(id) as any;
  const now = new Date().toISOString();
  const messages = [
    { id: '2', role: 'user', content: 'Posso usar uma agenda externa?', createdAt: now },
    { id: '3', role: 'assistant', content: '<script>exemplo literal</script>', createdAt: now },
  ];
  const calls: Array<{ path: string; body: any }> = [];
  let state: any;
  let sends = 0;
  const wait = () => window.happyDOM.whenAsyncComplete();
  const type = (value: string) => {
    field('supportMessageInput').value = value;
    field('supportMessageInput').dispatchEvent(new window.Event('input'));
  };
  const submit = () =>
    field('supportForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  try {
    window.fetch = (async (url: string, options: RequestInit) => {
      const path = String(url),
        body = options.body ? JSON.parse(String(options.body)) : null;
      calls.push({ path, body });
      if (path === '/api/support/conversations') {
        return window.Response.json({
          conversations: state
            ? [{ id: state.threadId, title: 'Agenda externa', updatedAt: now }]
            : [],
          before: null,
        });
      }
      if (path === '/api/support/chat') {
        sends++;
        if (sends === 1)
          return window.Response.json({ error: 'Aguarde um momento.' }, { status: 429 });
        if (sends === 2) {
          state = {
            threadId: body.threadId,
            messages: [messages[0]],
            before: null,
            turn: { status: 'failed', requestId: body.requestId, leaseUntil: 0 },
          };
          return window.Response.json(
            { error: 'A IA está indisponível.', messageSaved: true },
            { status: 502 },
          );
        }
        state = { threadId: body.threadId, messages, before: '2', turn: null };
        return window.Response.json(state);
      }
      assert.equal(
        new URL(path, 'https://unit.invalid').searchParams.get('threadId'),
        state.threadId,
      );
      if (path.includes('before='))
        return window.Response.json({
          ...state,
          before: null,
          turn: null,
          messages: [{ id: '1', role: 'assistant', content: 'Mensagem anterior', createdAt: now }],
        });
      return window.Response.json(state);
    }) as any;
    loadScripts(window, ['inbox/support']);
    field('supportOpenButton').click();
    assert.deepEqual(calls, []);
    assert.equal(field('supportConversationView').dataset.empty, 'true');

    type(messages[0].content);
    submit();
    assert.equal(field('supportConversationView').dataset.empty, 'false');
    await wait();
    assert.match(field('supportNotice').textContent, /Aguarde um momento/);
    assert.equal(field('supportMessageInput').value, messages[0].content);
    submit();
    await wait();
    assert.match(field('supportNotice').textContent, /mensagem ficou registrada/);
    assert.match(field('supportMessagesArea').textContent, /Posso usar uma agenda externa/);
    assert.equal(field('supportMessageInput').value, '');
    assert.equal(field('supportRetryButton').hidden, false);
    field('supportRetryButton').click();
    await wait();
    const attempts = calls.filter((call) => call.path === '/api/support/chat');
    assert.deepEqual(attempts[0].body, attempts[1].body);
    assert.deepEqual(attempts[2].body, {
      threadId: attempts[1].body.threadId,
      requestId: attempts[1].body.requestId,
      screen: 'overview',
    });
    assert.match(field('supportMessagesArea').textContent, /<script>exemplo literal<\/script>/);
    assert.equal(field('supportMessagesArea').querySelector('script'), null);
    field('supportHistoryButton').click();
    await wait();
    assert.match(field('supportMessagesArea').firstElementChild.textContent, /Mensagem anterior/);
    assert.equal(field('supportHistoryButton').hidden, true);

    type('Rascunho');
    field('supportShowHistoryButton').click();
    await wait();
    assert.equal(field('supportCloseButton').hidden, true);
    assert.equal(field('supportConversationView').hasAttribute('inert'), true);
    assert.match(field('supportConversationList').textContent, /Hoje.*Agenda externa/);
    field('supportCloseButton').click();
    assert.ok(window.document.body.classList.contains('pz-support-open'));
    field('supportBackButton').click();
    await wait();
    assert.equal(field('supportMessageInput').value, 'Rascunho');
    assert.equal(field('supportCloseButton').hidden, false);
    field('supportShowHistoryButton').click();
    await wait();
    field('supportNewButton').click();
    assert.equal(field('supportMessageInput').value, '');
    assert.equal(field('supportConversationView').dataset.empty, 'true');
    assert.deepEqual(calls.filter((call) => call.body).length, 3);
  } finally {
    await window.happyDOM.close();
  }
});

test('Resposta de suporte segue para o chat de origem ao selecionar outro', async () => {
  const window = await dom(INBOX_HTML, []);
  const field = (id: string) => window.document.getElementById(id) as any;
  const now = new Date().toISOString();
  let first: any;
  let resolveAnswer: (value: unknown) => void;
  const answer = new Promise((resolve) => {
    resolveAnswer = resolve;
  });
  const state = (threadId: string, content: string) => ({
    threadId,
    before: null,
    turn: null,
    messages: [{ id: '1', role: 'assistant', content, createdAt: now }],
  });
  try {
    window.fetch = (async (path: string, options: RequestInit) => {
      if (path === '/api/support/conversations')
        return window.Response.json({
          conversations: [
            { id: 'older', title: 'Chat anterior', updatedAt: now },
            { id: first.threadId, title: 'Chat atual', updatedAt: now },
          ],
          before: null,
        });
      if (path.endsWith('/chat')) {
        first = JSON.parse(String(options.body));
        return window.Response.json(await answer);
      }
      const id = new URL(path, 'https://unit.invalid').searchParams.get('threadId');
      return window.Response.json(id === 'older' ? state(id, 'Outra resposta') : await answer);
    }) as any;
    loadScripts(window, ['inbox/support']);
    field('supportOpenButton').click();
    const input = field('supportMessageInput');
    input.value = 'Pergunta nova';
    input.dispatchEvent(new window.Event('input'));
    field('supportForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    field('supportShowHistoryButton').click();

    const button = await new Promise<HTMLButtonElement>((resolve, reject) => {
      const retry = (remaining: number) => {
        const item = field('supportConversationList').querySelector('[data-thread-id="older"]');
        if (item) resolve(item);
        else if (remaining) setTimeout(() => retry(remaining - 1), 10);
        else reject(new Error('Conversa anterior não apareceu'));
      };
      retry(100);
    });
    button.click();
    input.focus();
    input.value = 'Rascunho do chat anterior';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(field('supportSendButton').disabled, true);
    resolveAnswer(state(first.threadId, 'Resposta do primeiro chat'));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.activeElement, input);
    assert.equal(input.value, 'Rascunho do chat anterior');
    assert.match(field('supportMessagesArea').textContent, /Outra resposta/);
    assert.doesNotMatch(field('supportMessagesArea').textContent, /Resposta do primeiro chat/);
    field('supportShowHistoryButton').click();
    await window.happyDOM.whenAsyncComplete();
    field('supportConversationList')
      .querySelector('[data-thread-id="' + first.threadId + '"]')
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('supportMessagesArea').textContent, /Resposta do primeiro chat/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Histórico agrupa por data de Brasília e respeita os limites de cada período', () => {
  const now = Date.parse('2026-11-28T01:00:00Z');
  const dates = [
    '2026-11-28T00:30:00Z',
    '2026-11-26T18:00:00Z',
    '2026-11-23T18:00:00Z',
    '2026-10-29T18:00:00Z',
    '2026-05-27T18:00:00Z',
    '2026-05-26T18:00:00Z',
  ];
  const items = dates.map((updatedAt, index) => ({
    id: String(index),
    title: 'Conversa ' + index,
    updatedAt,
  }));
  const groups = groupSupportHistory(items, now);
  assert.deepEqual(
    groups.map((group) => group.label),
    ['Hoje', 'Ontem', 'Esta semana', 'Últimos 30 dias', 'Últimos 6 meses', 'Último ano'],
  );
  assert.deepEqual(
    groups.flatMap((group) => group.conversations),
    items,
  );
});

test('Suporte restaura a abertura em outra página e respeita o estado atualizado ao voltar', async () => {
  const key = 'pazo_support_open:u_test';
  const html = inboxHtml(undefined, 'u_test', 'loja');
  assert.ok(html.includes(assetPath('js/inbox/dashboard.js')));
  const window = await dom(html, []);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'loja',
    });
    window.sessionStorage.setItem(key, '1');
    window.sessionStorage.setItem(
      'pazo_support_selection:u_test',
      JSON.stringify({ threadId: 'existing', history: true }),
    );
    loadScripts(window, ['inbox/boot-body']);
    assert.ok(window.document.body.classList.contains('pz-support-open'));

    const requests: string[] = [];
    window.fetch = (async (input: string, options: RequestInit) => {
      requests.push(input);
      assert.equal(new window.Headers(options.headers as any).has('X-Workspace-Slug'), false);
      if (input === '/api/support/conversations')
        return window.Response.json({ conversations: [], before: null });
      return window.Response.json({
        threadId: 'existing',
        messages: [{ id: '1', role: 'assistant', content: 'Conversa existente', createdAt: '' }],
      });
    }) as any;
    loadScripts(window, ['inbox/core', 'inbox/support']);
    await window.happyDOM.whenAsyncComplete();
    const panel = window.document.getElementById('supportPanel')!;
    assert.equal(panel.hasAttribute('inert'), false);
    assert.equal(window.document.getElementById('supportChat')!.dataset.view, 'history');
    assert.equal(window.document.getElementById('supportCloseButton')!.hidden, true);
    window.document.getElementById('supportBackButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(panel.textContent, /Conversa existente/);
    assert.ok(requests.includes('/api/support?threadId=existing'));
    assert.ok(requests.includes('/api/support/conversations'));

    window.sessionStorage.removeItem(key);
    window.dispatchEvent(Object.assign(new window.Event('pageshow'), { persisted: true }));
    assert.ok(!window.document.body.classList.contains('pz-support-open'));
    assert.ok(panel.hasAttribute('inert'));
  } finally {
    await window.happyDOM.close();
  }
});
