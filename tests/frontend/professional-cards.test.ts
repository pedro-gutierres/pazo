import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import {
  type ProfessionalCard,
  ProfessionalCards,
} from '../../src/client/agenda/professional-cards';
import { preactDom } from '../helpers/preact-dom';

const card = (google: ProfessionalCard['google']): ProfessionalCard => ({
  id: 7,
  name: 'Bia',
  color: '#10b981',
  credential: '',
  active: true,
  days: 'Seg, Ter',
  hours: '08:00 às 18:00',
  services: 'Todos os serviços',
  showSchedule: true,
  google,
});

test('Equipe: cada pessoa com agenda conecta, vê e desconecta o Google dela', () => {
  const dom = preactDom();
  try {
    const calls: string[] = [];
    const actions = {
      onGoogleConnect: (id: number) => calls.push(`connect:${id}`),
      onGoogleDisconnect: (id: number) => calls.push(`disconnect:${id}`),
    };
    const draw = (google: ProfessionalCard['google']) =>
      render(h(ProfessionalCards, { items: [card(google)], actions }), dom.container);
    const button = (label: RegExp) =>
      Array.from(dom.container.querySelectorAll('button')).find((b) => label.test(b.textContent!));

    draw(undefined);
    assert.equal(button(/Google/), undefined, 'sem Google configurado, nada aparece');

    draw({ status: 'disconnected', account: null });
    button(/Conectar Google Agenda/)!.click();
    assert.deepEqual(calls, ['connect:7']);

    draw({ status: 'connected', account: 'bia@gmail.com' });
    assert.match(dom.container.textContent!, /Google: bia@gmail\.com/);
    button(/Desconectar Google/)!.click();
    assert.equal(calls.at(-1), 'disconnect:7');

    draw({ status: 'needs_reconnect', account: 'bia@gmail.com' });
    button(/Entrar de novo no Google/)!.click();
    assert.equal(calls.at(-1), 'connect:7');
  } finally {
    dom.cleanup();
  }
});
