import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

test('Agenda individual simplifica os formulários e mantém aberta a gestão de pessoas', async () => {
  const okJson = (payload: unknown) =>
    ({ ok: true, status: 200, json: async () => payload }) as any;
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  const savedCatalog: any[] = [];
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'solo-ws',
    userSlug: 'ana',
  });
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  panelModule(window, 'core/state').currentAccess.value = {
    preset_id: 'agenda_services',
    can_prepare: true,
    can_read_history: true,
    can_operate: true,
    team_structure: 'solo',
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    readiness: { training: true, agenda: true, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true, agenda: true, whatsapp: false },
        blockers: [],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true, agenda: true, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/catalog' && (!init?.method || init.method === 'GET')) {
      return okJson({
        agenda: true,
        team_structure: 'solo',
        offerings: ['online_services'],
        revision: 'rev-1',
        professionals: [{ id: 7, name: 'Ana Solo', all_services: true }],
        items: [
          {
            id: 'srv-1',
            kind: 'service',
            modality: 'online',
            name: 'Consultoria',
            duration: '1h',
            pricing: 'paid',
            price: '200',
            note: 'Sessão individual',
            eligible: true,
            pending: [],
            professional_ids: [7],
          },
        ],
      });
    }
    if (url === '/api/catalog' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      savedCatalog.push(body);
      return okJson({
        agenda: true,
        team_structure: 'solo',
        revision: 'rev-2',
        professionals: [{ id: 7, name: 'Ana Solo', all_services: true }],
        items: [{ id: 'srv-2', ...body, eligible: true, pending: [], professional_ids: [7] }],
        item: { id: 'srv-2', ...body, eligible: true, pending: [], professional_ids: [7] },
      });
    }
    if (url === '/api/professionals') {
      return okJson({
        professionals: [
          {
            id: 7,
            name: 'Ana Solo',
            active: 1,
            working_days: '[1,2,3,4,5]',
            start_hour: '08:00',
            end_hour: '18:00',
          },
        ],
        services: [{ id: 'srv-1', name: 'Consultoria', duration: '1h', professionalIds: [7] }],
      });
    }
    if (url === '/api/agenda/blocks') return okJson({ blocks: [] });
    if (url.startsWith('/api/appointments?')) return okJson({ appointments: [] });
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();

    for (const id of [
      'dailyProfessionalFilterWrap',
      'blockProfessionalField',
      'appProfessionalField',
      'detProfessionalField',
    ]) {
      assert.equal(doc.getElementById(id)!.hidden, true, `${id} deve ficar oculto no modo solo`);
    }

    assert.equal(doc.getElementById('agendaProfessionalsLink')!.hidden, false);
    panelModule(window, 'core/router').selectNavigationTab('pessoas');
    assert.equal(doc.body.dataset.view, 'pessoas');

    // Catálogo de serviços não mostra seletor de profissionais nem botão cadastrar profissional,
    // e traz Modalidade obrigatória com 3 opções e pré-selecionada para online
    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createService') as HTMLButtonElement).click();
    assert.equal(doc.getElementById('catalogProfessionals'), null);
    assert.equal(doc.getElementById('catalogCreateProfessional'), null);
    const modalitySelect = doc.querySelector(
      '#catalogForm select[name="modality"]',
    ) as HTMLSelectElement | null;
    assert.ok(modalitySelect);
    assert.equal(modalitySelect.required, true);
    assert.deepEqual(
      Array.from(modalitySelect.options, (o) => o.value),
      ['', 'presencial', 'online', 'ambos'],
    );
    assert.equal(modalitySelect.value, 'online');

    // Funil de qualificação com reunião oculta o seletor de closers
    panelModule(window, 'core/router').selectNavigationTab('atendimento');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualification"]') as any).checked = true;
    (doc.getElementById('continueRuleObjective') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    const modeSelect = doc.getElementById('ruleAttendanceMode') as any;
    modeSelect.value = 'local_agenda_with_room_link';
    modeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal((doc.querySelector('[data-meeting-closers-field]') as any).hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda pede ao servidor o período visível e busca de novo ao trocar de mês', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  const requested: string[] = [];
  panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: false };
  window.fetch = (async (url: string) => {
    if (url.startsWith('/api/appointments?')) requested.push(url);
    return { ok: true, status: 200, json: async () => ({ appointments: [] }) } as any;
  }) as any;
  try {
    const clock = panelModule(window, 'core/clock');
    const [year, month] = clock.getBrasiliaDateKey(clock.getNowBrasilia()).split('-').map(Number);
    const start = (offset: number) => {
      const date = new Date(Date.UTC(year, month - 1 + offset, 1));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
    };
    const agenda = panelModule(window, 'agenda/agenda-page');
    await agenda.loadAppointments();
    assert.equal(requested.at(-1), `/api/appointments?from=${start(0)}&to=${start(1)}`);

    const doc = window.document;
    (doc.querySelector('button[aria-label="Próximo mês"]') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    // O dia selecionado continua no mês atual, então o período cobre os dois meses.
    assert.equal(requested.at(-1), `/api/appointments?from=${start(0)}&to=${start(2)}`);
  } finally {
    await window.happyDOM.close();
  }
});

test('Modal de novo agendamento consulta o servidor e avisa conflito em mês fora do calendário', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  const conflictQueries: string[] = [];
  const state = panelModule(window, 'core/state');
  state.currentUser.value = { canManageWorkspace: true, tenantId: 't1' };
  state.currentConfig.value = { team_structure: 'team' };
  state.appointments.value = [];
  window.fetch = (async (url: string) => {
    if (url === '/api/professionals') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          professionals: [
            {
              id: 1,
              name: 'Dra. Marina',
              active: 1,
              working_days: '[1,2,3,4,5]',
              start_hour: '08:00',
              end_hour: '18:00',
            },
          ],
          services: [{ id: 'srv-1', name: 'Consulta', duration: '30 min', professionalIds: [1] }],
        }),
      } as any;
    }
    if (url.startsWith('/api/appointments/conflict?')) {
      conflictQueries.push(url);
      const params = new URL(url, 'https://pazo.test').searchParams;
      if (params.get('date') === '2030-11-12' && params.get('time') === '10:00') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conflict: true,
            contactName: 'Carlos',
            startStr: '10:00',
            endStr: '10:30',
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ conflict: false }) } as any;
    }
    return { ok: true, status: 200, json: async () => ({ appointments: [] }) } as any;
  }) as any;
  try {
    await panelModule(window, 'agenda/professionals-page').loadProfessionals();
    const agenda = panelModule(window, 'agenda/agenda-page');
    // Abre o modal num mês futuro que não está carregado em `appointments` (lista local vazia).
    agenda.openAppointmentModal('srv-1', '2030-11-12', '10:00');
    const doc = window.document;
    const profSelect = doc.getElementById('appProfessional') as HTMLSelectElement;
    profSelect.value = '1';
    profSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();

    assert.equal(conflictQueries.length, 1);
    assert.match(
      conflictQueries[0],
      /date=2030-11-12&time=10%3A00&serviceId=srv-1&professionalId=1/,
    );
    assert.match(
      doc.getElementById('appTimeSlotFeedback')!.textContent!,
      /Horário indisponível.*Carlos.*10:00 às 10:30/,
    );
    assert.equal(
      (doc.getElementById('btnSaveAppointmentModal') as HTMLButtonElement).disabled,
      true,
    );

    const hourSelect = doc.getElementById('appHourSelect') as HTMLSelectElement;
    hourSelect.value = '11';
    hourSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();

    assert.equal(conflictQueries.length, 2);
    assert.match(doc.getElementById('appTimeSlotFeedback')!.textContent!, /Disponível/);
    assert.equal(
      (doc.getElementById('btnSaveAppointmentModal') as HTMLButtonElement).disabled,
      false,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda leva à página Profissionais e o formulário permite remover a pausa para almoço', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/professionals.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const input = (id: string) => field(id) as HTMLInputElement;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const form = field('professionalForm') as HTMLFormElement;
    const modal = field('professionalsModal');
    const list = field('professionalsList');
    const team: Array<Record<string, any>> = [];
    let created: Record<string, any> | undefined;
    let edited: Record<string, any> | undefined;
    let failLoad = false;
    let failSave = true;

    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      assert.match(path, /^\/api\/professionals/);
      if (init?.method === 'DELETE') {
        team.pop();
        return window.Response.json({ success: true });
      }
      if (init?.method === 'POST' || init?.method === 'PATCH') {
        if (failSave)
          return window.Response.json({ error: 'Não foi possível salvar.' }, { status: 500 });
        const body = JSON.parse(String(init.body));
        if (init.method === 'POST') {
          created = body;
          team.push({
            id: 1,
            active: 1,
            name: body.name,
            working_days: '[1,2,3,4,5]',
            start_hour: '08:00',
            end_hour: '18:00',
            break_start: body.breakStart,
            break_end: body.breakEnd,
            catalog_scope_json: JSON.stringify(body.catalogScope),
          });
        } else {
          edited = body;
          if ('active' in body) team[0].active = Number(body.active);
          if ('breakStart' in body) team[0].break_start = body.breakStart;
          if ('breakEnd' in body) team[0].break_end = body.breakEnd;
          if ('catalogScope' in body) {
            team[0].catalog_scope_json = JSON.stringify(body.catalogScope);
          }
        }
        return window.Response.json({ success: true, id: 1 });
      }
      if (failLoad) return window.Response.json({}, { status: 503 });
      return window.Response.json({ professionals: team });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await settle();
    failLoad = true;
    assert.equal(field('agendaProfessionalsLink').getAttribute('href'), '/u_test/test/equipe');
    click('agendaProfessionalsLink');
    await settle();
    assert.equal(window.location.pathname, '/u_test/test/equipe');
    assert.equal(isVisible(field('viewPeople')), true);
    assert.equal(isVisible(modal), false);
    assert.equal(
      field('professionalsStatus').textContent,
      'Não foi possível carregar os profissionais.',
    );

    failLoad = false;
    field('retryProfessionals').querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    assert.equal(field('professionalsStatus').textContent, 'Nenhum profissional cadastrado.');

    click('createProfessional');
    assert.equal(document.activeElement?.id, 'profName');
    assert.equal(form.querySelector('label[for="profName"]')?.textContent, 'Nome *');
    assert.equal(field('profServicesLabel').textContent, 'Serviços');
    assert.match(field('profServicesCheckboxes').textContent!, /Não há serviços cadastrados/);
    assert.doesNotMatch(form.textContent!, /Incluir automaticamente novos serviços/);
    const help = form.querySelector('[data-pazo-help-hover]')!;
    help.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.match(
      document.querySelector('[role="tooltip"]')?.textContent ?? '',
      /Marque apenas os serviços que este profissional realiza/,
    );
    help.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(document.querySelector('[role="tooltip"]'), null);
    assert.equal(isVisible(modal), true);
    assert.equal(document.getElementById('profSpecialty'), null);
    assert.equal(input('profHasBreak').checked, false);
    assert.equal(field('profBreakFields').hidden, true);
    input('profName').value = 'Marina';
    input('profHasBreak').click();
    assert.equal(field('profBreakFields').hidden, false);
    assert.equal(input('profBreakStart').value, '');
    form.requestSubmit();
    assert.ok(form.querySelector('.pz-field-error'));
    input('profBreakStart').value = '12:00';
    input('profBreakEnd').value = '13:00';
    form.requestSubmit();
    await settle();
    assert.match(form.textContent!, /Não foi possível salvar/);
    assert.equal(input('profName').value, 'Marina');
    assert.equal(input('profBreakStart').value, '12:00');

    failSave = false;
    form.requestSubmit();
    await settle();
    assert.equal(created?.breakStart, '12:00');
    assert.equal(created?.breakEnd, '13:00');
    assert.match(list.textContent!, /Marina/);
    assert.match(list.textContent!, /Almoço 12:00–13:00/);

    click('editProfessional-1');
    assert.equal(input('profHasBreak').checked, true);
    assert.equal(input('profBreakEnd').value, '13:00');
    modal.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(document.activeElement?.id, 'editProfessional-1');

    click('editProfessional-1');
    input('profHasBreak').click();
    form.requestSubmit();
    await settle();
    assert.equal(team[0].break_start, null);
    assert.equal(team[0].break_end, null);
    assert.equal(edited?.catalogScope, undefined);
    assert.doesNotMatch(list.textContent!, /Almoço/);

    panelModule(window, 'core/state').currentCatalog.value = [
      { id: 'consulta', name: 'Consulta', checked: true },
    ];
    click('editProfessional-1');
    const service = form.querySelector<HTMLInputElement>('input[data-service-id="consulta"]')!;
    assert.equal(service.checked, false);
    assert.doesNotMatch(
      field('profServicesCheckboxes').textContent!,
      /Não há serviços cadastrados/,
    );
    service.click();
    form.requestSubmit();
    await settle();
    assert.deepEqual(edited?.catalogScope, { mode: 'only', ids: ['consulta'] });

    const rowAction = (text: string) =>
      [...list.querySelectorAll('button')].find((button) => button.textContent === text)!.click();
    rowAction('Pausar');
    await settle();
    assert.match(list.textContent!, /Pausado/);
    rowAction('Reativar');
    await settle();
    assert.match(list.textContent!, /Ativo/);
    // Adicionar a segunda pessoa dispara a pergunta de transição sozinho → equipe.
    click('createProfessional');
    input('profName').value = 'Lucas';
    form.requestSubmit();
    await settle();
    assert.equal(
      document.getElementById('pazoConfirmTitle')?.textContent,
      'Agora vocês são duas pessoas',
    );
    assert.equal(
      document.getElementById('pazoConfirmMessage')?.textContent,
      'Quer que os clientes escolham com quem marcar?',
    );
    document.querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!.click();
    await settle();
    const removeAll = async () => {
      while (list.querySelector('[data-prof-action="delete"]')) {
        (list.querySelector('[data-prof-action="delete"]') as HTMLButtonElement).click();
        document
          .querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!
          .click();
        await settle();
      }
    };
    await removeAll();
    assert.equal(field('professionalsStatus').textContent, 'Nenhum profissional cadastrado.');

    field('viewPeople').querySelector('a')!.click();
    await settle();
    assert.equal(document.body.dataset.view, 'agenda');
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: false,
    };
    panelModule(window, 'core/router').selectNavigationTab('pessoas');
    assert.equal(document.body.dataset.view, 'conversas');
    assert.equal(isVisible(field('agendaProfessionalsLink')), false);
    panelModule(window, 'core/state').currentUser.value.canManageWorkspace = true;
    panelModule(window, 'core/state').currentAccess.value.modules.agenda = false;
    panelModule(window, 'core/router').selectNavigationTab('pessoas');
    assert.equal(document.body.dataset.view, 'pessoas');
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda abre no dia de Brasília e só muda de ano na meia-noite local', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    let instant = '2027-01-01T01:30:00Z';
    window.Date.now = () => new window.Date(instant).getTime();
    loadScripts(window, ['inbox/agenda']);
    const title = window.document.getElementById('calendarMonthTitle')!;
    const dec31 = () => window.document.querySelector('[data-cal-date="2026-12-31"]')!;
    assert.equal(dec31().getAttribute('aria-pressed'), 'true');
    assert.equal(title.textContent, 'Dezembro de 2026');
    assert.match(dec31().textContent!, /Hoje/);
    window.document.querySelector<HTMLButtonElement>('[data-cal-nav="prev"]')!.click();
    assert.equal(title.textContent, 'Novembro de 2026');
    instant = '2027-01-01T03:00:00Z';
    window.document.querySelector<HTMLButtonElement>('[data-cal-nav="today"]')!.click();
    assert.equal(title.textContent, 'Janeiro de 2027');
    assert.match(
      window.document.querySelector('[data-cal-date="2027-01-01"]')!.textContent!,
      /Hoje/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda filtra somente o card diário e atualiza sem perder o dia ou o profissional', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  try {
    const { document } = window;
    const select = document.getElementById(
      'dailyProfessionalFilter',
    ) as unknown as HTMLSelectElement;
    const day = document.getElementById('dailyScheduleList')!;
    const table = document.getElementById('appointmentTableBody')!;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    const team: Array<{ id: number; name: string; active: number }> = [];
    const appointment = (
      id: number,
      professionalId: number,
      contactName: string,
      date: string,
    ) => ({
      id,
      professional_id: professionalId,
      contact_name: contactName,
      service_name: 'Consulta',
      status: 'scheduled',
      scheduled_at: date + ' 10:00',
      duration: '30 min',
    });
    const monthDates = [...document.querySelectorAll<HTMLButtonElement>('[data-cal-date]')].map(
      (button) => button.dataset.calDate!,
    );
    const [dayOne, dayTwo] = monthDates;
    const bookings = [appointment(1, 1, 'Joana', dayOne), appointment(2, 2, 'José', dayOne)];
    window.fetch = (async (path: string) =>
      window.Response.json(
        path === '/api/onboarding'
          ? { access: panelModule(window, 'core/state').currentAccess.value }
          : path === '/api/professionals'
            ? { professionals: team }
            : { appointments: bookings },
      )) as any;

    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(select.value, '');
    assert.equal(select.options[1].textContent, 'Sem profissionais cadastrados');
    assert.equal(select.options[1].disabled, true);
    const filter = document.querySelector<HTMLButtonElement>(
      '#dailyProfessionalFilterWrap [role="combobox"]',
    )!;
    filter.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(document.querySelector('#dailyProfessionalFilterWrap [data-divider]'));
    filter.click();
    assert.equal(document.getElementById('agendaRefreshIcon'), null);

    team.push({ id: 1, name: 'Ana', active: 1 }, { id: 2, name: 'Gil', active: 1 });
    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await window.happyDOM.whenAsyncComplete();
    document.querySelector<HTMLButtonElement>(`[data-cal-date="${dayOne}"]`)!.click();
    assert.match(day.textContent!, /Joana/);
    assert.match(day.textContent!, /José/);
    select.value = '1';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(day.textContent!, /Joana/);
    assert.doesNotMatch(day.textContent!, /José/);
    assert.match(table.textContent!, /José/);

    document.querySelector<HTMLButtonElement>(`[data-cal-date="${dayTwo}"]`)!.click();
    bookings.push(appointment(3, 1, 'Pedido da IA', dayTwo));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new window.Event('visibilitychange'));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(select.value, '1');
    assert.match(day.textContent!, /Pedido da IA/);
    assert.doesNotMatch(day.textContent!, /Joana/);
  } finally {
    await window.happyDOM.close();
  }
});
