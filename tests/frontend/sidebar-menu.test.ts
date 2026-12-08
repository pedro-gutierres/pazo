import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceSidebarZones,
  allRegisteredSidebarTabs,
} from '../../src/client/core/sidebar-items';
import {
  MAX_WORKSPACE_MENU_ITEMS,
  VERTICAL_CLIENT_REGISTRY,
  VERTICAL_IDS,
} from '../../src/shared/vertical-contract';

function flatItems(zones: ReturnType<typeof buildWorkspaceSidebarZones>) {
  return zones.flatMap((zone) => zone.items);
}

test('Menu lateral de Agenda sozinho e com equipe segue exatamente as 4 zonas do contrato', () => {
  const soloZones = buildWorkspaceSidebarZones({
    vertical: 'agenda',
    nicheTemplate: 'barbershop',
    addons: [...VERTICAL_CLIENT_REGISTRY.agenda.defaultAddons],
    isTeam: false,
    canManage: true,
  });
  assert.deepEqual(
    soloZones.map((zone) => [zone.id, zone.items.map((item) => item.label)]),
    [
      ['operation', ['Agenda', 'Conversas']],
      ['business', ['Serviços', 'Atendimento']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.equal(flatItems(soloZones).length, 6);

  const teamZones = buildWorkspaceSidebarZones({
    vertical: 'agenda',
    nicheTemplate: 'health_clinic',
    addons: [...VERTICAL_CLIENT_REGISTRY.agenda.defaultAddons],
    isTeam: true,
    canManage: true,
  });
  assert.deepEqual(
    teamZones.map((zone) => [zone.id, zone.items.map((item) => item.label)]),
    [
      ['operation', ['Agenda', 'Conversas']],
      ['business', ['Consultas e procedimentos', 'Equipe', 'Atendimento']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.equal(flatItems(teamZones).length, 7);
});

test('Menu lateral de Consultivo e Loja inclui ferramentas padrão e nunca passa de 8 itens', () => {
  const consultiveSolo = buildWorkspaceSidebarZones({
    vertical: 'consultive',
    nicheTemplate: 'real_estate',
    addons: [...VERTICAL_CLIENT_REGISTRY.consultive.defaultAddons],
    isTeam: false,
    canManage: true,
  });
  assert.deepEqual(
    consultiveSolo.map((zone) => [zone.id, zone.items.map((item) => item.label)]),
    [
      ['operation', ['Funil', 'Conversas']],
      ['business', ['Imóveis', 'Atendimento']],
      ['tools', ['Follow-up']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.equal(flatItems(consultiveSolo).length, 7);

  const storeTeam = buildWorkspaceSidebarZones({
    vertical: 'store',
    nicheTemplate: 'clothing_store',
    addons: [...VERTICAL_CLIENT_REGISTRY.store.defaultAddons],
    isTeam: true,
    canManage: true,
  });
  assert.deepEqual(
    storeTeam.map((zone) => [zone.id, zone.items.map((item) => item.label)]),
    [
      ['operation', ['Conversas']],
      ['business', ['Produtos', 'Equipe', 'Atendimento']],
      ['tools', ['Funil', 'Follow-up']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.equal(flatItems(storeTeam).length, 8);
});

test('Menu lateral de Pedidos (pizzaria, confeitaria, loja de bairro) e modelos que somam a Agenda', () => {
  const pizzaZones = buildWorkspaceSidebarZones({
    vertical: 'orders',
    nicheTemplate: 'pizzeria',
    addons: [...VERTICAL_CLIENT_REGISTRY.orders.defaultAddons],
    isTeam: false,
    canManage: true,
  });
  assert.deepEqual(
    pizzaZones.map((zone) => [zone.id, zone.items.map((item) => item.label)]),
    [
      ['operation', ['Pedidos', 'Conversas']],
      ['business', ['Cardápio', 'Atendimento']],
      ['footer', ['Conexões', 'Configurações']],
    ],
  );
  assert.equal(flatItems(pizzaZones).length, 6);

  const neighborhoodStore = buildWorkspaceSidebarZones({
    vertical: 'orders',
    nicheTemplate: 'neighborhood_store',
    addons: [],
    isTeam: false,
    canManage: true,
  });
  assert.equal(
    flatItems(neighborhoodStore).find((i) => i.tab === 'catalogo/produtos')?.label,
    'Produtos',
  );

  // O Consultivo já vem com a Agenda para marcar visitas e reuniões.
  const consultive = buildWorkspaceSidebarZones({
    presetId: 'consultive_leads',
    vertical: 'consultive',
    nicheTemplate: 'real_estate',
    addons: ['crm'],
    isTeam: false,
    canManage: true,
  });
  assert.deepEqual(
    consultive.find((z) => z.id === 'operation')?.items.map((item) => item.label),
    ['Funil', 'Conversas', 'Agenda'],
  );
  assert.ok(allRegisteredSidebarTabs.includes('pedidos'));
});

test('Nenhum tipo de negócio ultrapassa o teto de 8 itens mesmo com todas as ferramentas ligadas', () => {
  for (const vertical of VERTICAL_IDS) {
    for (const isTeam of [false, true]) {
      const zones = buildWorkspaceSidebarZones({
        vertical,
        addons: ['crm', 'followup', 'tracking'],
        isTeam,
        canManage: true,
      });
      const items = flatItems(zones);
      assert.ok(
        items.length <= MAX_WORKSPACE_MENU_ITEMS,
        `${vertical} (team=${isTeam}) passou de ${MAX_WORKSPACE_MENU_ITEMS}: ${items.length}`,
      );
      if (!isTeam) {
        assert.equal(
          items.some((item) => item.tab === 'pessoas'),
          false,
          `Solo não deve mostrar Equipe (${vertical})`,
        );
      }
      assert.deepEqual(
        zones[zones.length - 1].items.map((item) => item.tab),
        ['conexoes', 'workspace-settings'],
      );
    }
  }
  assert.ok(allRegisteredSidebarTabs.includes('conexoes'));
  assert.ok(allRegisteredSidebarTabs.includes('workspace-settings'));
});
