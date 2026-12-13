import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import { preactDom } from '../helpers/preact-dom';
import { ConnectionsListPanel } from '../../src/client/channels/connections-list-panel';
import { AttendanceConnectionsPanel } from '../../src/client/attendance/attendance-connections-panel';
import { QuickActions } from '../../src/client/home/home-owner';

test('T29/T30 UI · Conexões, Onde atende e Início exibem controles individuais e coletivos para múltiplas conexões', () => {
  const { document, container, cleanup } = preactDom();
  try {
    // 1. ConnectionsListPanel com 2 WhatsApp e 1 Instagram.
    const actionsCalled: string[] = [];
    render(
      h(ConnectionsListPanel, {
        connections: [
          {
            id: 1,
            channel: 'whatsapp',
            label: '+55 11 90000-1101',
            externalAccountId: '1101',
            status: 'connected',
            healthStatus: 'connected',
            connectionVersion: 1,
            aiEnabled: true,
            aiVersion: 1,
            attendanceId: 'default',
            attendanceName: 'Formação',
          },
          {
            id: 2,
            channel: 'whatsapp',
            label: '+55 11 90000-1102',
            externalAccountId: '1102',
            status: 'connected',
            healthStatus: 'connected',
            connectionVersion: 1,
            aiEnabled: false,
            aiVersion: 1,
            attendanceId: 'avancado',
            attendanceName: 'Avançado',
          },
          {
            id: 3,
            channel: 'instagram',
            label: '@bela.formacao',
            externalAccountId: '178414000101',
            status: 'error',
            healthStatus: 'error',
            connectionVersion: 1,
            aiEnabled: false,
            aiVersion: 1,
            attendanceId: null,
          },
        ],
        canManage: true,
        busy: false,
        actions: {
          onAddWhatsApp: () => actionsCalled.push('add-wa'),
          onAddInstagram: () => actionsCalled.push('add-ig'),
          onReconnect: (item) => actionsCalled.push(`reconnect-${item.id}`),
          onDisconnect: (item) => actionsCalled.push(`disconnect-${item.id}`),
        },
      }),
      container,
    );
    assert.ok(container.textContent?.includes('Números de WhatsApp (2)'));
    assert.ok(container.textContent?.includes('Contas do Instagram (1)'));
    assert.ok(container.textContent?.includes('Requer atenção'));
    (container.querySelector('[data-add-connection="whatsapp"]') as HTMLButtonElement).click();
    (container.querySelector('[data-reconnect-connection="3"]') as HTMLButtonElement).click();
    assert.deepEqual(actionsCalled, ['add-wa', 'reconnect-3']);

    // 2. AttendanceConnectionsPanel permite trocar atendimento e pausar/ligar individualmente.
    const switched: string[] = [];
    render(
      h(AttendanceConnectionsPanel, {
        connections: [
          {
            id: 1,
            channel: 'whatsapp',
            label: '+55 11 90000-1101',
            status: 'connected',
            healthStatus: 'connected',
            connectionVersion: 1,
            aiEnabled: true,
            aiVersion: 1,
            attendanceId: 'default',
            bindingRevision: 1,
          },
          {
            id: 2,
            channel: 'whatsapp',
            label: '+55 11 90000-1102',
            status: 'connected',
            healthStatus: 'connected',
            connectionVersion: 1,
            aiEnabled: false,
            aiVersion: 1,
            attendanceId: null,
            bindingRevision: null,
          },
        ],
        profiles: [
          {
            id: 'default',
            name: 'Formação',
            isDefault: true,
            revision: 1,
            overrides: {},
            validOfferIds: ['item-a'],
            allowCatalogActions: false,
            ruleId: null,
            ready: true,
            boundAccounts: [],
            reach: { connectedCount: 1, enabledCount: 1 },
          },
          {
            id: 'adv',
            name: 'Avançado',
            isDefault: false,
            revision: 1,
            overrides: {},
            validOfferIds: ['item-b'],
            allowCatalogActions: false,
            ruleId: null,
            ready: true,
            boundAccounts: [],
            reach: { connectedCount: 0, enabledCount: 0 },
          },
        ],
        busy: false,
        onSwitchBinding: (input) => {
          switched.push(`${input.channelAccountId}->${input.attendanceId}`);
        },
        onToggleConnectionAi: (item) => {
          switched.push(`toggle-${item.id}`);
        },
      }),
      container,
    );
    const select = container.querySelector(
      '[data-connection-binding-select="1"]',
    ) as HTMLSelectElement;
    select.value = 'adv';
    select.dispatchEvent(new document.defaultView!.Event('change', { bubbles: true }));
    const toggle2 = container.querySelector('[data-connection-toggle-ai="2"]') as HTMLButtonElement;
    assert.equal(toggle2.disabled, true, 'conexão sem atendimento não pode ligar IA');
    assert.deepEqual(switched, ['1->adv']);

    // 3. Início QuickActions distingue "Pausar esta conexão" de "Pausar todas (2)".
    const paused: string[] = [];
    render(
      h(QuickActions, {
        home: {
          preset_id: 'link_sales',
          niche_template: 'infoproduct',
          mode: 'operating',
          journey: [],
          pending: [],
          numbers: [],
          owner_questions: [],
          quick_actions: ['pause_ai'],
          recommendations: [],
        } as any,
        quick: {
          action: 'pause_ai',
          day: '2026-12-13',
          start: '',
          end: '',
          busy: false,
          error: '',
          pause: {
            workspaceSlug: 'bela',
            labels: ['+55 11 90000-1101', '+55 11 90000-1103'],
            impactId: 'imp-1',
            targets: [
              {
                channelAccountId: 1,
                label: '+55 11 90000-1101',
                expectedConnectionVersion: 1,
                expectedAiVersion: 1,
              },
              {
                channelAccountId: 3,
                label: '+55 11 90000-1103',
                expectedConnectionVersion: 1,
                expectedAiVersion: 1,
              },
            ],
          },
        },
        actions: {
          onOpen: () => {},
          onAnswerInput: () => {},
          onAnswer: () => {},
          onQuick: () => {},
          onQuickInput: () => {},
          onQuickConfirm: () => paused.push('all'),
          onQuickPauseOne: (id) => paused.push(`one-${id}`),
        },
      }),
      container,
    );
    assert.ok(container.textContent?.includes('Pausar todas (2)'));
    (container.querySelector('[data-home-pause-one="1"]') as HTMLButtonElement).click();
    assert.deepEqual(paused, ['one-1']);
  } finally {
    cleanup();
  }
});
