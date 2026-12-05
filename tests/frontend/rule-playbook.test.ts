import test from 'node:test';
import assert from 'node:assert/strict';
import { preactDom } from '../helpers/preact-dom';
import { html, renderHtml } from '../../src/client/ui/html';
import {
  loadPlaybook,
  playbookSlot,
  readPlaybook,
  setPlaybookTargets,
} from '../../src/client/rules/playbook';

function setup() {
  const dom = preactDom();
  const root = dom.container as unknown as HTMLElement;
  renderHtml(
    root,
    html`${playbookSlot({
      key: 'qualification_questions',
      title: 'Perguntas de qualificação',
      action: 'Adicionar pergunta',
      required: true,
    })}${playbookSlot({ key: 'faq_items', title: 'Perguntas frequentes', action: 'Adicionar pergunta', required: false })}`,
  );
  const group = (key: string) =>
    root.querySelector(`[data-playbook-group="${key}"]`) as HTMLElement;
  const fields = (key: string, field: string) =>
    [...group(key).querySelectorAll(`[data-playbook-field="${field}"]`)] as HTMLTextAreaElement[];
  return { ...dom, root, group, fields };
}

test('Lista obrigatória começa com um item e nunca fica vazia', () => {
  const dom = setup();
  try {
    loadPlaybook(dom.root, {});
    assert.equal(dom.fields('qualification_questions', 'question').length, 1);
    assert.equal(dom.fields('qualification_questions', 'question')[0].required, true);
    assert.equal(dom.fields('faq_items', 'question').length, 0);
    // A explicação e o limite ficam só na ajuda ao lado do título, sem subtítulo no card.
    assert.equal(dom.group('faq_items').querySelector('h3 + p'), null);
    assert.match(
      dom.group('faq_items').querySelector('h3 [data-pazo-help]')!.getAttribute('data-pazo-help')!,
      /^Perguntas que seus clientes sempre fazem[\s\S]*Até 30 itens\.$/,
    );
    dom
      .group('qualification_questions')
      .querySelector<HTMLButtonElement>('[data-playbook-remove]')!
      .click();
    assert.equal(dom.fields('qualification_questions', 'question').length, 1);
    assert.equal(
      dom.document.activeElement,
      dom.group('qualification_questions').querySelector('[data-playbook-add]'),
    );
  } finally {
    dom.cleanup();
  }
});

test('Itens guardam o texto digitado ao adicionar e remover outros', () => {
  const dom = setup();
  try {
    loadPlaybook(dom.root, { faq_items: [{ question: 'Tem estacionamento?', answer: 'Sim.' }] });
    const add = dom.group('faq_items').querySelector<HTMLButtonElement>('[data-playbook-add]')!;
    add.click();
    const [, question] = dom.fields('faq_items', 'question');
    assert.equal(dom.document.activeElement, question);
    assert.equal(dom.fields('faq_items', 'answer')[1].required, false);
    question.value = 'Aceita cartão?';
    question.dispatchEvent(new dom.window.Event('input', { bubbles: true }) as unknown as Event);
    assert.equal(dom.fields('faq_items', 'answer')[1].required, true);
    add.click();
    dom.group('faq_items').querySelectorAll<HTMLButtonElement>('[data-playbook-remove]')[2].click();
    assert.deepEqual(readPlaybook(dom.root).faq_items, [
      { question: 'Tem estacionamento?', answer: 'Sim.' },
      { question: 'Aceita cartão?', answer: '' },
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Dúvidas ganham o assunto quando a regra tem dois itens ou mais', () => {
  const dom = setup();
  try {
    loadPlaybook(dom.root, {
      qualification_questions: ['Qual é a meta?'],
      faq_items: [{ question: 'Como recebo?', answer: 'Por e-mail.', target_id: 'guia' }],
    });
    assert.equal(dom.root.querySelector('[data-playbook-field="target_id"]'), null);
    setPlaybookTargets([
      { id: 'kit', name: 'Kit' },
      { id: 'guia', name: 'Guia' },
    ]);
    const target = dom
      .group('faq_items')
      .querySelector<HTMLSelectElement>('[data-playbook-field="target_id"]')!;
    assert.deepEqual(
      [...target.options].map((option) => option.value),
      ['', 'kit', 'guia'],
    );
    assert.equal(target.value, 'guia');
    assert.equal(
      dom.group('qualification_questions').querySelector('[data-playbook-field="target_id"]'),
      null,
    );
    assert.deepEqual(readPlaybook(dom.root), {
      qualification_questions: ['Qual é a meta?'],
      faq_items: [{ target_id: 'guia', question: 'Como recebo?', answer: 'Por e-mail.' }],
    });
    setPlaybookTargets([
      { id: 'kit', name: 'Kit' },
      { id: 'pomada', name: 'Pomada' },
    ]);
    assert.equal(
      dom.group('faq_items').querySelector<HTMLSelectElement>('[data-playbook-field="target_id"]')!
        .value,
      '',
    );
  } finally {
    dom.cleanup();
  }
});
