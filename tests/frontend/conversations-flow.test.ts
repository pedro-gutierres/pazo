import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, workspaceAccess } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

test('O painel abre a foto e baixa o mesmo anexo pela janela', async () => {
  const window = await dom(inboxHtml(undefined, 'ana', 'loja'), []);
  try {
    const dialog = window.document.querySelector<HTMLDialogElement>('#imageLightboxModal')!;
    assert.equal(dialog.open, false);
    panelModule(window, 'chat/messages').openImageLightbox(15, 2);
    assert.equal(dialog.open, true);
    assert.equal(
      dialog.querySelector('#lightboxImg')?.getAttribute('src'),
      '/api/media?msg_id=15&w=loja&attachment=2',
    );
    assert.equal(
      dialog.querySelector('#lightboxDownloadBtn')?.getAttribute('href'),
      '/api/media?msg_id=15&w=loja&attachment=2&download=1',
    );
    assert.equal(window.document.activeElement?.getAttribute('aria-label'), 'Fechar imagem');
    dialog.querySelector<HTMLButtonElement>('[data-close-image-lightbox]')?.click();
    assert.equal(dialog.open, false);
    assert.equal(dialog.querySelector('img'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('IA sem ativação mostra um só aviso com o caminho, e não no topo da conversa', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      ...panelModule(window, 'core/state').currentUser.value,
      canManageWorkspace: true,
    };
    (window as any).isCrucialTrainingComplete = () => true;
    panelModule(window, 'core/state').currentAccess.value = { can_operate: false };
    panelModule(window, 'core/state').activeConversationId.value = 'chat';
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 0, can_send: 1 },
    ];
    const doc = window.document;
    const notice = doc.getElementById('chatActivationNotice')!;
    assert.equal(notice.hidden, false);
    assert.match(
      notice.textContent!,
      /A IA ainda não responde neste canal.*Faltam etapas em Atendimento/s,
    );
    assert.equal(doc.getElementById('chatActivationAction')!.dataset.chatNav, 'atendimento');
    assert.equal(isVisible(doc.getElementById('activeAiBadge')), false);
    assert.equal(
      doc.getElementById('sideAiStatusText')!.textContent,
      'IA ainda não ativada neste canal',
    );
    assert.equal(doc.getElementById('brasiliaTimeWidget'), null);
    assert.doesNotMatch(doc.body.textContent!, /indisponível neste canal/);

    panelModule(window, 'core/state').currentAccess.value = { can_operate: true };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    assert.equal(notice.hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Transferência aparece uma vez, na conversa, e some ao reativar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentAccess.value = { can_operate: true };
    panelModule(window, 'core/state').activeConversationId.value = 'chat';
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 1, handoff_reason: '<b>Motivo</b>' },
    ];
    panelModule(window, 'core/state').activeAiPaused.value = true;
    const notice = window.document.getElementById('chatHandoffNotice')!;
    assert.equal(isVisible(notice), true);
    assert.match(notice.textContent!, /Precisa de atendimento humano/);
    const reason = notice.querySelector('[data-handoff-reason]')!;
    assert.equal(reason.textContent, '<b>Motivo</b>');
    assert.equal(reason.children.length, 0);
    assert.equal(window.document.getElementById('sideHandoffNotice'), null);
    assert.equal(
      window.document.getElementById('activeAiBadge')!.textContent,
      'Precisa de atendimento humano',
    );
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 1, handoff_reason: null },
    ];
    assert.equal(window.document.getElementById('activeAiBadge')!.textContent, 'IA pausada');
    panelModule(window, 'core/state').activeAiPaused.value = false;
    assert.equal(isVisible(notice), false);
  } finally {
    await window.happyDOM.close();
  }
});

test('Chat atualiza os estados de respostas pendentes fora de foco sem mensagem nova', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.document.body.dataset.view = 'conversas';
    panelModule(window, 'core/state').currentAccess.value = {
      can_operate: true,
      can_read_history: true,
    };
    panelModule(window, 'core/state').activeConversationId.value = null;
    panelModule(window, 'core/state').conversations.value = [
      {
        id: 'pending',
        contact_name: 'Contato 1',
        external_contact_id: '5511999990000',
        ai_paused: 0,
        reply_scheduled_for: 100,
      },
      {
        id: 'idle',
        contact_name: 'Contato 2',
        external_contact_id: '5511999990001',
        ai_paused: 0,
        reply_scheduled_for: null,
      },
    ];
    const label = (id: string) =>
      window.document.querySelector(`[data-chat-id="${id}"]`)!.textContent;
    assert.match(label('pending'), /IA respondendo…/);
    assert.match(label('idle'), /IA ativa/);
    window.fetch = (async () =>
      window.Response.json({
        reply_states: [{ id: 'idle', ai_paused: 1, reply_scheduled_for: null }],
      })) as any;
    await panelModule(window, 'core/polling').checkSync();
    assert.match(label('pending'), /IA ativa/);
    assert.match(label('idle'), /IA pausada/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Conversa mostra a origem do contato só para leitura, sem venda, agendamento nem apagar histórico', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      can_read_history: true,
      modules: { agenda: true, tracking: true },
    };
    window.fetch = (async (url: string) => {
      if (url.endsWith('/conversations'))
        return window.Response.json({
          conversations: [
            {
              id: 'conversation-id',
              contact_name: 'Contato',
              external_contact_id: '5511999990000',
            },
          ],
        });
      return window.Response.json({
        messages: [],
        conversation: { ai_paused: 1 },
        attribution: {
          source: 'meta_ctwa',
          ad_headline: '<script>Anúncio</script>',
          has_ctwa_clid: true,
        },
        conversions: { count: 0, total_cents: 0, recent: [] },
      });
    }) as any;
    await panelModule(window, 'core/router').selectNavigationTab('conversas', {
      conversationId: 'conversation-id',
    });
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.getElementById('chatTrackingCard')!.hidden, false);
    assert.match(
      doc.getElementById('chatAttributionDetails')!.textContent!,
      /<script>Anúncio<\/script>/,
    );
    assert.equal(doc.querySelector('#chatAttributionDetails script'), null);
    for (const id of [
      'toggleChatConversion',
      'chatConversionForm',
      'btnScheduleThisPatient',
      'btnClearChat',
      'sideProcedureDetected',
    ])
      assert.equal(doc.getElementById(id), null, id);
  } finally {
    await window.happyDOM.close();
  }
});

test('Conversas alterna entre canais pelo seletor e descarta polling do canal anterior', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/chat.js',
  ]);
  try {
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services',
      can_read_history: true,
      can_operate: true,
      modules: { agenda: true },
      channels: {
        whatsapp: { ...workspaceAccess().channels.whatsapp, can_operate: true },
        instagram: { ...workspaceAccess().channels.instagram, can_operate: true },
      },
    };
    const requests: string[] = [];
    let completeOldPoll!: (response: unknown) => void;
    window.fetch = (async (url: string, init?: RequestInit) => {
      requests.push(url);
      if (url.includes('/whatsapp/conversations/sync'))
        return new Promise((resolve) => {
          completeOldPoll = resolve;
        });
      if (url.includes('/instagram/conversations/sync')) {
        return window.Response.json({
          active_can_send: false,
          active_ai_paused: false,
          active_returning_customer: true,
          reply_states: [],
        });
      }
      if (url.endsWith('/whatsapp/conversations')) {
        return window.Response.json({
          conversations: [
            {
              id: 'wa-convo',
              external_contact_id: '5511999990000',
              contact_name: 'Nome WhatsApp',
              ai_paused: 0,
            },
          ],
        });
      }
      if (url.endsWith('/wa-convo/messages')) {
        return window.Response.json({ conversation: { ai_paused: 0 }, messages: [] });
      }
      if (url.endsWith('/instagram/conversations')) {
        return window.Response.json({
          conversations: [
            {
              id: 'ig-convo',
              external_contact_id: '900',
              contact_name: 'Nome Instagram',
              contact_username: 'pazo.ig',
              ai_paused: 0,
              can_send: 1,
              returning_customer: 1,
            },
          ],
        });
      }
      if (url.endsWith('/ig-convo/messages')) {
        return window.Response.json({
          conversation: { ai_paused: 0, returning_customer: 1 },
          messages: [
            {
              id: 8,
              channel: 'instagram',
              direction: 'in',
              body: 'Minha foto',
              created_at: '2026-11-19 15:00:00',
              media_type: 'image',
              media_key: 'private',
              attachments: [{ position: 1, media_type: 'audio' }],
            },
            {
              id: 9,
              channel: 'instagram',
              direction: 'in',
              body: '[Imagem recebida]',
              created_at: '2026-11-19 15:01:00',
              media_type: 'image',
              media_key: 'private',
            },
          ],
        });
      }
      if (url.endsWith('/ig-convo/send')) {
        assert.equal(init?.method, 'POST');
        assert.equal(JSON.parse(String(init?.body)).text, 'Olá pelo Insta');
        return window.Response.json({
          success: true,
          ai_paused: true,
          channel_sent: true,
          sent_parts: 1,
        });
      }
      throw new Error('Unexpected request: ' + url);
    }) as any;
    const doc = window.document;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const conversations = doc.querySelector<HTMLButtonElement>('[data-nav-tab="conversas"]')!;
    const selector = doc.querySelector<HTMLSelectElement>('#conversationChannel')!;
    conversations.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.querySelector('h1')?.textContent, 'Conversas');
    assert.equal(
      window.location.pathname + window.location.search,
      '/u_test/test/conversas?canal=whatsapp&conversa=wa-convo',
    );
    assert.equal(selector.value, 'whatsapp');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'wa-convo');
    doc.querySelector<HTMLInputElement>('#searchInput')!.value = 'Nome WhatsApp';

    const poll = panelModule(window, 'core/polling').checkSync();
    assert.ok(completeOldPoll);
    const channelButton = (channel: string) =>
      doc.querySelector<HTMLButtonElement>(`[data-conversation-channel="${channel}"]`)!;
    const chooseChannel = (label: string) => {
      const button = channelButton(label === 'Instagram' ? 'instagram' : 'whatsapp');
      button.focus();
      button.click();
    };
    chooseChannel('Instagram');
    assert.equal(window.location.search, '?canal=instagram');
    assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    assert.equal(doc.querySelector<HTMLInputElement>('#searchInput')!.value, '');
    assert.equal(doc.activeElement, channelButton('instagram'));
    assert.equal(channelButton('instagram').getAttribute('aria-pressed'), 'true');
    assert.equal(channelButton('whatsapp').getAttribute('aria-pressed'), 'false');
    await window.happyDOM.whenAsyncComplete();
    completeOldPoll(
      window.Response.json({ has_new_global: true, latest_id: 999, active_ai_paused: true }),
    );
    await poll;
    assert.equal(panelModule(window, 'core/state').activeChannel.value, 'instagram');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'ig-convo');
    assert.notEqual(panelModule(window, 'core/state').highestKnownMsgId.value, 999);
    assert.equal(window.document.getElementById('activeContactPhone')!.textContent, '@pazo.ig');
    assert.equal(window.document.getElementById('chatAttachButton')!.hidden, false);
    assert.ok(window.document.querySelector('#messagesArea audio[src*="attachment=1"]'));
    const area = window.document.getElementById('messagesArea')!.textContent!;
    assert.match(area, /Minha foto/);
    assert.doesNotMatch(area, /\[Imagem recebida\]/);
    assert.equal(doc.getElementById('chatReturningCustomer'), null);
    assert.equal(panelModule(window, 'core/state').activeAiPaused.value, false);

    const input = window.document.getElementById('messageInput') as any;
    input.value = 'Olá pelo Insta';
    input.dispatchEvent(new window.Event('input'));
    doc
      .getElementById('chatSendForm')!
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('/api/channels/instagram/conversations/ig-convo/send'));
    await panelModule(window, 'core/polling').checkSync();
    assert.equal(input.disabled, true);

    chooseChannel('WhatsApp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      window.location.pathname + window.location.search,
      '/u_test/test/conversas?canal=whatsapp&conversa=wa-convo',
    );
    assert.equal(panelModule(window, 'core/state').activeChannel.value, 'whatsapp');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'wa-convo');
    assert.equal(doc.getElementById('chatAttachButton')!.hidden, true);

    for (const hash of ['#instagram-conversas', '#whatsapp-conversas']) {
      window.history.replaceState(null, '', hash);
      window.dispatchEvent(new window.PopStateEvent('popstate'));
      await window.happyDOM.whenAsyncComplete();
      const instagram = hash.startsWith('#instagram');
      assert.equal(
        window.location.pathname + window.location.search + window.location.hash,
        instagram
          ? '/u_test/test/conversas?canal=instagram&conversa=ig-convo'
          : '/u_test/test/conversas?canal=whatsapp&conversa=wa-convo',
      );
      assert.equal(selector.value, instagram ? 'instagram' : 'whatsapp');
      assert.equal(channelButton('instagram').getAttribute('aria-pressed'), String(instagram));
      assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    }
  } finally {
    await window.happyDOM.close();
  }
});

test('Horário da volta da IA aparece como hoje, amanhã ou data, no horário de Brasília', async () => {
  const { aiResumeWhen } = await import('../../src/client/chat/ai-resume-when');
  const now = Date.parse('2026-12-03T15:00:00Z');
  assert.equal(aiResumeWhen('2026-12-03T20:30:00.000Z', now), 'hoje às 17:30');
  assert.equal(aiResumeWhen('2026-12-04T12:05:00.000Z', now), 'amanhã às 9:05');
  assert.equal(aiResumeWhen('2026-12-10T12:00:00.000Z', now), '10/12 às 9:00');
});
