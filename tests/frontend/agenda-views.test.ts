import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type AgendaItem,
  AppointmentRows,
  CalendarGrid,
  DailySchedule,
  ProfessionalFilter,
} from '../../src/client/agenda/agenda-views';
import { BlockList, formatBlockPeriod } from '../../src/client/agenda/blocks-list';
import {
  type BlockDraft,
  type BlocksState,
  BlocksSection,
  blockPeriod,
  emptyBlockDraft,
  updateBlockDraft,
} from '../../src/client/agenda/blocks-section';
import {
  AgendaCalendarSection,
  AgendaTableSection,
  AppointmentDetailsModal,
  AppointmentModal,
} from '../../src/client/agenda/agenda-screen';
import { ProfessionalCards } from '../../src/client/agenda/professional-cards';
import {
  defaultProfessionalInitial,
  ProfessionalModal,
  ProfessionalsScreen,
} from '../../src/client/agenda/professionals-screen';
import {
  AttendancePanel,
  attendanceWhen,
  type PendingAttendance,
} from '../../src/client/agenda/attendance-panel';
import { preactDom } from '../helpers/preact-dom';

const item = (patch: Partial<AgendaItem> = {}): AgendaItem => ({
  id: 7,
  contactName: 'Joana',
  contact: '5511999990000',
  service: 'Limpeza de pele',
  time: '10:00',
  when: '02/01/2030 às 10:00',
  status: 'scheduled',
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

test('Lista do dia mostra o atendimento com detalhes, conversa e exclusão', () => {
  const dom = preactDom();
  try {
    render(
      h(DailySchedule, {
        items: [item(), item({ id: 8, status: 'completed', channel: undefined })],
        actions: { onDelete: () => {} },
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
    assert.deepEqual(actions(cards[0]), ['details', 'conversation', 'delete']);
    assert.deepEqual(actions(cards[1]), ['details', 'delete']);
    assert.equal(cards[0].querySelector('[data-agenda-action]')!.getAttribute('data-app-id'), '7');
    // Quem só acompanha não recebe a exclusão.
    render(h(DailySchedule, { items: [item()], actions: {} }), dom.container);
    assert.deepEqual(actions(dom.container), ['details', 'conversation']);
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
        items: [item({ status: 'confirmed' }), item({ id: 9, status: 'canceled' })],
      }),
      body,
    );
    const rows = body.querySelectorAll('tr');
    assert.match(
      rows[0].textContent!,
      /Joana.*Limpeza de peleAna02\/01\/2030 às 10:00ConfirmadoIAVer mais/,
    );
    assert.match(rows[1].textContent!, /Cancelado/);
    render(h(AppointmentRows, { items: [] }), body);
    assert.equal(body.textContent, 'Nenhum agendamento encontrado para os filtros selecionados.');
  } finally {
    dom.cleanup();
  }
});

test('Bloqueios mostram o período, escondem o nome no modo solo e pedem a remoção', () => {
  const dom = preactDom();
  try {
    const removed: number[] = [];
    const blocks = [
      {
        id: 3,
        professional_name: 'Ana',
        starts_at: '2030-01-02T12:00',
        ends_at: '2030-01-02T13:00',
      },
      {
        id: 4,
        professional_name: 'Gil',
        starts_at: '2030-01-02 22:00',
        ends_at: '2030-01-03 08:00',
      },
    ];
    const show = (solo: boolean, canRemove = true) =>
      render(
        h(BlockList, { blocks, solo, canRemove, onRemove: (block) => removed.push(block.id) }),
        dom.container,
      );
    show(false);
    assert.match(dom.container.textContent!, /Ana02\/01\/2030 às 12:00–13:00/);
    assert.match(dom.container.textContent!, /02\/01\/2030 às 22:00 até 03\/01\/2030 às 08:00/);
    const remove = dom.container.querySelector<HTMLButtonElement>(
      '[aria-label="Remover bloqueio de Gil"]',
    )!;
    remove.click();
    assert.deepEqual(removed, [4]);
    show(true, false);
    assert.doesNotMatch(dom.container.textContent!, /Ana/);
    assert.equal(
      dom.container.querySelector<HTMLButtonElement>('[aria-label="Remover bloqueio"]')!.disabled,
      true,
    );
    render(
      h(BlockList, { blocks: [], solo: false, canRemove: true, onRemove: () => {} }),
      dom.container,
    );
    assert.equal(dom.container.textContent, 'Nenhum horário bloqueado.');
    assert.equal(
      formatBlockPeriod('2030-01-02T09:00', '2030-01-02T10:30'),
      '02/01/2030 às 09:00–10:30',
    );
  } finally {
    dom.cleanup();
  }
});

test('Cartões de profissional mostram a situação e as ações de cada pessoa', () => {
  const dom = preactDom();
  try {
    const card = {
      id: 5,
      name: 'Marina',
      color: '#0ea5e9',
      credential: 'CRO-SP 1',
      active: true,
      days: 'Seg, Ter',
      hours: '08:00 às 18:00 · Almoço 12:00–13:00',
      services: '2 serviços',
    };
    render(
      h(ProfessionalCards, {
        items: [card, { ...card, id: 6, name: 'Gil', active: false, credential: '' }],
      }),
      dom.container,
    );
    const [first, second] = dom.container.querySelectorAll('article');
    assert.match(first.textContent!, /MarinaCRO-SP 1Ativo/);
    assert.match(first.textContent!, /Almoço 12:00–13:00/);
    assert.ok(dom.container.querySelector('#editProfessional-5[data-prof-action="edit"]'));
    const toggles = dom.container.querySelectorAll<HTMLButtonElement>(
      '[data-prof-action="toggle"]',
    );
    assert.equal(toggles[0].textContent, 'Pausar');
    assert.equal(toggles[0].dataset.profNext, 'false');
    assert.equal(toggles[1].textContent, 'Reativar');
    assert.match(second.textContent!, /Pausado/);
  } finally {
    dom.cleanup();
  }
});

test('Filtro do dia separa os profissionais e avisa quando não há nenhum', () => {
  const dom = preactDom();
  try {
    render(h(ProfessionalFilter, { professionals: [] }), dom.container);
    const select = dom.container.querySelector<HTMLSelectElement>('#dailyProfessionalFilter')!;
    assert.equal(select.options[1].textContent, 'Sem profissionais cadastrados');
    assert.equal(select.options[1].disabled, true);
    render(
      h(ProfessionalFilter, {
        professionals: [
          { id: 1, name: 'Ana' },
          { id: 2, name: 'Gil' },
        ],
      }),
      dom.container,
    );
    assert.deepEqual(
      [...select.options].map((option) => option.textContent),
      ['Todos os atendimentos', 'Ana', 'Gil'],
    );
    assert.equal(select.options[1].hasAttribute('data-divider-before'), true);
  } finally {
    dom.cleanup();
  }
});

const pending = (patch: Partial<PendingAttendance> = {}): PendingAttendance => ({
  id: 3,
  name: 'Ana',
  service: 'Corte',
  scheduled_at: '2026-12-02 14:00',
  professional: 'Bia',
  value_cents: 8000,
  free: false,
  has_conversation: true,
  ...patch,
});

test('Para confirmar pede o que aconteceu, já com o preço do catálogo, e A receber pede só "Recebi"', () => {
  const dom = preactDom();
  const answers: unknown[] = [];
  try {
    render(
      h(AttendancePanel, {
        data: {
          to_confirm: [
            pending(),
            pending({ id: 4, free: true, service: 'Avaliação', value_cents: null }),
          ],
          to_confirm_total: 2,
          to_receive: [pending({ id: 5 })],
          to_receive_total: 1,
        },
        onAnswer: (item, outcome, value) => answers.push([item.id, outcome, value]),
      }),
      dom.container,
    );
    const outcomes = (id: number) =>
      [
        ...dom.container.querySelectorAll<HTMLElement>(
          `[data-attendance-id="${id}"] [data-outcome]`,
        ),
      ].map((button) => button.dataset.outcome);
    assert.deepEqual(outcomes(3), ['paid', 'unpaid', 'no_show']);
    assert.deepEqual(outcomes(4), ['done', 'no_show']);
    assert.deepEqual(outcomes(5), ['received']);
    assert.match(dom.container.textContent!, /Para confirmar \(2\).*A receber \(1\)/);
    const value = dom.container.querySelector<HTMLInputElement>('#attendanceValue3')!;
    assert.equal(value.value, '80,00');
    assert.equal(dom.container.querySelector('#attendanceValue4'), null);
    dom.container
      .querySelector<HTMLElement>('[data-attendance-id="3"] [data-outcome="paid"]')!
      .click();
    dom.container
      .querySelector<HTMLElement>('[data-attendance-id="4"] [data-outcome="no_show"]')!
      .click();
    assert.deepEqual(answers, [
      [3, 'paid', 80],
      [4, 'no_show', undefined],
    ]);
    render(
      h(AttendancePanel, {
        data: { to_confirm: [], to_confirm_total: 0, to_receive: [], to_receive_total: 0 },
        onAnswer() {},
      }),
      dom.container,
    );
    assert.equal(dom.container.textContent, '');
  } finally {
    dom.cleanup();
  }
});

test('Horário do atendimento aparece como hoje, ontem ou a data', () => {
  assert.equal(attendanceWhen('2026-12-03 09:30', '2026-12-03', '2026-12-02'), 'hoje às 9:30');
  assert.equal(attendanceWhen('2026-12-02 14:00', '2026-12-03', '2026-12-02'), 'ontem às 14:00');
  assert.equal(attendanceWhen('2026-11-28 16:00', '2026-12-03', '2026-12-02'), '28/11 às 16:00');
});

test('ProfessionalsScreen e ProfessionalModal desenham lista, erros e envio do cadastro', () => {
  const dom = preactDom();
  const events: unknown[][] = [];
  try {
    render(
      h(ProfessionalsScreen, {
        state: {
          loading: false,
          failed: true,
          status: 'Não foi possível carregar os profissionais.',
          items: [
            {
              id: 5,
              name: 'Marina',
              color: '#0ea5e9',
              credential: 'CRO-SP 1',
              active: true,
              days: 'Seg, Ter',
              hours: '08:00 às 18:00',
              services: 'Todos os serviços',
            },
          ],
        },
        actions: {
          onCreate: () => events.push(['create']),
          onRetry: () => events.push(['retry']),
          onEdit: (id) => events.push(['edit', id]),
          onToggle: (id, next) => events.push(['toggle', id, next]),
          onDelete: (id) => events.push(['delete', id]),
        },
      }),
      dom.container,
    );
    dom.container.querySelector<HTMLButtonElement>('#createProfessional')!.click();
    dom.container.querySelector<HTMLButtonElement>('#btnRetryProfessionals')!.click();
    dom.container.querySelector<HTMLButtonElement>('#editProfessional-5')!.click();
    dom.container.querySelector<HTMLButtonElement>('[data-prof-action="toggle"]')!.click();
    dom.container.querySelector<HTMLButtonElement>('[data-prof-action="delete"]')!.click();
    assert.deepEqual(events, [
      ['create'],
      ['retry'],
      ['edit', 5],
      ['toggle', 5, false],
      ['delete', 5],
    ]);

    const submitted: unknown[] = [];
    let closed = 0;
    const modalState = {
      open: true,
      seq: 1,
      saving: false,
      disabled: false,
      healthModule: true,
      color: '#10b981',
      hasBreak: false,
      initial: {
        ...defaultProfessionalInitial,
        services: [{ id: 's1', name: 'Consulta', selected: true }],
      },
    };
    const drawModal = () =>
      render(
        h(ProfessionalModal, {
          state: { ...modalState },
          actions: {
            onClose: () => {
              closed++;
            },
            onColor: (color) => {
              modalState.color = color;
              drawModal();
            },
            onHasBreak: (hasBreak) => {
              modalState.hasBreak = hasBreak;
              drawModal();
            },
            onSubmit: (values) => {
              submitted.push({
                name: values.name,
                color: values.color,
                workingDays: values.workingDays,
                hasBreak: values.hasBreak,
                serviceIds: values.serviceIds,
              });
            },
          },
        }),
        dom.container,
      );
    drawModal();
    const nameInput = dom.container.querySelector<HTMLInputElement>('#profName')!;
    nameInput.value = 'Dra. Ana';
    dom.container.querySelector<HTMLButtonElement>('[data-color="#0ea5e9"]')!.click();
    dom.container
      .querySelector<HTMLFormElement>('#professionalForm')!
      .dispatchEvent(new (globalThis as any).window.Event('submit', { cancelable: true }));
    assert.deepEqual(submitted, [
      {
        name: 'Dra. Ana',
        color: '#0ea5e9',
        workingDays: [1, 2, 3, 4, 5],
        hasBreak: false,
        serviceIds: ['s1'],
      },
    ]);
    dom.container
      .querySelector<HTMLElement>('#professionalsModal')!
      .dispatchEvent(
        new (globalThis as any).window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    assert.equal(closed, 1);
  } finally {
    dom.cleanup();
  }
});

test('AgendaCalendarSection, AgendaTableSection e modais de agendamento operam pelo estado', () => {
  const dom = preactDom();
  const events: unknown[][] = [];
  const proList = [
    {
      id: 1,
      tenant_id: 't1',
      name: 'Dra. Ana',
      active: 1,
      working_days: '[1,2,3,4,5]',
      start_hour: '08:00',
      end_hour: '18:00',
      color: '#10b981',
    },
  ];
  const serviceList = [{ id: 's1', name: 'Consulta', duration: '30 min', professionalIds: [1] }];
  try {
    render(
      h('div', null, [
        h(AgendaCalendarSection, {
          state: {
            monthTitle: 'Janeiro de 2030',
            leading: 2,
            days: [
              { key: '2030-01-02', day: 2, today: false, selected: true, count: 1, pending: true },
            ],
            dailyTitle: 'Quarta-feira, 2 de Janeiro de 2030',
            dailyItems: [item()],
            dailyProfessional: '',
            professionals: [{ id: 1, name: 'Dra. Ana' }],
            solo: false,
          },
          actions: {
            onPrevMonth: () => events.push(['prev']),
            onToday: () => events.push(['today']),
            onNextMonth: () => events.push(['next']),
            onSelectDay: (d) => events.push(['day', d]),
            onDailyProfessional: (p) => events.push(['prof', p]),
            onDetails: (id) => events.push(['details', id]),
            onConversation: (id) => events.push(['conv', id]),
            onDelete: (id) => events.push(['delete', id]),
          },
        }),
        h(AgendaTableSection, {
          state: { search: '', status: 'todos', items: [item()] },
          actions: {
            onSearch: (v) => events.push(['search', v]),
            onStatus: (v) => events.push(['status', v]),
            onDetails: (id) => events.push(['tableDetails', id]),
          },
        }),
      ]),
      dom.container,
    );
    dom.container.querySelector<HTMLButtonElement>('[data-cal-nav="prev"]')!.click();
    dom.container.querySelector<HTMLButtonElement>('[data-cal-nav="today"]')!.click();
    dom.container.querySelector<HTMLButtonElement>('[data-cal-date="2030-01-02"]')!.click();
    dom.container
      .querySelector<HTMLButtonElement>('#dailyScheduleList [data-agenda-action="details"]')!
      .click();
    dom.container
      .querySelector<HTMLButtonElement>('#appointmentTableBody [data-agenda-action="details"]')!
      .click();
    assert.deepEqual(events, [
      ['prev'],
      ['today'],
      ['day', '2030-01-02'],
      ['details', 7],
      ['tableDetails', 7],
    ]);

    render(
      h('div', null, [
        h(AppointmentModal, {
          state: {
            open: true,
            seq: 1,
            saving: false,
            fromInstagram: false,
            canManage: true,
            solo: false,
            contactName: 'Joana',
            contactPhone: '',
            senders: [
              { id: 1, label: 'Primeiro número' },
              { id: 2, label: 'Segundo número' },
            ],
            serviceId: 's1',
            professionalId: '1',
            date: '2030-01-02',
            hour: '10',
            minute: '00',
            status: 'scheduled',
            notes: '',
            services: serviceList,
            professionals: proList,
            slotCheck: {
              state: 'conflict',
              contactName: 'Carlos',
              startStr: '10:00',
              endStr: '10:30',
            },
          },
          actions: {
            onClose: () => {},
            onChange: (patch) => events.push(['newAppointment', patch]),
            onServiceChange: () => {},
            onSubmit: () => {},
          },
        }),
        h(AppointmentDetailsModal, {
          state: {
            open: true,
            saving: false,
            solo: false,
            appointmentId: 7,
            contactName: 'Joana',
            contactPhone: '5511999990000',
            serviceName: 'Consulta',
            duration: '30 min estimada',
            scheduledAt: '02/01/2030 às 10:00',
            confirmed: true,
            confirmedByAi: true,
            serviceId: 's1',
            professionalId: '1',
            status: 'confirmed',
            notes: 'Ok',
            professionals: proList,
            services: serviceList,
          },
          actions: {
            onClose: () => {},
            onChange: () => {},
            onOpenChat: () => events.push(['detChat']),
            onSave: () => events.push(['detSave']),
            onDelete: () => events.push(['detDelete']),
          },
        }),
      ]),
      dom.container,
    );
    const phone = dom.container.querySelector<HTMLInputElement>('#appContactPhone')!;
    const sender = dom.container.querySelector<HTMLSelectElement>('#appSender')!;
    assert.equal(phone.required, false);
    assert.equal(sender.required, false);
    assert.equal(sender.value, '');
    assert.equal(sender.options[0]?.textContent, 'Sem WhatsApp vinculado');
    sender.value = '2';
    sender.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.deepEqual(events.pop(), ['newAppointment', { channelAccountId: 2 }]);
    assert.ok(dom.container.querySelector('#appDate'));
    assert.match(
      dom.container.querySelector('#appTimeSlotFeedback')!.textContent!,
      /Horário indisponível.*Carlos/,
    );
    assert.equal(
      dom.container.querySelector<HTMLButtonElement>('#btnSaveAppointmentModal')!.disabled,
      true,
    );
    assert.match(
      dom.container.querySelector('#detConfirmationBadge')!.textContent!,
      /Confirmado pela IA/,
    );
    dom.container.querySelector<HTMLButtonElement>('#detBtnOpenChat')!.click();
    dom.container.querySelector<HTMLButtonElement>('#btnSaveAppointmentDetails')!.click();
    dom.container.querySelector<HTMLButtonElement>('#btnDeleteAppointmentDetails')!.click();
    assert.deepEqual(events.slice(-3), [['detChat'], ['detSave'], ['detDelete']]);
  } finally {
    dom.cleanup();
  }
});

test('Para confirmar conta o total no título e avisa quando mostra só os mais antigos', () => {
  const dom = preactDom();
  try {
    render(
      h(AttendancePanel, {
        data: {
          to_confirm: [pending()],
          to_confirm_total: 101,
          to_receive: [pending({ id: 5 })],
          to_receive_total: 1,
        },
        onAnswer() {},
      }),
      dom.container,
    );
    const section = (kind: string) =>
      dom.container.querySelector<HTMLElement>(`[data-attendance-section="${kind}"]`)!;
    assert.match(section('confirm').textContent!, /Para confirmar \(101\)/);
    assert.equal(
      section('confirm').querySelector('[data-partial-list]')?.textContent,
      'Mostrando 1 de 101. Os próximos aparecem conforme você responde.',
    );
    assert.match(section('receive').textContent!, /A receber \(1\)/);
    assert.equal(section('receive').querySelector('[data-partial-list]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Detalhes do agendamento só oferecem as situações da agenda e travam o resultado já registrado', () => {
  const dom = preactDom();
  const details = (status: string) =>
    h(AppointmentDetailsModal, {
      state: {
        open: true,
        saving: false,
        solo: true,
        appointmentId: 7,
        contactName: 'Joana',
        contactPhone: '5511999990000',
        serviceName: 'Consulta',
        duration: '30 min estimada',
        scheduledAt: '02/01/2030 às 10:00',
        confirmed: false,
        confirmedByAi: false,
        serviceId: 's1',
        professionalId: '',
        status,
        notes: '',
        professionals: [],
        services: [],
      },
      actions: {
        onClose: () => {},
        onChange: () => {},
        onOpenChat: () => {},
        onSave: () => {},
        onDelete: () => {},
      },
    });
  const picker = () => dom.container.querySelector<HTMLSelectElement>('#detStatus')!;
  const options = () => [...picker().options].map((option) => option.value);
  try {
    render(details('scheduled'), dom.container);
    assert.deepEqual(options(), ['scheduled', 'confirmed', 'canceled']);
    assert.equal(picker().disabled, false);
    assert.equal(dom.container.querySelector('#detStatusSettled'), null);

    for (const [status, label] of [
      ['completed', 'Concluído'],
      ['no_show', 'Não compareceu'],
    ]) {
      render(details(status), dom.container);
      assert.deepEqual(options(), [status]);
      assert.equal(picker().selectedOptions[0]?.textContent, label);
      assert.equal(picker().disabled, true);
      assert.equal(picker().getAttribute('aria-describedby'), 'detStatusSettled');
      assert.match(
        dom.container.querySelector('#detStatusSettled')!.textContent!,
        /Para confirmar/,
      );
    }
  } finally {
    dom.cleanup();
  }
});

test('Período do bloqueio valida a virada da noite e sugere o dia seguinte como término', () => {
  let draft: BlockDraft = { ...emptyBlockDraft, date: '2030-01-01', start: '23:30', end: '00:30' };
  assert.equal(blockPeriod(draft).valid, false);
  assert.equal(blockPeriod(draft).error, 'O término precisa ser depois do início.');
  draft = updateBlockDraft(draft, { multiple: true });
  assert.equal(draft.endDate, '2030-01-02');
  assert.equal(blockPeriod(draft).valid, false);
  draft = updateBlockDraft(draft, { endTime: '00:45' });
  assert.deepEqual(blockPeriod(draft), {
    startsAt: '2030-01-01T23:30',
    endsAt: '2030-01-02T00:45',
    valid: true,
    error: '',
    endDateMin: '2030-01-02',
  });
  draft = updateBlockDraft(draft, { endDate: '2030-01-01' });
  assert.equal(blockPeriod(draft).error, 'Escolha um dia de término posterior ao dia inicial.');
  draft = updateBlockDraft(draft, { multiple: false, end: '23:50' });
  assert.equal(blockPeriod(draft).endsAt, '2030-01-01T23:50');
});

test('Seção de bloqueios troca o término de um dia para vários, trava sem permissão e salva', () => {
  const { container, document, cleanup } = preactDom();
  try {
    const calls: string[] = [];
    const base: BlocksState = {
      professionals: [{ id: 7, name: 'Ana' }],
      blocks: [
        {
          id: 1,
          professional_name: 'Ana',
          starts_at: '2030-01-01 12:00',
          ends_at: '2030-01-01 13:00',
        },
      ],
      solo: false,
      locked: false,
      canRemove: true,
      open: true,
      draft: {
        ...emptyBlockDraft,
        professionalId: '7',
        date: '2030-01-01',
        start: '09:00',
        end: '10:00',
      },
    };
    const actions = {
      onOpen: () => calls.push('open'),
      onToggle: () => calls.push('toggle'),
      onDraft: (patch: Partial<BlockDraft>) => calls.push('draft:' + Object.keys(patch).join()),
      onSave: () => calls.push('save'),
      onRemove: () => calls.push('remove'),
    };
    const draw = (patch: Partial<BlocksState>) =>
      render(h(BlocksSection, { state: { ...base, ...patch }, actions }), container);
    const field = (id: string) => document.getElementById(id) as unknown as HTMLInputElement;
    draw({});
    assert.match(field('agendaBlocksHint').textContent!, /almoço.*Horário de Brasília/);
    assert.equal(field('blockStart').value, '2030-01-01T09:00');
    assert.equal(field('blockEnd').value, '2030-01-01T10:00');
    assert.equal(field('blockEndTime').disabled, false);
    assert.equal(field('blockEndDayTime').disabled, true);
    assert.ok(field('blockProfessional'));
    document
      .getElementById('agendaBlockForm')!
      .dispatchEvent(new (document.defaultView as any).Event('submit', { cancelable: true }));
    field('blockMultipleDays').click();
    assert.deepEqual(calls, ['save', 'draft:multiple']);
    draw({ draft: { ...base.draft, multiple: true, endDate: '2030-01-02', endTime: '' } });
    assert.equal(field('blockEndTimeLabel').hidden, true);
    assert.equal(field('blockEndTime').disabled, true);
    assert.equal(field('blockEndDayTime').required, true);
    assert.equal(field('blockEnd').value, '');
    assert.equal(field('blockProfessional').textContent, 'Ana', 'uma pessoa só: sem Todos');
    draw({ professionals: [...base.professionals, { id: 8, name: 'Bia' }] });
    assert.equal(field('blockProfessional').textContent, 'TodosAnaBia');
    draw({ solo: true, locked: true });
    assert.equal(field('blockProfessionalField').hidden, true);
    assert.equal(field('blockDate').disabled, true);
    assert.equal(field('btnOpenBlockEditor').hidden, true);
    assert.equal(field('blockEditor').hidden, true);
    assert.match(container.querySelector('#agendaBlocksList')!.textContent!, /2030/);
  } finally {
    cleanup();
  }
});
