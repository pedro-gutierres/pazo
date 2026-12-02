import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type AgendaItem,
  AppointmentRows,
  CalendarGrid,
  DailySchedule,
} from '../../src/client/agenda/agenda-views';
import { preactDom } from '../helpers/preact-dom';

const item = (patch: Partial<AgendaItem> = {}): AgendaItem => ({
  id: 7,
  patient: 'Joana',
  contact: '5511999990000',
  service: 'Limpeza de pele',
  time: '10:00',
  when: '02/01/2030 às 10:00',
  status: 'agendado',
  notes: 'Primeira vez',
  createdBy: 'IA',
  professional: { name: 'Ana', color: '#10b981' },
  channel: 'whatsapp',
  ...patch,
});

test('Calendário marca hoje, o dia escolhido e a quantidade de atendimentos', () => {
  const dom = preactDom();
  try {
    render(
      h(CalendarGrid, {
        leading: 2,
        days: [
          { key: '2030-01-01', day: 1, today: true, selected: false, count: 0, pending: false },
          { key: '2030-01-02', day: 2, today: false, selected: true, count: 2, pending: true },
        ],
      }),
      dom.container,
    );
    const days = dom.container.querySelectorAll<HTMLButtonElement>('[data-cal-date]');
    assert.equal(dom.container.querySelectorAll('[aria-hidden="true"].min-h-\\[64px\\]').length, 2);
    assert.match(days[0].textContent!, /1Hoje/);
    assert.equal(days[1].getAttribute('aria-pressed'), 'true');
    assert.equal(days[1].getAttribute('aria-label'), '2, 2 atendimentos');
    assert.match(days[1].textContent!, /2 atendimentos/);
  } finally {
    dom.cleanup();
  }
});

test('Lista do dia mostra o atendimento e só oferece Concluir quando ele está em aberto', () => {
  const dom = preactDom();
  try {
    render(
      h(DailySchedule, {
        items: [item(), item({ id: 8, status: 'concluido', channel: undefined })],
      }),
      dom.container,
    );
    const cards = dom.container.querySelectorAll('article');
    assert.match(
      cards[0].textContent!,
      /10:00Joana5511999990000Agendado.*Limpeza de peleAna.*“Primeira vez”/,
    );
    const actions = (card: Element) =>
      [...card.querySelectorAll<HTMLElement>('[data-agenda-action]')].map(
        (button) => button.dataset.agendaAction,
      );
    assert.deepEqual(actions(cards[0]), ['details', 'conversation', 'conclude', 'delete']);
    assert.deepEqual(actions(cards[1]), ['details', 'delete']);
    assert.equal(cards[0].querySelector('[data-agenda-action]')!.getAttribute('data-app-id'), '7');
    render(h(DailySchedule, { items: [] }), dom.container);
    assert.equal(dom.container.textContent, 'Nenhum agendamento neste dia.');
  } finally {
    dom.cleanup();
  }
});

test('Tabela de agendamentos mostra a situação e o vazio dos filtros', () => {
  const dom = preactDom();
  const table = () => {
    const element = (globalThis as any).document.createElement('tbody');
    dom.container.append(element);
    return element;
  };
  try {
    const body = table();
    render(
      h(AppointmentRows, {
        items: [item({ status: 'confirmado' }), item({ id: 9, status: 'cancelado' })],
      }),
      body,
    );
    const rows = body.querySelectorAll('tr');
    assert.match(
      rows[0].textContent!,
      /Joana.*Limpeza de peleAna02\/01\/2030 às 10:00ConfirmadoIAVer mais \/ Editar/,
    );
    assert.match(rows[1].textContent!, /Cancelado/);
    render(h(AppointmentRows, { items: [] }), body);
    assert.equal(body.textContent, 'Nenhum agendamento encontrado para os filtros selecionados.');
  } finally {
    dom.cleanup();
  }
});
