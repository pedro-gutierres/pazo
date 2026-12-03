import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type BehaviorPanelState,
  RuleBehaviorPanel,
} from '../../src/client/rules/rule-behavior-panel';
import { RuleKnowledgePanel } from '../../src/client/rules/rule-knowledge-panel';
import { preactDom } from '../helpers/preact-dom';

function behavior(state: Partial<BehaviorPanelState>) {
  const dom = preactDom();
  const fallbacks: string[] = [];
  render(
    h(RuleBehaviorPanel, {
      state: { onlyFreeServices: false, fallback: 'aguardar_especialista', ...state },
      actions: { onFallback: (value) => fallbacks.push(value) },
    }),
    dom.container,
  );
  const find = <T extends Element>(selector: string) =>
    dom.container.querySelector(selector) as unknown as T;
  return { ...dom, fallbacks, find };
}

test('Comportamento troca as opções de preço conforme o objetivo', () => {
  const product = behavior({ objective: 'sell_link' });
  try {
    const enabled = product.container.querySelectorAll('[name="price_strategy"]:not(:disabled)');
    assert.equal(enabled.length, 1);
    assert.deepEqual(
      [...(enabled[0] as unknown as HTMLSelectElement).options].map((option) => option.value),
      ['direto', 'valor_produto'],
    );
    assert.equal(
      product.find('[data-pricing-handoff-card] legend').textContent,
      'Preços e encaminhamento',
    );
    assert.equal(product.find('select[name="tone"]').hasAttribute('data-native'), true);
  } finally {
    product.cleanup();
  }
  const support = behavior({ objective: 'support_triage' });
  try {
    assert.equal(support.find<HTMLElement>('[data-pricing-behavior-field]').hidden, true);
    assert.equal(support.find('[data-pricing-handoff-card] legend').textContent, 'Encaminhamento');
    assert.equal(support.container.querySelector('[name="price_strategy"]:not(:disabled)'), null);
  } finally {
    support.cleanup();
  }
  const qualify = behavior({ objective: 'qualify_handoff' });
  try {
    assert.equal(qualify.find<HTMLElement>('[data-pricing-handoff-card]').hidden, true);
    assert.equal(qualify.find<HTMLSelectElement>('[name="unfilled_fallback"]').disabled, true);
  } finally {
    qualify.cleanup();
  }
});

test('Comportamento mostra o telefone só quando o cliente deve procurar o suporte', () => {
  const waiting = behavior({ objective: 'schedule_service', onlyFreeServices: true });
  try {
    assert.equal(waiting.find<HTMLElement>('[data-pricing-behavior-field]').hidden, true);
    assert.equal(waiting.find<HTMLElement>('[data-handoff-phone-field]').hidden, true);
    assert.equal(waiting.find<HTMLInputElement>('[name="handoff_phone"]').disabled, true);
    const fallback = waiting.find<HTMLSelectElement>('[name="unfilled_fallback"]');
    fallback.value = 'contato_suporte';
    fallback.dispatchEvent(
      new waiting.window.Event('change', { bubbles: true }) as unknown as Event,
    );
    assert.deepEqual(waiting.fallbacks, ['contato_suporte']);
  } finally {
    waiting.cleanup();
  }
  const support = behavior({ objective: 'schedule_service', fallback: 'contato_suporte' });
  try {
    assert.equal(support.find<HTMLElement>('[data-handoff-phone-field]').hidden, false);
    assert.equal(support.find<HTMLInputElement>('[name="handoff_phone"]').disabled, false);
  } finally {
    support.cleanup();
  }
});

test('Conhecimento lista ofertas em ordem, comportamento e canais', () => {
  const dom = preactDom();
  try {
    render(
      h(RuleKnowledgePanel, {
        state: {
          offers: {
            kind: 'ranked',
            items: [
              { name: 'Avaliação', note: 'Gratuito' },
              { name: 'Kit', guidance: 'Depois da avaliação.' },
            ],
          },
          behavior: [{ label: 'Tom de voz', value: 'Técnico e objetivo' }],
          channels: [
            { channel: 'whatsapp', name: 'WhatsApp', allowed: true },
            { channel: 'instagram', name: 'Instagram', allowed: false },
          ],
        },
      }),
      dom.container,
    );
    const text = dom.container.textContent!;
    assert.match(text, /1ºAvaliaçãoGratuito/);
    assert.match(text, /2ºKitQuando oferecer: Depois da avaliação\./);
    assert.match(text, /Tom de voz: Técnico e objetivo/);
    assert.match(text, /WhatsApp: pode vender e agendar/);
    assert.match(text, /Instagram: só responde dúvidas/);
    render(
      h(RuleKnowledgePanel, {
        state: { offers: { kind: 'note', text: 'Sem ofertas fixas.' }, behavior: [], channels: [] },
      }),
      dom.container,
    );
    assert.match(dom.container.textContent!, /Sem ofertas fixas\.Como a IA se comporta/);
    assert.match(dom.container.textContent!, /Esta regra ainda não está ligada a nenhum canal\./);
  } finally {
    dom.cleanup();
  }
});
