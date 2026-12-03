import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import type { ListedRule } from '../../src/rules/contract';
import { RuleDirectory, updatedLabel } from '../../src/client/rules/rule-directory';
import { preactDom } from '../helpers/preact-dom';

const rules: ListedRule[] = [
  {
    id: 'venda',
    name: 'Kits home care',
    objective_type: 'sell_link',
    updated_at: '2026-12-01 10:30:00',
    channels: [],
  },
  {
    id: 'agenda',
    name: 'Agendar limpeza',
    objective_type: 'schedule_service',
    updated_at: '2026-12-02T09:00:00',
    channels: [
      { channel: 'whatsapp', enabled: true, allow_catalog_actions: false },
      { channel: 'instagram', enabled: false, allow_catalog_actions: true },
    ],
  },
];

function setup(status = '') {
  const calls: string[] = [];
  const dom = preactDom();
  render(
    h(RuleDirectory, {
      state: { rules, status },
      actions: {
        onCreate: () => calls.push('create'),
        onOpen: (id: string) => calls.push(`open:${id}`),
        onDuplicate: (id: string) => calls.push(`duplicate:${id}`),
      },
    }),
    dom.container,
  );
  return { ...dom, calls };
}

test('Lista de regras ordena pelo nome e mostra objetivo, canais e última edição', () => {
  const { container, cleanup } = setup();
  try {
    const cards = [...container.querySelectorAll<HTMLElement>('[data-rule-card]')];
    assert.deepEqual(
      cards.map((card) => card.querySelector('[data-rule-id]')!.textContent),
      ['Agendar limpeza', 'Kits home care'],
    );
    assert.ok(cards[0].textContent!.startsWith('Agendar serviço'));
    assert.deepEqual(
      [...cards[0].querySelectorAll('[data-rule-channel]')].map((line) => line.textContent),
      ['WhatsAppIA ligada', 'InstagramIA desligadaVende fora da regra'],
    );
    assert.ok(cards[1].textContent!.includes('Sem canal vinculado'));
    assert.equal(container.querySelector<HTMLElement>('#ruleStatus')!.hidden, true);
  } finally {
    cleanup();
  }
});

test('Lista de regras chama criar, abrir e duplicar sem confundir os botões', () => {
  const { container, cleanup, calls } = setup();
  try {
    container.querySelector<HTMLButtonElement>('#createRule')!.click();
    container.querySelector<HTMLButtonElement>('[data-rule-id="agenda"]')!.click();
    container.querySelector<HTMLButtonElement>('[data-duplicate-rule-id="venda"]')!.click();
    assert.deepEqual(calls, ['create', 'open:agenda', 'duplicate:venda']);
  } finally {
    cleanup();
  }
});

test('Lista de regras vazia esconde os cartões e mostra o aviso', () => {
  const dom = preactDom();
  try {
    render(
      h(RuleDirectory, {
        state: {
          rules: [],
          status:
            'Nenhuma regra ainda. Crie a primeira para dizer à IA o que fazer nas conversas (agendar, vender, qualificar ou dar suporte). Dá para testar no simulador antes de usar com clientes.',
        },
        actions: { onCreate() {}, onOpen() {}, onDuplicate() {} },
      }),
      dom.container,
    );
    assert.equal(dom.container.querySelector<HTMLElement>('#ruleList')!.hidden, true);
    assert.equal(
      dom.container.querySelector('#ruleStatus')!.textContent,
      'Nenhuma regra ainda. Crie a primeira para dizer à IA o que fazer nas conversas (agendar, vender, qualificar ou dar suporte). Dá para testar no simulador antes de usar com clientes.',
    );
  } finally {
    dom.cleanup();
  }
});

test('Data de edição aceita os dois formatos do banco e cai em traço quando falta', () => {
  assert.match(updatedLabel('2026-12-01 10:30:00'), /^01\/12\/2026/);
  assert.match(updatedLabel('2026-12-02T09:00:00'), /^02\/12\/2026/);
  assert.equal(updatedLabel(undefined), '—');
  assert.equal(updatedLabel('ontem'), '—');
});
