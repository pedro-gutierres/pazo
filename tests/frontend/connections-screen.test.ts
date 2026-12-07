import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { preactDom } from '../helpers/preact-dom';
import {
  ConnectionsScreen,
  type ConnectionDetailChannel,
} from '../../src/client/channels/connections-screen';
import type { ConnectionsWebhooksState } from '../../src/client/channels/connections-webhooks';

function baseProps(overrides?: {
  activeChannel?: ConnectionDetailChannel;
  webhooks?: Partial<ConnectionsWebhooksState>;
}) {
  return {
    vertical: 'agenda' as const,
    activeChannel: overrides?.activeChannel ?? null,
    whatsapp: {
      connected: false,
      pending: false,
      connection: 'Desconectado',
      notice: '',
      connectLabel: 'Conectar WhatsApp',
      connectDisabled: false,
      pinOpen: false,
      pinPassword: '',
      pinStatus: '',
      pinVisible: false,
      pinError: '',
      demoVisible: false,
      demoDisabled: false,
    },
    instagram: {
      connected: true,
      status: 'Conectado · @studio',
      notice: '',
      logins: ['facebook', 'instagram'] as ('facebook' | 'instagram')[],
      busy: false,
    },
    webhooks: {
      loaded: true,
      busy: false,
      busyKeys: new Set<string>(),
      status: '',
      webhooks: [],
      editor: null,
      ...overrides?.webhooks,
    },
    onSelectChannel: () => {},
    whatsappActions: {
      onConnect: () => {},
      onDisconnect: () => {},
      onOpenPin: () => {},
      onClosePin: () => {},
      onPinPassword: () => {},
      onDemo: () => {},
    },
    instagramActions: {
      onConnect: () => {},
      onDisconnect: () => {},
    },
    webhookActions: {
      onNew: () => {},
      onClose: () => {},
      onChange: () => {},
      onSave: () => {},
      onAction: () => {},
    },
  };
}

test('Conexões mostra cartões de WhatsApp e Instagram, oculta integrações indisponíveis e expande detalhes', () => {
  const dom = preactDom();
  try {
    let selected: ConnectionDetailChannel = null;
    const draw = () =>
      render(
        h(ConnectionsScreen, {
          ...baseProps({ activeChannel: selected }),
          onSelectChannel: (channel) => {
            selected = channel;
            draw();
          },
        }),
        dom.container,
      );
    draw();

    assert.ok(dom.document.getElementById('connectionCardWhatsapp'));
    assert.ok(dom.document.getElementById('connectionCardInstagram'));
    // Nenhuma integração da agenda está disponível ainda (available: false).
    assert.equal(dom.document.getElementById('connectionsIntegrationsHeading'), null);
    assert.equal(dom.document.getElementById('whatsappConnectionDetail'), null);

    dom.document.getElementById('btnOpenWhatsappConnection')!.click();
    assert.equal(selected, 'whatsapp');
    assert.ok(dom.document.getElementById('whatsappConnectionDetail'));

    dom.document.getElementById('btnOpenInstagramConnection')!.click();
    assert.equal(selected, 'instagram');
    assert.ok(dom.document.getElementById('instagramConnectionDetail'));
    assert.equal(dom.document.getElementById('whatsappConnectionDetail'), null);
  } finally {
    dom.cleanup();
  }
});

test('Conexões abre e cancela o editor de webhook dentro de Avançado sem quebrar o restante da tela', () => {
  const dom = preactDom();
  try {
    const webhooksState: ConnectionsWebhooksState = {
      loaded: true,
      busy: false,
      busyKeys: new Set(),
      status: '',
      webhooks: [
        {
          id: 'h1',
          name: 'Make',
          url: 'https://hook.example.com/pazo',
          events: ['lead.created'],
          active: true,
          has_secret: false,
        },
      ],
      editor: null,
    };
    const actionsCalled: string[] = [];
    const draw = () =>
      render(
        h(ConnectionsScreen, {
          ...baseProps({ webhooks: webhooksState }),
          webhookActions: {
            onNew: () => {
              webhooksState.editor = {
                name: '',
                url: '',
                secret: '',
                events: ['lead.created'],
                active: true,
                hasSecret: false,
              };
              draw();
            },
            onClose: () => {
              webhooksState.editor = null;
              draw();
            },
            onChange: (update) => {
              if (webhooksState.editor) Object.assign(webhooksState.editor, update);
              draw();
            },
            onSave: () => {},
            onAction: (action, id) => {
              actionsCalled.push(`${action}:${id}`);
            },
          },
        }),
        dom.container,
      );
    draw();

    const details = dom.document.getElementById(
      'connectionsAdvancedWebhooks',
    ) as HTMLDetailsElement;
    assert.equal(details.open, true);
    const form = dom.document.getElementById('trackingHookForm')!;
    assert.equal(form.hidden, true);

    dom.document.getElementById('trackingNewHook')!.click();
    assert.equal(form.hidden, false);
    assert.equal(dom.document.activeElement?.getAttribute('name'), 'name');

    dom.document.getElementById('trackingCancelHook')!.click();
    assert.equal(form.hidden, true);

    const testButton = [...dom.document.querySelectorAll('#trackingHooksList button')].find(
      (btn) => btn.textContent === 'Enviar teste',
    ) as HTMLButtonElement;
    testButton.click();
    assert.deepEqual(actionsCalled, ['test:h1']);
  } finally {
    dom.cleanup();
  }
});
