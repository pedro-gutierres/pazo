import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  buildAttributionRows,
  ChatScreen,
  type ChatScreenActions,
  type ChatScreenState,
} from '../../src/client/chat/chat-screen';
import { ConversationList } from '../../src/client/chat/conversation-list-view';
import { MessageLog, type MessageLogState } from '../../src/client/chat/message-log';
import { buildMessageLogItems } from '../../src/client/chat/messages';
import { preactDom } from '../helpers/preact-dom';
import { isVisible } from '../helpers/visibility';

function recorder<T extends object>() {
  const calls: unknown[][] = [];
  const actions = new Proxy({} as T, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args.filter((arg) => typeof arg !== 'object')]),
  });
  return { calls, actions };
}

test('Lista de conversas mostra o estado da IA e marca a conversa aberta', () => {
  const dom = preactDom();
  const { calls, actions } = recorder<any>();
  try {
    render(
      h(ConversationList, {
        state: {
          status: 'ready',
          rows: [
            {
              id: 'a',
              name: 'Ana Souza',
              time: '10:00',
              preview: 'Quero marcar',
              outgoing: true,
              status: { label: 'IA ativa', tone: 'ai' },
              campaign: 'Anúncio Meta',
              selected: true,
            },
            {
              id: 'b',
              name: 'Bruno',
              time: 'Ontem',
              preview: 'Obrigado',
              outgoing: false,
              status: { label: 'IA pausada', tone: 'attention' },
              selected: false,
            },
          ],
          contacts: [{ id: 'c1', name: 'Carla', phone: '5511999990000' }],
        },
        actions,
      }),
      dom.container,
    );
    const rows = dom.container.querySelectorAll<HTMLButtonElement>('[data-chat-id]');
    assert.match(rows[0].textContent!, /Ana Souza10:00Você: Quero marcarIA ativaAnúncio Meta/);
    assert.equal(rows[0].getAttribute('aria-current'), 'true');
    assert.equal(rows[1].hasAttribute('aria-current'), false);
    rows[1].click();
    dom.container.querySelector<HTMLButtonElement>('[data-imported-contact="c1"]')!.click();
    assert.deepEqual(calls, [
      ['onSelect', 'b'],
      ['onOpenContact', 'c1'],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Lista vazia, carregando e com erro mostra a mensagem certa', () => {
  const dom = preactDom();
  const { actions } = recorder<any>();
  try {
    const draw = (status: 'loading' | 'error' | 'ready', searching = false) =>
      render(
        h(ConversationList, { state: { status, rows: [], contacts: [], searching }, actions }),
        dom.container,
      );
    draw('loading');
    assert.equal(dom.container.textContent, 'Atualizando conversas…');
    draw('error');
    assert.equal(
      dom.container.querySelector('[role="alert"]')?.textContent,
      'Não consegui atualizar as conversas agora. Tentando reconectar…',
    );
    draw('ready');
    assert.equal(
      dom.container.textContent,
      'Nenhuma conversa ainda. Quando um cliente mandar mensagem no canal conectado, ela aparece aqui.',
    );
    draw('ready', true);
    assert.equal(dom.container.textContent, 'Nenhuma conversa encontrada.');
  } finally {
    dom.cleanup();
  }
});

test('Resposta enviada pelo celular aparece como da equipe, não da IA', () => {
  const sent = { direction: 'out', channel: 'instagram', created_at: '2026-12-16 12:00:00' };
  const authors = buildMessageLogItems([
    { ...sent, id: 1, body: 'Pelo celular', status: 'sent', message_origin: 'business_app' },
    { ...sent, id: 2, body: 'Da IA', status: 'sent', message_origin: 'live' },
    { ...sent, id: 3, body: 'Pelo painel', status: 'human', message_origin: 'live' },
  ] as Parameters<typeof buildMessageLogItems>[0]).flatMap((item) =>
    item.kind === 'message' ? [item.message.author] : [],
  );
  assert.deepEqual(authors, ['human', 'ai', 'human']);
});

test('Histórico separa os dias, identifica a IA e mostra as mídias', () => {
  const dom = preactDom();
  const { calls, actions } = recorder<any>();
  const state: MessageLogState = {
    status: 'ready',
    channel: 'whatsapp',
    older: true,
    loadingOlder: false,
    items: [
      { kind: 'day', key: 'd1', label: 'Hoje' },
      {
        kind: 'message',
        message: {
          id: 1,
          author: 'customer',
          time: '09:00',
          content: {
            type: 'audio',
            src: '/a',
            transcript: 'Quero um horário',
            unavailable: 'Áudio indisponível',
          },
          extras: [],
        },
      },
      {
        kind: 'message',
        message: {
          id: 2,
          author: 'ai',
          time: '09:01',
          delivery: 'Entregue e sincronizado',
          content: { type: 'text', text: 'Claro! Qual dia?' },
          extras: [{ type: 'audio', src: '/media?attachment=1', attachment: 1 }],
        },
      },
      {
        kind: 'message',
        message: {
          id: 3,
          author: 'human',
          time: '09:02',
          content: { type: 'image', src: '/foto', unavailable: 'Foto indisponível' },
          extras: [],
        },
      },
    ],
  };
  try {
    render(h(MessageLog, { state, actions }), dom.container);
    const text = dom.container.textContent!;
    assert.match(text, /Carregar mensagens anteriores/);
    assert.match(text, /Hoje/);
    assert.match(text, /IAClaro! Qual dia\?/);
    assert.match(text, /Você/);
    assert.doesNotMatch(text, /Atendente IA/);
    assert.ok(dom.container.querySelector('[data-chat-action="play"]'));
    assert.ok(dom.container.querySelector('audio[src*="attachment=1"]'));
    assert.ok(dom.container.querySelector('[aria-label="Entregue e sincronizado"]'));
    dom.container.querySelector<HTMLButtonElement>('[data-chat-action="older"]')!.click();
    dom.container.querySelector<HTMLButtonElement>('[data-chat-action="image"]')!.click();
    assert.deepEqual(calls, [['onOlder'], ['onImage', 3]]);
  } finally {
    dom.cleanup();
  }
});

test('Sem conversa aberta, o histórico mostra o ícone do canal', () => {
  const dom = preactDom();
  const { actions } = recorder<any>();
  try {
    const draw = (channel: 'whatsapp' | 'instagram', status: MessageLogState['status']) =>
      render(
        h(MessageLog, {
          state: { status, channel, items: [], older: false, loadingOlder: false },
          actions,
        }),
        dom.container,
      );
    draw('instagram', 'idle');
    assert.ok(dom.container.querySelector('#chatEmptyChannelIcon'));
    draw('whatsapp', 'opening');
    assert.equal(dom.container.textContent, 'Abrindo conversa…');
    draw('whatsapp', 'empty');
    assert.equal(dom.container.textContent, 'Nenhuma mensagem nesta conversa ainda.');
  } finally {
    dom.cleanup();
  }
});

function sampleChatState(overrides: Partial<ChatScreenState> = {}): ChatScreenState {
  return {
    channel: 'whatsapp',
    channelReset: false,
    search: '',
    totalCount: 1,
    hasMore: true,
    list: {
      status: 'ready',
      rows: [
        {
          id: 'c1',
          name: 'Ana Souza',
          time: '10:00',
          preview: 'Olá',
          outgoing: false,
          status: { label: 'IA ativa', tone: 'ai' },
          selected: true,
        },
      ],
      contacts: [],
      searching: false,
    },
    active: { id: 'c1', name: 'Ana Souza', phone: '5511999990000' },
    ai: {
      badgeClass: 'inline-flex bg-pz-accent-soft text-pz-accent',
      badgeText: 'IA disponível',
      toggleClass: 'inline-flex border-pz-control',
      toggleIcon: 'pause',
      toggleText: 'Pausar IA',
      sideTextClass: 'font-semibold text-pz-accent',
      sideText: 'IA disponível nesta conversa',
      showSideToggle: true,
      activationNotice: null,
      handoffReason: null,
      handoffResume: '',
      autoResumeText: '',
    },
    messages: {
      status: 'empty',
      channel: 'whatsapp',
      items: [],
      older: false,
      loadingOlder: false,
    },
    scroll: { token: 0, keepScroll: false },
    draft: 'Bom dia',
    sending: false,
    composerAvailable: true,
    attachmentName: null,
    qualification: [
      { question: 'Qual seu objetivo?', evidence: { message_id: 5, excerpt: 'Quero agendar' } },
    ],
    showTrackingCard: true,
    trackingVisible: true,
    attributionRows: buildAttributionRows(
      { source: 'meta_ctwa', campaign_label: 'Campanha X', has_ctwa_clid: true },
      'whatsapp',
    ),
    crmVisible: false,
    crm: null,
    followupVisible: false,
    followup: null,
    mobileDetailsOpen: false,
    ...overrides,
  };
}

test('ChatScreen renderiza canais, busca, envio, detalhes e janela móvel a partir do estado', () => {
  const dom = preactDom();
  const { calls, actions } = recorder<ChatScreenActions>();
  try {
    render(h(ChatScreen, { state: sampleChatState(), actions }), dom.container);
    assert.equal(dom.container.querySelector('#activeContactName')?.textContent, 'Ana Souza');
    assert.equal(dom.container.querySelector('#activeAiBadge')?.textContent, 'IA disponível');
    assert.match(
      dom.container.querySelector('#chatQualificationItems')?.textContent ?? '',
      /Quero agendar/,
    );
    assert.match(
      dom.container.querySelector('#chatAttributionDetails')?.textContent ?? '',
      /Campanha X/,
    );

    dom.container
      .querySelector<HTMLButtonElement>('[data-conversation-channel="instagram"]')!
      .click();
    const search = dom.container.querySelector<HTMLInputElement>('#searchInput')!;
    search.value = 'Ana';
    search.dispatchEvent(new Event('input'));
    dom.container.querySelector<HTMLButtonElement>('#loadMoreConversations')!.click();
    dom.container.querySelector<HTMLButtonElement>('#toggleAiBtn')!.click();
    dom.container.querySelector<HTMLButtonElement>('#openChatTracking')!.click();
    dom.container
      .querySelector<HTMLFormElement>('#chatSendForm')!
      .dispatchEvent(new Event('submit', { cancelable: true }));

    assert.deepEqual(calls, [
      ['onChannel', 'instagram'],
      ['onSearch', 'Ana'],
      ['onLoadMore'],
      ['onToggleAi'],
      ['onOpenMobileDetails'],
      ['onSend'],
    ]);

    render(
      h(ChatScreen, {
        state: sampleChatState({
          channel: 'instagram',
          attachmentName: 'foto.jpg',
          mobileDetailsOpen: true,
        }),
        actions,
      }),
      dom.container,
    );
    const dialog = dom.container.querySelector<HTMLDialogElement>('#chatTrackingDialog')!;
    assert.equal(dialog.open, true);
    assert.ok(dialog.querySelector('#chatTrackingCard'));
    assert.equal(dom.container.querySelector('#chatTrackingHome #chatTrackingCard'), null);
    assert.equal(dom.container.querySelector<HTMLInputElement>('#messageInput')!.disabled, true);
    assert.match(dom.container.querySelector('#chatAttachmentStatus')!.textContent!, /foto\.jpg/);
  } finally {
    dom.cleanup();
  }
});

test('Quem só acompanha lê a conversa sem responder nem mexer na IA', () => {
  const dom = preactDom();
  const { actions } = recorder<ChatScreenActions>();
  try {
    render(
      h(ChatScreen, { state: { ...sampleChatState(), viewOnly: true }, actions }),
      dom.container,
    );
    assert.equal(dom.container.querySelector('#activeContactName')?.textContent, 'Ana Souza');
    assert.equal(dom.container.querySelector('#chatSendForm'), null);
    assert.equal(isVisible(dom.container.querySelector('#toggleAiBtn') as any), false);
    assert.doesNotMatch(dom.container.textContent!, /Enviando por/);
  } finally {
    dom.cleanup();
  }
});
