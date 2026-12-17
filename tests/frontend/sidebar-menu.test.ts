import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceSidebarZones,
  allRegisteredSidebarTabs,
  type WorkspaceMenuInput,
} from '../../src/client/core/sidebar-items';
import { offerPageVocabulary, PRESET_IDS } from '../../src/shared/business-presets';
import { simulationClientExample } from '../../src/client/simulation/simulation-personas';
import { MAX_WORKSPACE_MENU_ITEMS } from '../../src/shared/vertical-contract';

function menu(input: Partial<WorkspaceMenuInput> & Pick<WorkspaceMenuInput, 'presetId'>) {
  return buildWorkspaceSidebarZones({ canManage: true, ...input }).map((zone) => [
    zone.id,
    zone.items.map((item) => item.label),
  ]);
}

test('Menu de cada modelo segue a tabela do contrato, com o vocabulário do nicho', () => {
  assert.deepEqual(menu({ presetId: 'agenda_services', nicheTemplate: 'barbershop' }), [
    ['operation', ['Início', 'Conversas', 'Agenda']],
    ['business', ['Serviços', 'Equipe', 'Atendimento']],
    ['footer', ['Conexões', 'Configurações']],
  ]);
  assert.deepEqual(menu({ presetId: 'agenda_services', nicheTemplate: 'health_clinic' })[1], [
    'business',
    ['Consultas e procedimentos', 'Equipe', 'Atendimento'],
  ]);
  // Com serviços e produtos, cada página tem o próprio nome.
  assert.deepEqual(
    menu({
      presetId: 'agenda_services_products',
      nicheTemplate: 'barbershop',
      addons: ['followup', 'crm', 'tracking'],
    }),
    [
      ['operation', ['Início', 'Conversas', 'Agenda']],
      ['business', ['Serviços', 'Produtos', 'Equipe', 'Atendimento']],
      ['tools', ['Funil', 'Follow-up', 'Tráfego']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.deepEqual(
    menu({ presetId: 'orders_menu', nicheTemplate: 'pizzeria', addons: ['crm', 'followup'] }),
    [
      ['operation', ['Início', 'Conversas', 'Pedidos']],
      ['business', ['Cardápio', 'Equipe', 'Atendimento']],
      ['tools', ['Funil', 'Follow-up']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.deepEqual(menu({ presetId: 'orders_retail', nicheTemplate: 'neighborhood_store' })[1], [
    'business',
    ['Produtos', 'Equipe', 'Atendimento'],
  ]);
  // O Consultivo começa pelo Funil e soma a Agenda para visitas e reuniões.
  assert.deepEqual(
    menu({ presetId: 'consultive_leads', nicheTemplate: 'real_estate', addons: ['followup'] }),
    [
      ['operation', ['Início', 'Conversas', 'Funil', 'Agenda']],
      ['business', ['Imóveis', 'Equipe', 'Atendimento']],
      ['tools', ['Follow-up']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
});

test('Venda por link tem a mesma estrutura, com a Equipe sempre no lugar', () => {
  assert.deepEqual(
    menu({ presetId: 'link_sales', nicheTemplate: 'infoproduct', addons: ['crm'] }),
    [
      ['operation', ['Início', 'Conversas']],
      ['business', ['Produtos', 'Equipe', 'Atendimento']],
      ['tools', ['Funil']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
});

test('Sem o modelo do negócio o menu fica vazio, e quem não gerencia vê só o dia a dia', () => {
  assert.deepEqual(buildWorkspaceSidebarZones({ presetId: null, canManage: true }), []);
  assert.deepEqual(
    menu({
      presetId: 'agenda_services',
      canManage: false,
      addons: ['crm', 'followup', 'tracking'],
    }),
    [
      ['operation', ['Conversas', 'Agenda']],
      ['tools', ['Funil']],
    ],
  );
});

test('Nenhum modelo passa de 8 itens em Dia a dia e Do negócio, e o rodapé é sempre o mesmo', () => {
  for (const presetId of PRESET_IDS) {
    const zones = buildWorkspaceSidebarZones({
      presetId,
      addons: ['crm', 'followup', 'tracking'],
      canManage: true,
    });
    const core = zones
      .filter((zone) => zone.id === 'operation' || zone.id === 'business')
      .flatMap((zone) => zone.items);
    assert.ok(core.length <= MAX_WORKSPACE_MENU_ITEMS, `${presetId} passou do teto`);
    const tabs = zones.flatMap((zone) => zone.items.map((item) => item.tab));
    assert.equal(new Set(tabs).size, tabs.length, `${presetId} repetiu uma tela`);
    assert.deepEqual(
      zones.at(-1)?.items.map((item) => item.tab),
      ['conexoes', 'workspace-settings'],
    );
  }
  for (const tab of ['pedidos', 'agenda', 'crm', 'pessoas', 'conexoes', 'workspace-settings'])
    assert.ok(allRegisteredSidebarTabs.includes(tab), tab);
});

test('menu do dentista diz Consultas, e o teste como cliente fala como paciente', () => {
  assert.deepEqual(menu({ presetId: 'agenda_services', nicheTemplate: 'dentist' })[1], [
    'business',
    ['Consultas', 'Equipe', 'Atendimento'],
  ]);
  assert.equal(offerPageVocabulary('agenda_services', 'services', 'dentist').singular, 'consulta');
  assert.match(simulationClientExample('agenda', 'dentist').message, /convênio/);
  assert.match(simulationClientExample('agenda', 'salon').message, /escova/);
});

test('fallback de varejo sem nicho diz Produtos e Consultivo sem nicho diz Serviços', () => {
  assert.deepEqual(menu({ presetId: 'orders_retail', nicheTemplate: null })[1], [
    'business',
    ['Produtos', 'Equipe', 'Atendimento'],
  ]);
  assert.deepEqual(menu({ presetId: 'consultive_leads', nicheTemplate: null })[1], [
    'business',
    ['Serviços', 'Equipe', 'Atendimento'],
  ]);
  // Nomes específicos de negócios existentes são preservados.
  assert.deepEqual(menu({ presetId: 'consultive_leads', nicheTemplate: 'real_estate' })[1], [
    'business',
    ['Imóveis', 'Equipe', 'Atendimento'],
  ]);
});

test('barbearia antiga continua com o vocabulário de barbearia', () => {
  assert.deepEqual(menu({ presetId: 'agenda_services', nicheTemplate: 'barbershop' })[1], [
    'business',
    ['Serviços', 'Equipe', 'Atendimento'],
  ]);
  assert.match(simulationClientExample('agenda', 'barbershop').message, /barba/);
});

test('Quem só acompanha tem o Início e o dia a dia, sem as telas de quem cuida', () => {
  const tabs = buildWorkspaceSidebarZones({
    presetId: 'agenda_services',
    canManage: false,
    viewOnly: true,
  }).flatMap((zone) => zone.items.map((item) => item.tab));
  assert.equal(tabs[0], 'inicio');
  assert.ok(tabs.includes('conversas') && tabs.includes('agenda'));
  for (const tab of ['atendimento', 'conexoes', 'workspace-settings', 'servicos'])
    assert.equal(tabs.includes(tab), false, tab);
});
