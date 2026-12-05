import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { preactDom } from '../helpers/preact-dom';
import { createTrackingModel } from '../../src/client/tracking/tracking-model';
import { TrackingScreen } from '../../src/client/tracking/tracking-screen';

test('Rastreamento preserva a edição das regras ao criar e cancelar um webhook', () => {
  const dom = preactDom();
  try {
    const model = createTrackingModel(() => render(h(TrackingScreen, { model }), dom.container));
    model.render();
    const button = (id: string) => dom.document.getElementById(id)!;
    button('trackingAddRule').click();
    const phrase = dom.document.querySelector<HTMLInputElement>('[name="matchText"]')!;
    phrase.value = 'Quero saber mais';
    phrase.dispatchEvent(new dom.window.Event('input'));
    button('trackingNewHook').click();
    const form = dom.document.getElementById('trackingHookForm')!;
    assert.equal(form.hidden, false);
    assert.equal(dom.document.activeElement?.getAttribute('name'), 'name');
    const subscribed = form.querySelector<HTMLInputElement>('[value="lead.created"]')!;
    subscribed.click();
    assert.deepEqual(model.state.editor?.events, ['lead.created']);
    button('trackingCancelHook').click();
    assert.equal(form.hidden, true);
    assert.equal(phrase.value, 'Quero saber mais');
    assert.equal(model.state.rules[0].matchText, phrase.value);
    const remove = dom.document.querySelector<HTMLElement>('[data-rule-id] button')!;
    remove.click();
    assert.equal(dom.document.querySelector('[data-rule-id]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Rastreamento limita a trinta regras e libera uma vaga ao remover uma delas', () => {
  const dom = preactDom();
  try {
    const model = createTrackingModel(() => render(h(TrackingScreen, { model }), dom.container));
    model.state.rules = Array.from({ length: 30 }, (_, index) => ({
      id: String(index),
      sourceLabel: '',
      campaignLabel: '',
      matchText: '',
    }));
    model.render();
    const add = dom.document.getElementById('trackingAddRule') as unknown as HTMLButtonElement;
    assert.equal(add.disabled, true);
    dom.document.querySelector<HTMLButtonElement>('[data-rule-id="0"] button')!.click();
    assert.equal(add.disabled, false);
    add.click();
    assert.equal(add.disabled, true);
    assert.equal(dom.document.querySelectorAll('[data-rule-id]').length, 30);
  } finally {
    dom.cleanup();
  }
});

test('Histórico de disparos avisa quando mostra só as entregas mais recentes', () => {
  const dom = preactDom();
  try {
    const model = createTrackingModel(() => render(h(TrackingScreen, { model }), dom.container));
    model.state.logs = [
      {
        key: '0',
        when: '01/12/2026, 08:00',
        target: 'Webhook',
        channel: 'WhatsApp',
        event: 'lead.created',
        status: 'sent',
        http: '200',
        details: '—',
      },
    ];
    model.state.logsTotal = 31;
    model.render();
    const note = () => dom.document.querySelector('[data-partial-list]');
    assert.equal(note()?.textContent, 'Mostrando 1 de 31. As mais antigas não aparecem aqui.');
    model.state.logsTotal = 1;
    model.render();
    assert.equal(note(), null);
  } finally {
    dom.cleanup();
  }
});
