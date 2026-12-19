import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { h, render } from 'preact';
import type {
  HomeAppointment,
  HomeChart,
  HomeDay,
  HomeNeed,
  HomeOpportunity,
  WorkspaceHome,
} from '../../src/app/workspace/workspace-home-contract';
import { calledPeople, rememberCalled } from '../../src/client/home/home-called';
import { axisTicks } from '../../src/client/home/home-charts';
import {
  ago,
  chartCopy,
  dayCopy,
  money,
  moneyShort,
  needCopy,
} from '../../src/client/home/home-copy';
import {
  HomeScreen,
  type HomeScreenActions,
  type HomeScreenState,
} from '../../src/client/home/home-screen';
import { preactDom } from '../helpers/preact-dom';

/** Sexta-feira. */
const TODAY = '2026-12-18';
const NEXT = {
  day: TODAY,
  start: '14:30',
  contact: 'Marina',
  service: 'Limpeza',
  person: 'Ana',
  first: false,
};

const ISO_AGO = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const slot = (
  id: number,
  person: number,
  start: string,
  end: string,
  state: HomeAppointment['state'],
): HomeAppointment => ({
  id,
  person,
  start,
  end,
  contact: 'Cliente ' + id,
  service: 'Corte',
  state,
});

function agenda(overrides: Partial<Extract<HomeDay, { kind: 'agenda' }>> = {}): HomeDay {
  return {
    kind: 'agenda',
    now: '13:00',
    from: 8,
    to: 18,
    people: [
      { id: 1, name: 'Ana' },
      { id: 2, name: 'Bia' },
    ],
    appointments: [
      slot(1, 1, '09:00', '10:00', 'confirmed'),
      slot(2, 1, '10:00', '11:00', 'open'),
      slot(3, 2, '14:30', '15:00', 'open'),
      slot(4, 2, '11:00', '12:00', 'missed'),
    ],
    next: NEXT,
    ...overrides,
  };
}

const days = (...values: number[]) =>
  values.map((value, index) => ({
    label: `2026-12-${12 + index}`,
    value,
  }));

function sample(overrides: Partial<WorkspaceHome> = {}): WorkspaceHome {
  return {
    preset_id: 'agenda_services',
    niche_template: 'salon',
    moment: 'live',
    today: TODAY,
    journey: [],
    suggested_offers: [],
    can_rebuild: false,
    needs: [],
    opportunity: null,
    day: agenda(),
    charts: [{ id: 'ai_conversations', total: 31, outside_hours: 12, points: [] }],
    ...overrides,
  };
}

const setup = (overrides: Partial<WorkspaceHome> = {}) =>
  sample({
    moment: 'setup',
    day: null,
    charts: [],
    journey: [
      { id: 'hours', done: true, tab: 'agenda' },
      { id: 'offers', done: false, tab: 'servicos' },
      { id: 'test', done: false, tab: 'atendimento' },
      { id: 'connect', done: false, tab: 'conexoes/whatsapp' },
    ],
    ...overrides,
  });

function screen(t: TestContext) {
  const dom = preactDom();
  t.after(() => {
    render(null, dom.container);
    dom.cleanup();
  });
  const events: unknown[][] = [];
  const actions: HomeScreenActions = {
    onOpen: (tab, target) => events.push(['open', tab, ...(target?.itemId ? [target.itemId] : [])]),
    onRebuild: () => events.push(['rebuild']),
    onRetry: () => events.push(['retry']),
    onNeed: (need) => events.push(['need', need.id]),
    onShowAll: () => events.push(['all']),
    onCall: (person) => events.push(['call', person.id]),
    onOpenPerson: (person) => events.push(['person', person.id]),
    onShowPeople: () => events.push(['people']),
    onAnswerInput: (text) => events.push(['input', text]),
    onAnswer: () => events.push(['answer']),
    onAnswerClose: () => events.push(['close']),
    onOpenConversation: (need) => events.push(['conversation', need.conversation?.id]),
  };
  const all = (selector: string) => [...dom.container.querySelectorAll<HTMLElement>(selector)];
  return {
    ...dom,
    events,
    all,
    text: () => dom.container.textContent ?? '',
    find: (selector: string) => {
      const found = dom.container.querySelector<HTMLElement>(selector);
      assert.ok(found, selector);
      return found;
    },
    draw: (home: WorkspaceHome | null, state: Partial<HomeScreenState> = {}) =>
      render(
        h(HomeScreen, {
          state: {
            home,
            loading: false,
            error: '',
            growing: false,
            showAll: false,
            answer: null,
            called: [],
            allPeople: false,
            ...state,
          },
          actions,
        }),
        dom.container,
      ),
  };
}

test('Antes de a IA atender: passos que faltam, botão só no próximo e exemplo do nicho', (t) => {
  const view = screen(t);
  view.draw(
    setup({
      can_rebuild: true,
      suggested_offers: [{ key: 'corte', name: 'Corte', duration: '1h' }] as never,
    }),
  );
  assert.match(view.text(), /Faltam 3 passos para a IA atender/);
  assert.deepEqual(
    view.all('[data-home-step]').map((step) => step.dataset.homeStep),
    ['offers', 'test', 'connect'],
    'o passo pronto sai da lista',
  );
  assert.equal(view.all('[data-home-open]').length, 1);
  view.find('[data-home-open="servicos"]').click();
  view.find('[data-home-suggestion="corte"]').click();
  view.find('#homeCreateOtherOffer').click();
  view.find('#btnHomeRebuild').click();
  assert.deepEqual(view.events, [
    ['open', 'servicos'],
    ['open', 'servicos'],
    ['open', 'servicos'],
    ['rebuild'],
  ]);
  assert.ok(view.find('[data-home-example]').textContent!.length > 40);
  assert.equal(view.all('[data-home-needs], [data-home-charts]').length, 0);
});

test('Um passo só fica no singular, o opcional mantém o botão e o item incompleto abre nele', (t) => {
  const view = screen(t);
  view.draw(
    setup({
      journey: [
        { id: 'hours', done: true, tab: 'agenda' },
        { id: 'deposit_pix', done: false, optional: true, tab: 'configuracoes' },
        { id: 'offers', done: false, tab: 'servicos', itemId: 'corte', incompleteCount: 1 },
      ],
    }),
  );
  assert.match(view.text(), /Falta 1 passo para a IA atender/);
  assert.match(view.text(), /Complete 1 serviço para testar/);
  view.find('[data-home-open="servicos"]').click();
  view.find('[data-home-open="configuracoes"]').click();
  assert.deepEqual(view.events, [
    ['open', 'servicos', 'corte'],
    ['open', 'configuracoes'],
  ]);
});

test('Agenda: uma faixa por pessoa, o agora marcado e o gráfico escrito para leitor de tela', (t) => {
  const view = screen(t);
  view.draw(sample());
  assert.match(view.find('#homeDayTitle').textContent!, /^4 horários hoje, 1 sem confirmar$/);
  assert.match(view.text(), /O próximo é Marina, às 14h30 \(Limpeza, com Ana\)\./);
  assert.deepEqual(
    view
      .all('[data-home-lane]')
      .map((lane) => [
        lane.dataset.homeLane,
        [...lane.querySelectorAll<HTMLElement>('[data-home-slot]')].map(
          (item) => item.dataset.homeSlot,
        ),
      ]),
    [
      ['Ana', ['solid', 'outline']],
      ['Bia', ['outline', 'missed']],
    ],
  );
  assert.equal(view.all('[data-home-now]').length, 2);
  const label = view.find('[data-home-day] [role="img"]').getAttribute('aria-label')!;
  assert.match(label, /Ana: 10h · Cliente 2 · Corte · sem confirmar/);
  assert.match(label, /Bia: 11h · Cliente 4 · Corte · faltou/);
  view.draw(sample({ day: agenda({ now: '21:00' }) }));
  assert.equal(view.all('[data-home-now]').length, 0, 'fora do horário não há traço');
});

test('A dica aparece sobre a marca e some fora dela', async (t) => {
  const view = screen(t);
  view.draw(sample());
  const move = async (target: HTMLElement) => {
    target.dispatchEvent(
      new view.window.Event('pointermove', { bubbles: true }) as unknown as Event,
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await move(view.find('[data-home-slot]'));
  assert.match(view.text(), /9h · Cliente 1 · Corte/);
  await move(view.find('#homeDayTitle'));
  assert.doesNotMatch(view.text(), /9h · Cliente 1 · Corte/);
});

test('Frases do dia em cada nicho, com plural, dia vazio e primeira vez', () => {
  const title = (day: HomeDay, home: Partial<WorkspaceHome> = {}) => {
    const copy = dayCopy(day, sample(home));
    return `${copy.title} | ${copy.text}`;
  };
  const dentist = { niche_template: 'dentist' } as const;
  const empty = { appointments: [], next: null };
  assert.equal(
    title(agenda({ appointments: [slot(1, 1, '09:00', '10:00', 'confirmed')] }), dentist),
    '1 consulta hoje | A próxima é Marina, às 14h30 (Limpeza, com Ana).',
  );
  assert.equal(title(agenda(empty)), 'O dia está livre | Nada marcado para os próximos dias.');
  assert.equal(
    title(agenda({ ...empty, next: { ...NEXT, day: '2026-12-21', start: '09:00' } })),
    'O dia está livre | O próximo é Marina, segunda às 9h (Limpeza, com Ana).',
  );
  assert.equal(
    title(agenda({ ...empty, next: { ...NEXT, day: '2026-12-19', first: true } }), dentist),
    'Sua primeira consulta é amanhã | Marina, às 14h30 (Limpeza).',
  );

  const orders: HomeDay = {
    kind: 'orders_hours',
    now: '19:40',
    count: 23,
    cents: 184000,
    first: false,
    stages: { new: 2, preparing: 4, ready: 0, out: 3 },
    hours: [],
  };
  const menu = { preset_id: 'orders_menu', niche_template: 'restaurant' } as const;
  assert.equal(
    title(orders, menu),
    'R$ 1.840 em 23 pedidos hoje | Agora: 2 pedidos novos, 4 em preparo e 3 a caminho.',
  );
  assert.equal(
    title({ ...orders, count: 0, stages: { new: 0, preparing: 0, ready: 0, out: 0 } }, menu),
    'Nenhum pedido hoje ainda | Nenhum pedido em aberto agora.',
  );

  const sales: HomeDay = {
    kind: 'sales_week',
    source: 'link',
    count: 3,
    cents: 89100,
    first: false,
    to_prepare: 0,
    days: days(0, 0, 59400, 0, 0, 0, 89100),
  };
  assert.equal(title(sales), 'R$ 891 em 3 vendas hoje | É o melhor dia dos últimos 7.');
  assert.equal(
    title({ ...sales, source: 'orders', to_prepare: 1, count: 1, cents: 18990 }),
    '1 pedido para separar | Hoje entraram R$ 189,90 em 1 pedido.',
  );
  assert.equal(
    title({ ...sales, count: 0, cents: 0, days: days(0, 0, 59400, 0, 0, 0, 0) }),
    'Nenhuma venda hoje ainda | O melhor dia da semana foi segunda, com R$ 594.',
  );

  assert.equal(
    title({ kind: 'quotes', waiting: 2, sent: 3, approved: 1, approved_cents: 35000 }),
    '6 orçamentos em andamento | 1 já aprovado, de R$ 350.',
  );
  assert.equal(
    title(
      { kind: 'funnel', new_contacts: 1, visits: 2, next: { ...NEXT }, stages: [] },
      { preset_id: 'consultive_leads', niche_template: 'real_estate' },
    ),
    '1 contato novo e 2 visitas hoje | A próxima visita é Marina, às 14h30 (Limpeza).',
  );
});

test('Gráficos: conclusão só quando há o que comparar', () => {
  const copy = (chart: HomeChart, home: Partial<WorkspaceHome> = {}) =>
    chartCopy(chart, sample(home));
  assert.equal(
    copy({ id: 'sales_week', total: 11200, previous: 10000 }).note,
    '12% acima da semana anterior',
  );
  assert.equal(copy({ id: 'sales_week', total: 11200 }).note, undefined);
  assert.equal(
    copy({ id: 'upcoming', total: 5, points: days(2, 0, 3) }).note,
    'Domingo é o dia mais livre',
  );
  assert.equal(
    copy({ id: 'upcoming', total: 2, points: days(2, 0, 0) }).note,
    undefined,
    'empate não destaca dia nenhum',
  );
  assert.equal(copy({ id: 'no_shows', total: 1, of: 40 }).note, 'de 40 horários');
  assert.equal(
    copy({ id: 'quotes_approved', total: 1250050, of: 1 }).title,
    'Aprovados em dezembro',
  );
  assert.equal(money(1250050), 'R$ 12.500,50');
});

test('Eixo começa no zero e sobe em passos redondos', () => {
  assert.deepEqual(axisTicks(0, 4), [0]);
  assert.deepEqual(axisTicks(1, 4), [0, 1]);
  assert.deepEqual(axisTicks(6, 3), [0, 2, 4, 6]);
  assert.deepEqual(axisTicks(31, 3), [0, 20, 40]);
  assert.deepEqual(axisTicks(91000, 4, 100), [0, 50000, 100000]);
  assert.deepEqual(axisTicks(150, 4, 100), [0, 100, 200], 'dinheiro nunca quebra o real');
  assert.deepEqual([0, 50000, 150000, 2e8].map(moneyShort), [
    'R$ 0',
    'R$ 500',
    'R$ 1,5 mil',
    'R$ 2 mi',
  ]);
});

test('Vendas: valores no eixo, hoje escrito na barra e média só com dias suficientes', (t) => {
  const view = screen(t);
  const sales = (...values: number[]): HomeDay => ({
    kind: 'sales_week',
    source: 'link',
    count: values.at(-1) ? 4 : 0,
    cents: values.at(-1)!,
    first: false,
    to_prepare: 0,
    days: days(...values),
  });
  const day = () => view.find('[data-home-day]');
  view.draw(sample({ charts: [], day: sales(31000, 0, 52000, 41000, 38900, 91000, 75600) }));
  assert.match(day().querySelector('[data-axis]')!.textContent!, /R\$ 0R\$ 500R\$ 1 mil/);
  assert.equal(day().querySelector('[data-bar-value]')!.textContent, 'R$ 756');
  assert.ok(day().querySelector('[data-average]'));
  assert.match(day().textContent!, /Média dos outros dias: R\$ 423/);
  view.draw(sample({ charts: [], day: sales(0, 0, 0, 0, 0, 91000, 0) }));
  assert.equal(day().querySelector('[data-average]'), null);
  assert.equal(day().querySelector('[data-bar-value]'), null);
});

test('Pedidos por hora: o traço de agora aparece só dentro das horas do gráfico', (t) => {
  const view = screen(t);
  const orders = (now: string): HomeDay => ({
    kind: 'orders_hours',
    now,
    count: 3,
    cents: 9000,
    first: false,
    stages: { new: 0, preparing: 0, out: 0, ready: 0 },
    hours: [11, 12, 13, 14].map((hour) => ({ hour, value: hour === 12 ? 3 : 0 })),
  });
  view.draw(sample({ charts: [], day: orders('13:00') }));
  assert.equal(view.find('[data-home-now]').style.left, '50%');
  assert.match(view.text(), /Agora/);
  view.draw(sample({ charts: [], day: orders('09:00') }));
  assert.equal(view.all('[data-home-now]').length, 0);
});

const PEOPLE: HomeOpportunity['people'] = [
  { id: 'a', name: 'Marina Alves', phone: '5511988887777', about: 'Limpeza', since: ISO_AGO(190) },
  { id: 'b', name: 'lu.store', username: 'lu.store', since: ISO_AGO(70) },
  { id: 'c', name: 'Rui', conversation: { id: 'conv', channel: 'instagram' }, since: ISO_AGO(65) },
  { id: 'd', name: 'Bia', phone: '11977776666', since: ISO_AGO(61) },
];

test('Quem vale chamar: três por vez, com a mensagem pronta no WhatsApp ou no Instagram', (t) => {
  const view = screen(t);
  const opportunity: HomeOpportunity = { kind: 'returns', total: 4, people: PEOPLE };
  view.draw(sample({ opportunity }));
  assert.match(view.find('#homePeopleTitle').textContent!, /^4 clientes na hora de voltar$/);
  assert.equal(view.all('[data-home-person]').length, 3);
  assert.match(
    view.find('[data-home-person="a"]').textContent!,
    /Marina Alves.*Limpeza, há 6 meses/,
  );
  const link = (id: string) =>
    new URL(view.find(`[data-home-person="${id}"] a`).getAttribute('href')!);
  assert.equal(link('a').origin + link('a').pathname, 'https://wa.me/5511988887777');
  assert.match(link('a').searchParams.get('text')!, /^Oi, Marina!/);
  assert.equal(link('b').href, 'https://ig.me/m/lu.store');
  view.find('[data-home-person="c"] button').click();
  view.find('[data-home-people-all]').click();
  assert.deepEqual(view.events, [['person', 'c'], ['people']]);
  view.draw(sample({ opportunity }), { allPeople: true });
  assert.equal(link('d').pathname, '/5511977776666', 'número sem o 55 ganha o do Brasil');
});

test('Quem já foi chamado sai da lista, e sem ninguém o bloco some', (t) => {
  const view = screen(t);
  const opportunity: HomeOpportunity = { kind: 'cooling', total: 2, people: PEOPLE.slice(0, 2) };
  view.draw(sample({ opportunity }), { called: ['a'] });
  assert.match(view.text(), /1 contato esfriando/);
  assert.equal(view.all('[data-home-person="a"]').length, 0);
  view.draw(sample({ opportunity }), { called: ['a', 'b'] });
  assert.equal(view.all('[data-home-people]').length, 0);
  view.draw(sample({ opportunity }), { viewOnly: true });
  assert.equal(view.all('[data-home-people]').length, 0);
});

test('Quem foi chamado volta a aparecer depois de duas semanas', (t) => {
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const day = 86_400_000;
  rememberCalled('a', 0);
  rememberCalled('b', 10 * day);
  assert.deepEqual(calledPeople(13 * day), ['a', 'b']);
  assert.deepEqual(calledPeople(15 * day), ['b']);
  for (const key of saved.keys()) saved.set(key, 'quebrado');
  assert.deepEqual(calledPeople(15 * day), []);
});

test('O que a IA fechou aparece com a palavra do nicho e o valor certo', () => {
  const copy = (chart: Partial<HomeChart>, home: Partial<WorkspaceHome> = {}) =>
    chartCopy({ id: 'ai_results', total: 34, ...chart } as HomeChart, sample(home));
  assert.deepEqual(copy({ what: 'appointments', of: 34 }, { niche_template: 'dentist' }), {
    title: 'Consultas marcadas pela IA no mês',
    big: '34',
  });
  assert.deepEqual(copy({ what: 'orders', total: 842000, of: 96 }), {
    title: 'Pedidos fechados pela IA no mês',
    big: 'R$ 8.420',
    note: 'em 96 pedidos',
  });
  assert.deepEqual(copy({ what: 'sales', total: 19700, of: 1 }), {
    title: 'Vendas em conversas da IA no mês',
    big: 'R$ 197',
    note: 'em 1 venda',
  });
  assert.equal(copy({ what: 'quotes', of: 3 }).note, '3 já aprovados');
});

test('Precisa de você: até quatro, com a ação de cada um, e o resto em Ver todas', (t) => {
  const view = screen(t);
  const needs: HomeNeed[] = [
    { id: 'ai_paused', count: 1, tab: 'atendimento' },
    { id: 'grave_case', count: 1, tab: 'conversas', who: 'Carla', about: 'Dor forte' },
    { id: 'owner_question', count: 1, tab: 'conversas', questionId: 'q1', about: 'Tem vaga?' },
    { id: 'waiting_conversations', count: 3, tab: 'conversas' },
    { id: 'pix_to_check', count: 1, tab: 'crm', cents: 5000 },
  ];
  view.draw(sample({ moment: 'paused', needs }));
  const shown = () => view.all('[data-home-need]').map((need) => need.dataset.homeNeed);
  assert.deepEqual(shown(), ['ai_paused', 'grave_case', 'owner_question', 'waiting_conversations']);
  assert.ok(view.find('[data-home-day]'), 'com a IA pausada, o dia continua na tela');
  view.find('[data-home-need="ai_paused"] button').click();
  view.find('[data-home-all]').click();
  assert.deepEqual(view.events, [['need', 'ai_paused'], ['all']]);
  view.draw(sample({ needs }), { showAll: true });
  assert.equal(shown().length, 5);
  view.draw(sample());
  assert.match(view.text(), /Nada esperando você/);
});

test('Frases do que espera o dono: um caso tem nome; vários, a contagem', () => {
  const now = Date.now();
  const since = new Date(now - 130 * 60_000).toISOString();
  const one = needCopy({
    id: 'quotes_waiting',
    count: 1,
    tab: 'orcamentos',
    who: 'Rafael',
    about: 'Tela do iPhone 12',
    since,
  });
  assert.deepEqual(one, {
    title: 'Rafael espera seu preço',
    detail: 'Tela do iPhone 12, há 2 h',
    action: 'Colocar preço',
  });
  assert.equal(
    needCopy({ id: 'quotes_waiting', count: 4, tab: 'orcamentos', since }).title,
    '4 orçamentos esperando seu preço',
  );
  assert.equal(ago(new Date(now - 10_000).toISOString(), now), 'agora');
  assert.equal(ago(new Date(now - 26 * 3_600_000).toISOString(), now), 'há 1 dia');
});

test('Responder à dúvida da IA na janela; fora do prazo, abre a conversa', (t) => {
  const view = screen(t);
  const need: HomeNeed = {
    id: 'owner_question',
    count: 1,
    tab: 'conversas',
    questionId: 'q1',
    who: 'Júlia',
    about: 'Vocês atendem convênio?',
    conversation: { id: 'c1', channel: 'whatsapp' },
  };
  const answer = { need, draft: '', sending: false, error: '', expired: false };
  view.draw(sample({ needs: [need] }), { answer });
  const submit = () => view.find('#homeAnswerDialog button[type="submit"]') as HTMLButtonElement;
  assert.match(
    view.find('#homeAnswerDialog').textContent!,
    /Júlia perguntouVocês atendem convênio\?/,
  );
  assert.equal(submit().disabled, true, 'sem texto não envia');
  view.draw(sample({ needs: [need] }), {
    answer: { ...answer, draft: 'Sim', error: 'Não consegui enviar agora.' },
  });
  assert.equal(submit().disabled, false);
  assert.match(view.find('#homeAnswerDialog [role="alert"]').textContent!, /Não consegui/);
  view.draw(sample(), { answer: { ...answer, expired: true } });
  assert.equal(view.all('#homeAnswerDialog textarea').length, 0);
  view.all('#homeAnswerDialog button').at(-1)!.click();
  assert.deepEqual(view.events, [['conversation', 'c1']]);
});

test('Sem dados: carregando e, no erro, um jeito de tentar de novo', (t) => {
  const view = screen(t);
  view.draw(null, { loading: true });
  assert.match(view.text(), /Carregando/);
  view.draw(null, { error: 'Não consegui abrir o Início agora.' });
  view.find('[data-home-status] button').click();
  assert.deepEqual(view.events, [['retry']]);
});

test('Quem só acompanha vê o dia e os gráficos, sem nada que peça ação', (t) => {
  const view = screen(t);
  view.draw(sample(), { viewOnly: true });
  assert.ok(view.find('[data-home-chart="ai_conversations"]'));
  assert.match(view.text(), /12 fora do seu horário/);
  assert.equal(view.all('[data-home-needs], button').length, 0);
});
