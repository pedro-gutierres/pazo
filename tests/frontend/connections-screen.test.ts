import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { preactDom } from '../helpers/preact-dom';
import {
  ConnectionsScreen,
  type ConnectionDetailChannel,
} from '../../src/client/channels/connections-screen';
import type { ConnectionsWebhooksState } from '../../src/client/channels/connections-webhooks';
import type { IntegrationsState } from '../../src/client/channels/integrations-panel';
import type { WorkspaceIntegration } from '../../src/integrations/integrations-contract';

function baseProps(overrides?: {
  activeChannel?: ConnectionDetailChannel;
  webhooks?: Partial<ConnectionsWebhooksState>;
  integrations?: Partial<IntegrationsState>;
  vertical?: 'agenda' | 'orders';
  calls?: string[];
}) {
  const calls = overrides?.calls ?? [];
  return {
    vertical: overrides?.vertical ?? ('agenda' as const),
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
    integrations: {
      loaded: true,
      integrations: [],
      notice: '',
      busy: null,
      ...overrides?.integrations,
    },
    integrationActions: {
      onConnect: (provider: string) => calls.push(`connect:${provider}`),
      onDisconnect: (provider: string) => calls.push(`disconnect:${provider}`),
      onSettings: (settings: { max_installments: number; order_minutes: number }) =>
        calls.push(`settings:${settings.max_installments}:${settings.order_minutes}`),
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
    // Sem serviço configurado no Worker, a seção dos serviços nem aparece.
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

test('Conexões mostra o Mercado Pago em destaque, com parcelas e validade quando conectado', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const mercadoPago = (status: WorkspaceIntegration['status']): WorkspaceIntegration => ({
      provider: 'mercadopago',
      status,
      account: status === 'disconnected' ? null : 'PIZZARIA',
      settings: status === 'connected' ? { max_installments: 3, order_minutes: 30 } : null,
    });
    const draw = (item: WorkspaceIntegration) =>
      render(
        h(ConnectionsScreen, {
          ...baseProps({ vertical: 'orders', calls, integrations: { integrations: [item] } }),
        }),
        dom.container,
      );

    draw(mercadoPago('disconnected'));
    const card = dom.document.getElementById('integrationCard-mercadopago')!;
    assert.match(card.textContent!, /Receba Pix e cartão sem conferir comprovante/);
    const connect = Array.from(card.querySelectorAll('button')).find((button) =>
      /Conectar Mercado Pago/.test(button.textContent!),
    )!;
    connect.click();
    assert.deepEqual(calls, ['connect:mercadopago']);
    assert.equal(card.querySelector('[name="max_installments"]'), null);

    draw(mercadoPago('needs_reconnect'));
    assert.match(dom.container.textContent!, /Atenção/);
    assert.match(dom.container.textContent!, /Entrar de novo/);

    draw(mercadoPago('connected'));
    assert.match(dom.container.textContent!, /Conta PIZZARIA/);
    const installments = dom.container.querySelector<HTMLSelectElement>(
      '[name="max_installments"]',
    )!;
    assert.equal(installments.value, '3');
    installments.value = '6';
    installments.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(calls.at(-1), 'settings:6:30');
    const minutes = dom.container.querySelector<HTMLSelectElement>('[name="order_minutes"]')!;
    minutes.value = '60';
    minutes.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(calls.at(-1), 'settings:3:60');
  } finally {
    dom.cleanup();
  }
});
