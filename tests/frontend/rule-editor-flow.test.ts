import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { inboxHtml } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';

test('Criação agrupa os campos essenciais de cada objetivo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    let saved: any;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/rules' && init?.method === 'POST') {
        saved = JSON.parse(String(init.body));
        return window.Response.json(
          { rule: { ...saved, id: 'suporte', channels: [] } },
          { status: 201 },
        );
      }
      return window.Response.json({ rules: [], items: [] });
    }) as any;
    const objectives = [
      ['booking', ['#ruleServicePricing', '[data-catalog-picker]']],
      [
        'qualification',
        ['[name="attendance_mode"]', '[data-playbook-group="qualification_questions"]'],
      ],
      ['sales', ['[data-catalog-picker]']],
      ['support', ['[data-playbook-group="faq_items"] [data-playbook-field="answer"]']],
    ] as const;
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    for (const [objective, fields] of objectives) {
      click('createRule');
      const option = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
        `input[value="${objective}"]`,
      )!;
      option.checked = true;
      click('continueRuleObjective');
      for (const selector of fields)
        assert.ok(field('ruleConfig').querySelector(selector), selector);
      assert.equal(field('ruleRepliesTab').hidden, objective === 'support');
      const behaviorCard = field('ruleBehavior').querySelector<HTMLElement>(
        '[data-pricing-handoff-card]',
      )!;
      assert.equal(behaviorCard.hidden, objective === 'qualification');
      assert.equal(
        behaviorCard.querySelector('legend')!.textContent,
        objective === 'support' ? 'Encaminhamento' : 'Preços e encaminhamento',
      );
      if (objective === 'booking') {
        assert.equal(
          field('ruleConfig').querySelector(
            '[name="charge_timing"], [name="payment_methods"], [name="price"]',
          ),
          null,
        );
        assert.doesNotMatch(
          field('businessConfiguration').textContent!,
          /Formas de pagamento|Condições de Pagamento/,
        );
        field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!.value = 'Avaliação';
        const pricing = field('ruleServicePricing') as HTMLSelectElement;
        pricing.value = 'free';
        pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
        await window.happyDOM.whenAsyncComplete();
        assert.equal(
          field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!.value,
          'Avaliação',
        );
        assert.equal(field('ruleConfig').querySelector('[name="price"]'), null);
        assert.equal(field('ruleConfig').querySelector('[name="invite_text"]'), null);
        assert.match(field('ruleConfig').textContent!, /Nenhum serviço desse tipo no catálogo/);
      }
      if (objective === 'support') {
        const optionRow = option.closest('.pz-rule-objective')!;
        assert.equal(optionRow.querySelector('strong')!.textContent, 'Prestar suporte geral');
        assert.equal(optionRow.querySelector('.pz-description'), null);
        assert.match(
          optionRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
          /com base nas Configurações e no Catálogo do negócio/,
        );
        const config = field('ruleConfig');
        const faq = config.querySelector('[data-playbook-group="faq_items"]')!;
        assert.ok(faq.classList.contains('border'));
        faq.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
        const faqRows = faq.querySelectorAll('.pz-rule-playbook-row');
        assert.equal(faqRows.length, 2);
        for (const [index, row] of Array.from(faqRows).entries()) {
          row.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
            `Pergunta ${index + 1}`;
          row.querySelector<HTMLTextAreaElement>('[data-playbook-field="answer"]')!.value =
            `Resposta ${index + 1}`;
        }
        const escalation = config.querySelector<HTMLTextAreaElement>('[name="escalation_rule"]')!;
        const handoff = escalation.closest('section')!;
        assert.ok(handoff.classList.contains('border'));
        assert.equal(handoff.querySelector('h3 [data-pazo-help-hover]'), null);
        assert.match(escalation.placeholder, /reembolso/);
        assert.doesNotMatch(handoff.textContent!, /Quando encaminhar para a equipe/);
        escalation.value = 'Quando o cliente pedir para falar com a equipe.';
        config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Suporte da loja';
        click('ruleBehaviorTab');
        assert.equal(
          behaviorCard.querySelector<HTMLElement>('[data-pricing-behavior-field]')!.hidden,
          true,
        );
        assert.equal(behaviorCard.querySelector('[name="price_strategy"]:not(:disabled)'), null);
        assert.ok(behaviorCard.querySelector('[name="unfilled_fallback"]:not(:disabled)'));
        click('saveRule');
        await window.happyDOM.whenAsyncComplete();
        assert.ok(Array.isArray(saved.steps.faq_items));
        assert.equal(saved.steps.faq_items.length, 2);
        assert.equal(saved.steps.escalation_rule, escalation.value);
        assert.deepEqual(saved.behavior, { unfilled_fallback: 'aguardar_especialista' });
        continue;
      }
      click('cancelRuleDetails');
      [...field('pazoConfirmDialog').querySelectorAll('button')]
        .find((button) => button.textContent === 'Descartar')!
        .click();
      await window.happyDOM.whenAsyncComplete();
    }
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil de venda salva a ordem dos produtos, o estilo de preços e os vínculos do roteiro', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const config = field('ruleConfig');
    const pricing = () =>
      field('ruleBehavior').querySelector<HTMLSelectElement>(
        '[name="price_strategy"]:not(:disabled)',
      )!;
    const items = [
      { id: 'kit', name: 'Kit', kind: 'physical', price: '60', currency: 'BRL', eligible: true },
      { id: 'guia', name: 'Guia', kind: 'digital', price: '20', currency: 'BRL', eligible: true },
    ];
    let saved: any;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = {
          ...JSON.parse(String(init.body)),
          id: 'venda',
          kind: 'sales',
          updated_at: '1',
          channels: [],
        };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/venda') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective =
      field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="sales"]')!;
    const objectiveRow = objective.closest('.pz-rule-objective')!;
    assert.equal(objectiveRow.querySelector('strong')?.textContent, 'Vender produto');
    assert.equal(objectiveRow.querySelector('.pz-description'), null);
    const help = objectiveRow.querySelector<HTMLButtonElement>(
      '[aria-label="Ajuda sobre vender produto"]',
    )!;
    help.click();
    const helpText = document.querySelector('[role="tooltip"]')?.textContent ?? '';
    assert.match(helpText, /envia o link ou as instruções de pagamento/);
    assert.match(helpText, /verificação automática, a própria plataforma confirma o pagamento/);
    assert.match(helpText, /você ou sua equipe confirma o pagamento antes de liberar o produto/);
    assert.match(helpText, /Ideal para: cursos, infoprodutos, produtos físicos\./);
    assert.match(helpText, /Você vai precisar: produtos no Catálogo/);
    help.click();
    objective.checked = true;
    click('continueRuleObjective');
    await settle();
    assert.equal(
      config.querySelector('[data-catalog-picker]')!.closest('section')!.querySelector('h3')!
        .textContent,
      'Quais produtos serão oferecidos?',
    );
    const order = () => config.querySelector<HTMLElement>('[data-catalog-order]')!;
    const preferredIds = () =>
      [...order().querySelectorAll<HTMLButtonElement>('[data-order-move="-1"]')].map(
        (button) => button.dataset.orderId,
      );
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="kit"]')!.click();
    assert.equal(order().hidden, true);
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="guia"]')!.click();
    assert.equal(order().hidden, false);
    assert.deepEqual(preferredIds(), ['kit', 'guia']);
    config
      .querySelector<HTMLButtonElement>('[data-order-id="guia"][data-order-move="-1"]')!
      .click();
    assert.deepEqual(preferredIds(), ['guia', 'kit']);
    config
      .querySelector('[data-catalog-choice][value="guia"]')!
      .closest('li')!
      .querySelector<HTMLTextAreaElement>('[data-catalog-guidance]')!.value =
      'Para quem quer começar.';
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Ofertas de novembro';

    click('ruleRepliesTab');
    const faq = field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!;
    const objections = field('ruleReplies').querySelector('[data-playbook-group="objections"]')!;
    const add = (group: Element) =>
      group.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    const target = (group: Element) =>
      group.querySelector<HTMLSelectElement>('[data-playbook-field="target_id"]')!;
    add(faq);
    add(objections);
    assert.deepEqual(
      [...target(faq).options].map((option) => option.value),
      ['', 'kit', 'guia'],
    );
    assert.equal(target(faq).selectedOptions[0].textContent, 'Geral / Todos');
    target(faq).value = 'guia';
    faq.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
      'Como recebo o guia?';
    faq.querySelector<HTMLTextAreaElement>('[data-playbook-field="answer"]')!.value =
      'O acesso chega por e-mail.';
    target(objections).value = 'kit';
    objections.querySelector<HTMLTextAreaElement>('[data-playbook-field="trigger"]')!.value =
      'Não sei se vou usar tudo.';
    objections.querySelector<HTMLTextAreaElement>('[data-playbook-field="response"]')!.value =
      'O kit pode ser usado por etapas.';
    add(faq);
    faq.querySelectorAll<HTMLSelectElement>('[data-playbook-field="target_id"]')[1].value = 'kit';

    click('ruleBehaviorTab');
    assert.deepEqual(
      [...pricing().options].map((option) => option.value),
      ['direto', 'valor_produto'],
    );
    assert.equal(pricing().value, 'direto');
    pricing().value = 'valor_produto';
    click('saveRule');
    await settle();
    assert.deepEqual(saved.steps.products, [
      { id: 'guia', guidance: 'Para quem quer começar.' },
      { id: 'kit' },
    ]);
    assert.deepEqual(saved.steps.faq_items, [
      { question: 'Como recebo o guia?', answer: 'O acesso chega por e-mail.', target_id: 'guia' },
    ]);
    assert.deepEqual(saved.steps.objections, [
      {
        trigger: 'Não sei se vou usar tudo.',
        response: 'O kit pode ser usado por etapas.',
        target_id: 'kit',
      },
    ]);
    assert.equal(saved.behavior.price_strategy, 'valor_produto');

    const reopen = async () => {
      field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="venda"]')!.click();
      await settle();
    };
    await reopen();
    assert.deepEqual(preferredIds(), ['guia', 'kit']);
    assert.equal(pricing().value, 'valor_produto');
    assert.equal(
      target(field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!).value,
      'guia',
    );
    assert.equal(
      target(field('ruleReplies').querySelector('[data-playbook-group="objections"]')!).value,
      'kit',
    );
    click('cancelRuleDetails');
    await settle();
    saved.behavior.price_strategy = 'avaliacao';
    await reopen();
    assert.equal(pricing().value, 'direto');
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil de reunião salva o serviço, os closers selecionados e a estratégia de horário', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const field = (id: string) => window.document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const config = field('ruleConfig');
    let items: Record<string, unknown>[] = [];
    const writes: any[] = [];
    let professionals: { id: number; name: string; all_services: boolean }[] = [];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/rules' && init?.method === 'POST') {
        const data = JSON.parse(String(init.body));
        writes.push(data);
        return window.Response.json({ rule: { ...data, id: 'criado', channels: [] } });
      }
      return window.Response.json(
        path === '/api/catalog'
          ? { items, professionals, revision: 'catálogo', agenda: true }
          : { rules: [] },
      );
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="qualification"]',
    )!;
    const objectiveRow = objective.closest('.pz-rule-objective')!;
    assert.equal(objectiveRow.querySelector('.pz-description'), null);
    assert.match(
      objectiveRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
      /Se o contato tiver o perfil/,
    );
    objective.checked = true;
    click('continueRuleObjective');
    const mode = config.querySelector<HTMLSelectElement>('[name="attendance_mode"]')!;
    const setMode = (value: string) => {
      mode.value = value;
      mode.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    assert.deepEqual(
      [...mode.options].map((option) => option.value),
      ['', 'chat', 'local_agenda_with_room_link'],
    );
    assert.equal(config.querySelector('[name="handoff_rules"]'), null);
    assert.equal(mode.closest('section')?.querySelector('h3 [data-pazo-help-hover]'), null);
    const questions = config.querySelector('[data-playbook-group="qualification_questions"]')!;
    assert.equal(
      questions.className,
      field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!.className,
    );
    // A lista é obrigatória (o servidor exige uma pergunta): ela já começa com um campo.
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
    const question = questions.querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="question"]',
    )!;
    question.value = 'Qual é sua meta?';
    questions.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 2);
    questions.querySelectorAll<HTMLButtonElement>('[data-playbook-remove]')[1].click();
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
    const phone = config.querySelector<HTMLInputElement>('input[name="whatsapp_phone"]')!;
    const room = config.querySelector<HTMLInputElement>('input[name="room_link"]')!;
    const schedule = config.querySelector<HTMLElement>('[data-meeting-schedule]')!;
    assert.equal(phone.disabled, true);
    assert.equal(room.disabled, true);
    setMode('chat');
    assert.equal(schedule.hidden, true);
    assert.equal(phone.required, true);
    assert.equal(phone.disabled, false);
    assert.equal(room.disabled, true);
    phone.value = '(11) 99999-0000';
    phone.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(phone.value, '11999990000');
    setMode('local_agenda_with_room_link');
    assert.equal(schedule.hidden, false);
    assert.equal(phone.disabled, true);
    assert.equal(room.disabled, false);
    assert.ok(room.closest('[data-room-link]')?.querySelector('label + [data-pazo-help-hover]'));
    await settle();
    const closers = config.querySelector<HTMLDetailsElement>('[data-meeting-closers]')!;
    closers.querySelector('summary')!.click();
    assert.match(
      closers.querySelector('[data-closer-options]')!.textContent!,
      /Não há profissionais disponíveis/,
    );
    assert.equal(config.querySelector('[data-create-meeting-service]'), null);
    assert.equal(config.querySelector('a[href="#agenda"]'), null);
    assert.equal(config.querySelector('[name="outside_hours_instruction"]'), null);
    assert.equal(config.querySelector('[name="duration"]'), null);
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Meu funil';

    professionals = [
      { id: 1, name: 'Ana', all_services: true },
      { id: 2, name: 'Gil', all_services: true },
      { id: 3, name: 'Lia', all_services: false },
    ];
    items = [
      {
        id: 'estrategia',
        kind: 'service',
        name: 'Estratégia',
        duration: '45 min',
        pricing: 'free',
        eligible: true,
        pending: [],
        professional_ids: [1, 2],
      },
    ];
    config.querySelector<HTMLButtonElement>('[data-refresh-professionals]')!.click();
    await settle();
    assert.equal(config.querySelector<HTMLInputElement>('[name="name"]')!.value, 'Meu funil');
    const service = config.querySelector<HTMLSelectElement>('[name="service_id"]')!;
    assert.equal(service.options[1].textContent, 'Estratégia · 45 min');
    service.value = 'estrategia';
    service.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.ok(
      config.querySelector('label[for="ruleMeetingService"] + [aria-label="Ajuda sobre serviço"]'),
    );
    assert.ok(
      closers
        .closest('[data-meeting-closers-field]')
        ?.querySelector('[aria-label="Ajuda sobre quem faz a reunião"]'),
    );
    const choices = [...closers.querySelectorAll<HTMLInputElement>('[name="professional_ids"]')];
    assert.deepEqual(
      choices.map((choice) => choice.value),
      ['1', '2'],
    );
    assert.match(closers.querySelector('summary')!.textContent!, /Selecione quem faz a reunião/);
    for (const choice of choices) choice.click();
    assert.match(closers.querySelector('summary')!.textContent!, /Ana, Gil/);
    const policy = schedule.querySelector<HTMLSelectElement>('select')!;
    assert.deepEqual(
      [...policy.options].map((option) => option.value),
      ['', 'customer_preference', 'earliest_available'],
    );
    policy.value = 'earliest_available';
    room.value = 'https://meet.google.com/abc-defg-hij';
    questions.querySelector<HTMLButtonElement>('[data-playbook-remove]')!.click();
    // Remover a única pergunta deixa um campo vazio no lugar, e a regra não salva sem ela.
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
    click('saveRule');
    assert.equal(writes.length, 0);
    questions.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
      'Qual é sua meta?';
    click('saveRule');
    await settle();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].steps.qualification_questions, ['Qual é sua meta?']);
    assert.equal(writes[0].steps.whatsapp_phone, undefined);
    assert.equal(writes[0].steps.room_link, room.value);
    assert.equal(writes[0].steps.professional_id, undefined);
    assert.deepEqual(writes[0].steps.professional_ids, [1, 2]);
    assert.equal(writes[0].steps.scheduling_policy, 'earliest_available');
    assert.deepEqual(writes[0].behavior, {});
  } finally {
    await window.happyDOM.close();
  }
});

test('Agendar serviço permite selecionar serviços pagos e gratuitos juntos (Os dois) e restaura a condição ao editar', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const items = [
      {
        id: 'limpeza',
        name: 'Limpeza',
        kind: 'service',
        pricing: 'paid',
        price: '120',
        currency: 'BRL',
        duration: '30 min',
        eligible: true,
      },
      {
        id: 'avaliacao',
        name: 'Avaliação',
        kind: 'service',
        pricing: 'free',
        duration: '20 min',
        eligible: true,
      },
    ];
    let saved: any;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = {
          ...JSON.parse(String(init.body)),
          id: 'misto',
          kind: 'booking',
          updated_at: '1',
          channels: [],
        };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/misto') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="booking"]')!.checked =
      true;
    click('continueRuleObjective');
    await settle();
    const pricing = field('ruleServicePricing') as HTMLSelectElement;
    pricing.value = 'both';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await settle();
    const config = field('ruleConfig');
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="limpeza"]')!.click();
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="avaliacao"]')!.click();
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Serviços gerais';
    click('ruleBehaviorTab');
    assert.equal(
      (field('ruleBehavior').querySelector('[data-pricing-behavior-field]') as HTMLElement).hidden,
      false,
    );
    click('saveRule');
    await settle();
    assert.ok(Array.isArray(saved.steps.service_ids));
    assert.deepEqual(saved.steps.service_ids, ['limpeza', 'avaliacao']);

    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="misto"]')!.click();
    await settle();
    assert.equal((field('ruleServicePricing') as HTMLSelectElement).value, 'both');
    const checked = [
      ...field('ruleConfig').querySelectorAll<HTMLInputElement>('[data-catalog-choice]:checked'),
    ].map((el) => el.value);
    assert.deepEqual(checked, ['limpeza', 'avaliacao']);
  } finally {
    await window.happyDOM.close();
  }
});
