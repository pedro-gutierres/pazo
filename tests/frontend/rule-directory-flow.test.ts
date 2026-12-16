import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, workspaceAccess } from '../helpers/panel-dom';
import { inboxHtml } from '../../src/views/inbox';
import { handoffRule, serviceRule, triageRule } from '../helpers/rule-fixtures';
import { panelModule } from '../helpers/panel-scripts';

test('Criação pelo catálogo abre em Funis e salva sem vínculo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/business.js',
    'public/js/inbox/rules.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'test',
    });
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess();
    panelModule(window, 'core/state').currentAccess.value = workspace;
    let rules: any[] = [];
    const writes: { path: string; method: string; body: any }[] = [];
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
      if (path === '/api/catalog')
        return window.Response.json({
          items: [
            {
              id: 'avaliacao',
              name: 'Avaliação',
              kind: 'service',
              pricing: 'free',
              duration: '30 min',
              eligible: true,
            },
          ],
        });
      if (init?.method) {
        const body = JSON.parse(String(init.body));
        writes.push({ path, method: init.method, body });
        const rule = { ...body, id: 'novo', kind: 'booking', channels: [] };
        rules = [rule];
        return window.Response.json({ rule }, { status: 201 });
      }
      return window.Response.json(path === '/api/rules' ? { rules } : { config: {} });
    }) as any;

    const field = (id: string) => window.document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const setTimeout = window.setTimeout.bind(window);
    let dismissToast: () => void;
    window.setTimeout = ((task: () => void, delay: number) => {
      if (delay !== 3000) return setTimeout(task, delay);
      dismissToast = task;
      return 0;
    }) as typeof window.setTimeout;
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const directory = field('ruleDirectory');
    assert.equal(directory.getAttribute('aria-labelledby'), 'ruleDirectoryHeading');
    assert.equal(directory.querySelector('h2')?.textContent, 'Regras');
    assert.ok(directory.querySelector('header')?.contains(field('createRule')));
    assert.ok(directory.contains(field('ruleStatus')));
    assert.ok(directory.contains(field('ruleList')));
    assert.ok(directory.classList.contains('font-pz'));
    assert.equal(directory.nextElementSibling?.id, 'attendanceSimulation');
    assert.equal(field('ruleList').hidden, true);
    assert.equal(
      field('ruleStatus').textContent,
      'Nenhuma regra ainda. Crie a primeira para dizer à IA o que fazer nas conversas (agendar, vender, qualificar ou dar suporte). Dá para testar no simulador antes de usar com clientes.',
    );
    click('createRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#atendimento');
    assert.equal(field('ruleStep').textContent, 'Passo 1 de 2');
    const objective = field('ruleObjectiveForm').querySelector(
      'input[value="booking"]',
    ) as HTMLInputElement;
    objective.checked = true;
    click('continueRuleObjective');
    assert.equal(field('ruleStep').textContent, 'Passo 2 de 2');
    assert.equal(field('saveRule').textContent, 'Criar regra');
    const pricing = field('ruleServicePricing') as HTMLSelectElement;
    pricing.value = 'free';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    field('ruleConfig').querySelector<HTMLInputElement>('[data-catalog-choice]')!.checked = true;
    const name = field('ruleDetailsForm').querySelector('[name="name"]') as HTMLInputElement;
    name.value = 'Avaliação gratuita';
    const behavior = field('ruleBehavior');
    assert.equal(behavior.hidden, true);
    click('ruleBehaviorTab');
    assert.equal(behavior.hidden, false);
    (behavior.querySelector('[name="tone"]') as HTMLSelectElement).value = 'tecnico';
    (behavior.querySelector('[name="response_delay_seconds"]') as HTMLInputElement).value = '0';
    (behavior.querySelector('[name="emoji_style"]') as HTMLTextAreaElement).value =
      'Use poucos emojis.';
    assert.equal(
      (behavior.querySelector('[data-pricing-behavior-field]') as HTMLElement).hidden,
      true,
    );
    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#atendimento');
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleStatus').hidden, true);
    assert.equal(field('toastMsg').textContent, 'Criação da regra concluída');
    assert.equal(field('toastNotification').classList.contains('opacity-0'), false);
    assert.ok(dismissToast);
    dismissToast();
    assert.equal(field('toastNotification').classList.contains('opacity-0'), true);
    assert.equal(field('ruleList').querySelector('button')!.textContent, 'Avaliação gratuita');
    assert.equal(
      field('simulationRuleSelect').querySelector('option[value="novo"]')!.textContent,
      'Avaliação gratuita',
    );
    assert.equal((field('channelRule') as HTMLSelectElement).value, '');
    assert.equal((field('channelRule-instagram') as HTMLSelectElement).value, '');

    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], {
      path: '/api/rules',
      method: 'POST',
      body: {
        name: 'Avaliação gratuita',
        steps: { service_ids: ['avaliacao'], objections: [], faq_items: [] },
        behavior: {
          tone: 'tecnico',
          response_delay_seconds: 0,
          emoji_style: 'Use poucos emojis.',
          unfilled_fallback: 'aguardar_especialista',
        },
      },
    });
  } finally {
    await window.happyDOM.close();
  }
});

test('Lista de funis mostra objetivos e canais e abre direto na edição', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const rule = {
      ...handoffRule,
      kind: 'qualification',
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      behavior: {
        price_strategy: 'avaliacao',
        unfilled_fallback: 'contato_suporte',
        handoff_phone: '11912345678',
      },
      channels: [
        { channel: 'whatsapp', enabled: false, allow_catalog_actions: false },
        { channel: 'instagram', enabled: true, allow_catalog_actions: true },
      ],
    };
    const records = [
      { ...serviceRule, kind: 'booking', id: 'particular', name: 'Particular', channels: [] },
      rule,
      { ...triageRule, kind: 'support', id: 'suporte', name: 'Ágil', channels: [] },
    ];
    const writes: any[] = [];
    const deletions: any[] = [];
    let refuseSave = true;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess();
    panelModule(window, 'core/state').currentAccess.value = workspace;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
      if (init?.method === 'DELETE') {
        const body = JSON.parse(String(init.body));
        deletions.push(body);
        if (!body.confirmation) {
          return window.Response.json(
            {
              code: 'RULE_DELETE_CONFIRMATION',
              confirmation: 'delete-token',
              channels: rule.channels,
            },
            { status: 409 },
          );
        }
        records.splice(records.indexOf(rule), 1);
        return window.Response.json({ success: true });
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (refuseSave)
          return window.Response.json(
            { error: 'A regra mudou. Atualize os dados.' },
            { status: 409 },
          );
        if (!body.confirmation) {
          return window.Response.json(
            {
              code: 'RULE_CONFIRMATION',
              confirmation: 'token',
              impact: [{ channel: 'instagram', pauses: true }],
            },
            { status: 409 },
          );
        }
        return window.Response.json({ rule: { ...rule, ...body } });
      }
      return window.Response.json(path === '/api/rules' ? { rules: records } : { rule });
    }) as any;
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const cards = [...field('ruleList').querySelectorAll<HTMLElement>('[data-rule-card]')];
    assert.deepEqual(
      cards.map((card) => card.querySelector('[data-rule-id]')!.textContent),
      ['Ágil', 'Implantes', 'Particular'],
    );
    assert.ok(cards[1].textContent!.startsWith('Qualificar e encaminhar'));
    const channelLines = [...cards[1].querySelectorAll<HTMLElement>('[data-rule-channel]')];
    assert.deepEqual(
      channelLines.map((line) => line.textContent),
      ['WhatsAppIA desligada', 'InstagramIA ligadaVende fora da regra'],
    );
    assert.equal(cards[1].querySelector('svg')!.getAttribute('aria-hidden'), 'true');
    assert.equal(cards[2].querySelector('[data-rule-channel]'), null);
    assert.ok(cards[2].textContent!.includes('Sem canal vinculado'));
    assert.match(
      cards[1].querySelector('[data-rule-updated]')!.textContent!,
      /^Editada em \d{2}\/\d{2}\/\d{4}/,
    );
    assert.equal(field('ruleList').textContent!.includes('Excluir'), false);
    cards[1].querySelector<HTMLButtonElement>('[data-rule-id]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditorHeading').textContent, 'Implantes');
    assert.equal(field('ruleObjectiveForm').hidden, true);
    assert.equal(field('ruleConfig').hidden, false);
    assert.equal(field('ruleBehavior').hidden, true);
    assert.equal(field('deleteRule').hidden, false);
    assert.equal(field('saveRule').textContent, 'Salvar alterações');
    click('ruleBehaviorTab');
    const pricingCard = field('ruleBehavior').querySelector<HTMLElement>(
      '[data-pricing-handoff-card]',
    )!;
    assert.equal(pricingCard.hidden, true);
    assert.equal(
      pricingCard.querySelector<HTMLInputElement>('[name="handoff_phone"]')!.disabled,
      true,
    );

    click('ruleConfigTab');
    field('ruleConfigTab').focus();
    field('ruleConfigTab').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    assert.equal(field('ruleReplies').hidden, false);
    assert.equal(document.activeElement, field('ruleRepliesTab'));
    field('ruleReplies').querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    const question = field('ruleReplies').querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="question"]',
    )!;
    const answer = field('ruleReplies').querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="answer"]',
    )!;
    question.value = 'Qual é o prazo?';
    question.dispatchEvent(new window.Event('input', { bubbles: true }));
    click('ruleConfigTab');
    click('saveRule');
    assert.equal(field('ruleReplies').hidden, false);
    assert.equal(document.activeElement, answer);
    assert.equal(writes.length, 0);
    assert.equal(question.value, 'Qual é o prazo?');
    answer.value = 'Dois dias.';
    answer.dispatchEvent(new window.Event('input', { bubbles: true }));
    click('cancelRuleDetails');
    assert.match(field('pazoConfirmDialog').textContent!, /Descartar alterações/);
    field('pazoConfirmDialog').dispatchEvent(new window.Event('cancel', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditor').hidden, false);

    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditor').hidden, false);
    assert.equal(field('ruleEditorError').textContent, 'A regra mudou. Atualize os dados.');
    assert.equal(answer.value, 'Dois dias.');
    refuseSave = false;
    const setTimeout = window.setTimeout.bind(window);
    let dismissToast: () => void;
    window.setTimeout = ((task: () => void, delay: number) => {
      if (delay !== 3000) return setTimeout(task, delay);
      dismissToast = task;
      return 0;
    }) as typeof window.setTimeout;
    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('pazoConfirmDialog').textContent!, /Instagram · A IA será pausada/);
    const confirm = [...field('pazoConfirmDialog').querySelectorAll('button')].find(
      (button) => button.textContent === 'Aplicar mudança',
    )!;
    confirm.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes.length, 3);
    assert.equal(writes[2].confirmation, 'token');
    assert.deepEqual(writes[2].steps.faq_items, [
      { question: 'Qual é o prazo?', answer: 'Dois dias.' },
    ]);
    assert.deepEqual(writes[2].behavior, rule.behavior);
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleStatus').hidden, true);
    assert.equal(field('toastMsg').textContent, 'Edição da regra concluída');
    assert.equal(field('toastNotification').classList.contains('opacity-0'), false);
    dismissToast();
    assert.equal(field('toastNotification').classList.contains('opacity-0'), true);

    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="implantes"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    click('deleteRule');
    assert.match(field('pazoConfirmDialog').textContent!, /WhatsApp e Instagram/);
    assert.deepEqual(deletions, []);
    [...field('pazoConfirmDialog').querySelectorAll('button')]
      .find((button) => button.textContent === 'Excluir regra')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(deletions, [
      { updated_at: '1' },
      { updated_at: '1', confirmation: 'delete-token' },
    ]);
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleList').querySelector('[data-rule-id="implantes"]'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Duplicar regra abre o editor pré-preenchido como nova regra', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const rule = {
      ...handoffRule,
      kind: 'qualification',
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      steps: { ...handoffRule.steps, whatsapp_phone: '11912345678' },
      channels: [],
    };
    let created: any;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        created = JSON.parse(String(init.body));
        return window.Response.json({ rule: { ...created, id: 'copia' } }, { status: 201 });
      }
      if (path === '/api/rules/implantes') return window.Response.json({ rule });
      return window.Response.json({ rules: [rule] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    field('ruleList')
      .querySelector<HTMLButtonElement>('[data-duplicate-rule-id="implantes"]')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditorHeading').textContent, 'Configure a regra');
    assert.equal(field('ruleStep').textContent, 'Passo 2 de 2');
    assert.equal(field('ruleObjectiveForm').hidden, true);
    assert.equal(field('deleteRule').hidden, true);
    assert.equal(field('saveRule').textContent, 'Criar regra');
    assert.equal(
      field('ruleIdentity').querySelector<HTMLInputElement>('[name="name"]')!.value,
      'Cópia de Implantes',
    );
    field('ruleDetailsForm').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.ok(Array.isArray(created.steps.qualification_questions));
    assert.equal(created.name, 'Cópia de Implantes');
    assert.equal('updated_at' in created, false);
    assert.equal(created.steps.attendance_mode, 'chat');
    assert.equal(created.steps.whatsapp_phone, '11912345678');
    assert.deepEqual(created.steps.qualification_questions, ['Qual é sua meta?']);
  } finally {
    await window.happyDOM.close();
  }
});

test('Painel "O que a IA sabe" resume ofertas, políticas e o acesso fora da regra', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const rule = {
      ...handoffRule,
      kind: 'qualification',
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      steps: { ...handoffRule.steps, whatsapp_phone: '11912345678' },
      behavior: { tone: 'acolhedor', unfilled_fallback: 'contato_suporte' },
      channels: [
        { channel: 'whatsapp', enabled: true, allow_catalog_actions: true },
        { channel: 'instagram', enabled: true, allow_catalog_actions: false },
      ],
    };
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string) =>
      window.Response.json(path === '/api/rules' ? { rules: [rule] } : { rule })) as any;
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="implantes"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    (field('ruleKnowledgeTab') as HTMLButtonElement).click();
    const panel = field('ruleKnowledge');
    assert.equal(panel.hidden, false);
    assert.equal(field('ruleConfig').hidden, true);
    const text = panel.textContent!;
    assert.match(text, /Encaminhamento:/);
    assert.match(text, /11912345678/);
    assert.match(text, /Tom de voz: Acolhedor e gentil/);
    assert.match(text, /WhatsApp: pode vender e agendar itens do catálogo fora desta regra/);
    assert.match(text, /Instagram: só responde dúvidas/);
  } finally {
    await window.happyDOM.close();
  }
});
