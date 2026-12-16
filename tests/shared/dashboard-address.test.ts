import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_PAGES,
  accountPath,
  connectionTab,
  conversationTab,
  defaultWorkspaceTab,
  readDashboardAddress,
  WORKSPACE_PAGES,
  workspacePath,
} from '../../src/shared/dashboard-navigation';
import { isReservedWorkspaceSlug } from '../../src/shared/slug';

const read = (address: string) => readDashboardAddress(new URL(address, 'https://pazo.test'));

test('Cada tela do negócio e da Conta tem um endereço e volta para a mesma aba', () => {
  for (const [tab, page] of Object.entries(WORKSPACE_PAGES)) {
    const path = workspacePath('ana', 'salao', tab);
    assert.equal(path, `/ana/salao/${page}`);
    assert.deepEqual(read(path), { tab, query: {} });
  }
  for (const [tab, page] of Object.entries(ACCOUNT_PAGES)) {
    const path = accountPath('ana', tab as keyof typeof ACCOUNT_PAGES);
    assert.equal(path, `/ana/${page}`);
    assert.deepEqual(read(path), { tab, query: {} });
  }
  assert.equal(accountPath(undefined), '/home');
  assert.equal(workspacePath('ana', 'salao'), '/ana/salao');
  assert.equal(workspacePath('ana', 'salao', 'inventada'), '/ana/salao');
  assert.equal(read('/ana/salao').tab, null);
  assert.equal(read('/ana/salao/inventada').tab, null);
});

test('O canal e o que está aberto vão em parâmetros, iguais para os dois canais', () => {
  for (const channel of ['whatsapp', 'instagram'] as const) {
    const conversation = workspacePath('ana', 'salao', conversationTab(channel), {
      conversa: 'c/1',
    });
    assert.equal(conversation, `/ana/salao/conversas?canal=${channel}&conversa=c%2F1`);
    assert.deepEqual(read(conversation), {
      tab: `conversas/${channel}`,
      query: { canal: channel, conversa: 'c/1' },
    });
    assert.equal(
      workspacePath('ana', 'salao', connectionTab(channel)),
      `/ana/salao/conexoes?canal=${channel}`,
    );
  }
  // Canal desconhecido ou em tela sem canal não vira aba.
  assert.equal(read('/ana/salao/conversas?canal=sms').tab, 'conversas');
  assert.equal(read('/ana/salao/agenda?canal=instagram').tab, 'agenda');
  assert.equal(accountPath('ana', 'acessos', { negocio: 'ws-1' }), '/ana/acessos?negocio=ws-1');
});

test('Todo endereço antigo com # abre a tela de hoje, e o # vale mais que o caminho', () => {
  const tabs: Record<string, string | null> = {
    '/ana/salao#conversas': 'conversas',
    '/ana/salao#conversas/instagram': 'conversas/instagram',
    '/ana/salao#whatsapp-conversas': 'conversas/whatsapp',
    '/ana/salao#atendimento': 'atendimento',
    '/ana/salao#regras': 'atendimento',
    '/ana/salao#regras/instagram': 'atendimento/instagram',
    '/ana/salao#config': 'atendimento',
    '/ana/salao#conexoes/whatsapp': 'conexoes/whatsapp',
    '/ana/salao#settings': 'conexoes/whatsapp',
    '/ana/salao#pessoas': 'pessoas',
    '/ana/salao#agenda/profissionais': 'pessoas',
    '/ana/salao#crm': 'crm',
    '/ana/salao#workspace-settings': 'workspace-settings',
    '/ana/negocios#plan': 'plan',
    '/ana/negocios#acessos': 'acessos',
    '/ana/negocios#inventada': 'overview',
    '/ana/salao/agenda#conversas/sms': 'agenda',
    '/ana/salao#constructor': null,
    '/ana/salao#toString': null,
  };
  for (const [address, tab] of Object.entries(tabs)) assert.equal(read(address).tab, tab, address);
});

test('As páginas da Conta não podem ser nome de negócio', () => {
  for (const page of [...Object.values(ACCOUNT_PAGES), 'novo-negocio', 'dashboard', 'Negocios'])
    assert.equal(isReservedWorkspaceSlug(page), true, page);
  assert.equal(isReservedWorkspaceSlug('ws_ks6zwy0f'), false);
});

test('Quem cuida do negócio entra pelo Início; quem atende, pelas Conversas', () => {
  assert.equal(defaultWorkspaceTab(true), 'inicio');
  assert.equal(defaultWorkspaceTab(false), 'conversas');
});
