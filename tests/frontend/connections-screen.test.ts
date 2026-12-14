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
      onConnect: (provider: string, personId?: number | null) =>
        calls.push(
          personId === undefined ? `connect:${provider}` : `connect:${provider}:${personId}`,
        ),
      onDisconnect: (provider: string, _opener: unknown, personId?: number | null) =>
        calls.push(
          personId === undefined ? `disconnect:${provider}` : `disconnect:${provider}:${personId}`,
        ),
      onSettings: (settings: { max_installments: number }) =>
        calls.push(`settings:${settings.max_installments}`),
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

    const waBtn = dom.document.getElementById('btnOpenWhatsappConnection')!;
    const igBtn = dom.document.getElementById('btnOpenInstagramConnection')!;
    assert.equal(waBtn.getAttribute('aria-label'), 'Conectar WhatsApp');
    assert.equal(igBtn.getAttribute('aria-label'), 'Gerenciar Instagram');

    waBtn.click();
    assert.equal(selected, 'whatsapp');
    assert.equal(waBtn.getAttribute('aria-label'), 'Fechar detalhes do WhatsApp');
    assert.ok(dom.document.getElementById('whatsappConnectionDetail'));

    igBtn.click();
    assert.equal(selected, 'instagram');
    assert.equal(igBtn.getAttribute('aria-label'), 'Fechar detalhes do Instagram');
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

test('Conexões mostra o Mercado Pago em destaque, com as parcelas quando conectado', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const mercadoPago = (status: WorkspaceIntegration['status']): WorkspaceIntegration => ({
      provider: 'mercadopago',
      status,
      account: status === 'disconnected' ? null : 'PIZZARIA',
      settings: status === 'connected' ? { max_installments: 3 } : null,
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
    assert.equal(calls.at(-1), 'settings:6');
    assert.equal(dom.container.querySelector('[name="order_minutes"]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Google Agenda com uma pessoa: o cartão liga a agenda dela', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const google = (status: WorkspaceIntegration['status']): WorkspaceIntegration => ({
      provider: 'google_calendar',
      status: 'disconnected',
      account: null,
      settings: null,
      people: [
        {
          person_id: 7,
          name: 'Bia',
          status,
          account: status === 'connected' ? 'bia@gmail.com' : null,
        },
      ],
    });
    const draw = (item: WorkspaceIntegration) =>
      render(
        h(ConnectionsScreen, {
          ...baseProps({ calls, integrations: { integrations: [item] } }),
        }),
        dom.container,
      );
    draw(google('disconnected'));
    const card = dom.document.getElementById('integrationCard-google_calendar')!;
    assert.match(
      card.textContent!,
      /Seus compromissos do Google fecham horários aqui, e cada horário marcado vai para lá\./,
    );
    const button = (label: RegExp) =>
      Array.from(dom.container.querySelectorAll('button')).find((b) => label.test(b.textContent!))!;
    button(/Conectar Google Agenda/).click();
    assert.deepEqual(calls, ['connect:google_calendar:7']);
    assert.doesNotMatch(card.textContent!, /agenda geral/);

    draw(google('connected'));
    assert.match(dom.container.textContent!, /Conta bia@gmail\.com/);
    button(/Desconectar/).click();
    assert.equal(calls.at(-1), 'disconnect:google_calendar:7');
  } finally {
    dom.cleanup();
  }
});

test('Google Agenda com duas pessoas: cada uma em Equipe e a agenda geral no cartão', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const item: WorkspaceIntegration = {
      provider: 'google_calendar',
      status: 'disconnected',
      account: null,
      settings: null,
      people: [
        { person_id: 7, name: 'Bia', status: 'connected', account: 'bia@gmail.com' },
        { person_id: 8, name: 'Caio', status: 'disconnected', account: null },
      ],
    };
    render(
      h(ConnectionsScreen, { ...baseProps({ calls, integrations: { integrations: [item] } }) }),
      dom.container,
    );
    const card = dom.document.getElementById('integrationCard-google_calendar')!;
    assert.match(card.textContent!, /Cada pessoa conecta a própria agenda em Equipe\./);
    const general = Array.from(card.querySelectorAll('button')).find((b) =>
      /Ligar a agenda geral do negócio/.test(b.textContent!),
    )!;
    general.click();
    assert.deepEqual(calls, ['connect:google_calendar:null']);
  } finally {
    dom.cleanup();
  }
});

test('Google Agenda com uma pessoa e a agenda geral ligada: o cartão mostra a agenda geral', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const item: WorkspaceIntegration = {
      provider: 'google_calendar',
      status: 'connected',
      account: 'barbearia@gmail.com',
      settings: null,
      people: [{ person_id: 7, name: 'Bia', status: 'disconnected', account: null }],
    };
    render(
      h(ConnectionsScreen, { ...baseProps({ calls, integrations: { integrations: [item] } }) }),
      dom.container,
    );
    const card = dom.document.getElementById('integrationCard-google_calendar')!;
    assert.match(card.textContent!, /Conta barbearia@gmail\.com/);
    Array.from(card.querySelectorAll('button'))
      .find((b) => /Desconectar/.test(b.textContent!))!
      .click();
    assert.deepEqual(calls, ['disconnect:google_calendar:null']);
  } finally {
    dom.cleanup();
  }
});
