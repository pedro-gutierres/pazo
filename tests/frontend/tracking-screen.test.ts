import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { preactDom } from '../helpers/preact-dom';
import { createTrackingModel } from '../../src/client/tracking/tracking-model';
import { TrackingScreen } from '../../src/client/tracking/tracking-screen';

test('Tráfego permite adicionar, editar e remover regras de rastreamento por mensagem', () => {
  const dom = preactDom();
  try {
    const model = createTrackingModel(() => render(h(TrackingScreen, { model }), dom.container));
    model.render();
    const button = (id: string) => dom.document.getElementById(id)!;
    assert.equal(dom.document.getElementById('trackingHookForm'), null);
    button('trackingAddRule').click();
    const phrase = dom.document.querySelector<HTMLInputElement>('[name="matchText"]')!;
    phrase.value = 'Quero saber mais';
    phrase.dispatchEvent(new dom.window.Event('input'));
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

test('Histórico de avisos diz quando mostra só os mais recentes', () => {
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
        details: '—',
      },
    ];
    model.state.logsTotal = 31;
    model.render();
    const note = () => dom.document.querySelector('[data-partial-list]');
    assert.equal(note()?.textContent, 'Mostrando 1 de 31. Os mais antigos não aparecem aqui.');
    model.state.logsTotal = 1;
    model.render();
    assert.equal(note(), null);
  } finally {
    dom.cleanup();
  }
});

test('Canal sem a permissão de avisos pede para reconectar e leva à conexão dele', () => {
  const dom = preactDom();
  try {
    const opened: string[] = [];
    const model = createTrackingModel(
      () => render(h(TrackingScreen, { model }), dom.container),
      (channel) => opened.push(channel),
    );
    model.state.channels = {
      whatsapp: { enabled: true, status: 'ready' },
      instagram: { enabled: true, status: 'needs_reconnect' },
    };
    model.render();
    const row = (channel: string) =>
      dom.document.querySelector<HTMLElement>(`#trackingChannels [data-channel="${channel}"]`)!;
    assert.match(row('whatsapp').textContent!, /Mandando os eventos para a Meta/);
    assert.equal(row('whatsapp').querySelector('button'), null);
    assert.match(row('instagram').textContent!, /Reconecte o Instagram/);
    row('instagram').querySelector('button')!.click();
    assert.deepEqual(opened, ['instagram']);
    model.state.channels.instagram = { enabled: true, status: 'not_connected' };
    model.render();
    assert.equal(row('instagram').querySelector('[role="switch"]'), null);
    assert.equal(row('instagram').querySelector('button')?.textContent, 'Conectar');
    assert.ok(row('whatsapp').querySelector('[role="switch"]'));
  } finally {
    dom.cleanup();
  }
});
