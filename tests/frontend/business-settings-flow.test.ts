import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dom, watchToasts } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import { workspaceSettingsMissing } from '../../src/account/business-rules-contract';
import { ruleObjectiveSummary } from '../../src/rules/contract';
import { panelModule } from '../helpers/panel-scripts';

test('business fields, attendance base, offers and WhatsApp instructions live in their respective pages', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const business = window.document.getElementById('viewWorkspaceSettings')!;
    const offers = window.document.getElementById('viewOffers')!;
    const funnels = window.document.getElementById('viewAttendance')!;
    // A página nasce só com o ponto de montagem; o formulário é desenhado pelo Preact.
    assert.ok(business.querySelector('#businessSettingsRoot'));
    assert.equal(business.querySelector('form'), null);
    assert.ok(offers.querySelector('#catalogRoot'));
    assert.equal(business.querySelector('#generalServicesList'), null);
    assert.equal(business.querySelector('#addBusinessOffer'), null);
    assert.equal(business.querySelector('#cfgInitEvalDuration'), null);
    assert.ok(funnels.querySelector('#ruleEditorRoot'));
    // A Ativação também nasce só com o ponto de montagem; os cartões são conferidos em
    // activation-screen.test.ts.
    assert.ok(window.document.getElementById('activationRoot'));
    assert.equal(window.document.getElementById('channelRule'), null);
    assert.equal(business.querySelector('[data-playbook-list]'), null);
    assert.ok(funnels.querySelector('#ruleDirectory[aria-labelledby="ruleDirectoryHeading"]'));
    assert.equal(business.querySelector('#cfgTone'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Configurações usam Pessoas e Catálogo e salvam os detalhes num só pedido', async () => {
  const saved: any[] = [];
  const okJson = (payload: unknown) =>
    ({ ok: true, status: 200, json: async () => payload }) as any;
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/business.js',
    'public/js/inbox/settings.js',
  ]);
  const toasts: string[] = [];
  watchToasts(window, (message) => toasts.push(message));
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      saved.push(body);
      return okJson({
        success: true,
        config: {
          business_name: 'Consultoria Nova',
          team_structure: 'solo',
          offerings: ['online_services'],
          address: 'Rua guardada, 10',
          ...body,
        },
      });
    }
    if (url === '/api/business/config')
      return okJson({
        config: {
          business_name: 'Consultoria Nova',
          team_structure: 'solo',
          offerings: ['online_services'],
          address: 'Rua guardada, 10',
        },
      });
    if (url === '/api/workspace/settings')
      return okJson({
        workspace: {
          id: 'ws-1',
          slug: 'ws-1',
          name: 'Consultoria Nova',
          active_professionals_count: 1,
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
        },
      });
    if (url === '/api/onboarding') {
      const channel = {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true },
        blockers: [],
      };
      return okJson({
        access: {
          can_prepare: true,
          can_read_history: true,
          can_operate: false,
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: true },
          readiness: { training: true },
          channels: { whatsapp: channel, instagram: channel },
        },
      });
    }
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    await panelModule(window, 'business/business-page').loadBusinessConfig();
    await panelModule(window, 'business/settings-page').loadWorkspaceSettingsView();
    const doc = window.document;
    const root = doc.getElementById('businessSettingsRoot')!;
    const byId = (id: string) => doc.getElementById(id) as any;
    const choose = (name: string, value: string) => {
      const input = root.querySelector(`input[name="${name}"][value="${value}"]`) as any;
      assert.ok(input, `${name}=${value}`);
      input.click();
    };
    const type = (id: string, value: string) => {
      byId(id).value = value;
      byId(id).dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const status = () => byId('businessSaveStatus').textContent;

    assert.equal(byId('wsEditName').value, 'Consultoria Nova');
    for (const id of ['wsStepTeam', 'wsStepOfferings', 'wsStepInPerson', 'wsStepDelivery'])
      assert.equal(byId(id), null, id);
    assert.ok(byId('cfgSoloName'));
    assert.ok(byId('cfgOnlineServiceDetails'));
    assert.equal(byId('cfgAddress').value, 'Rua guardada, 10');

    // Saúde vem do ramo: a tela não pergunta mais, e negócio sem ramo não tem seções do ramo.
    assert.equal(byId('wsStepHealth'), null);
    assert.equal(root.querySelector('[data-niche-section]'), null);

    // Horários definidos mostram a grade e o almoço só aparece quando marcado.
    choose('wsHoursMode', 'scheduled');
    assert.equal(root.querySelectorAll('[data-training-day]').length, 7);
    assert.equal(byId('soloBreakFields'), null);
    byId('cfgSoloBreakEnabled').click();
    assert.ok(byId('soloBreakFields'));
    byId('cfgSoloBreakEnabled').click();
    choose('wsHoursMode', 'always');
    assert.ok(byId('wsHoursAlwaysWarning'));
    assert.equal(root.querySelectorAll('[data-training-day]').length, 0);

    // Salvar sem o essencial aponta o que falta e não envia nada.
    await panelModule(window, 'business/business-page').saveBusinessConfig();
    assert.equal(saved.length, 0);
    assert.match(status(), /falta informar seu nome/);

    choose('wsSoloIdentityMode', 'brand');
    type('wsEditName', 'Workspace Principal');
    type('cfgSoloName', 'Dra. Clara');
    type('cfgBusinessName', 'Estúdio Clara');
    type('cfgBusinessDescription', 'Psicoterapia online para adultos.');
    type('cfgOnlineServiceDetails', 'Atendimento para todo o Brasil via Google Meet.');
    assert.match(status(), /Há alterações ainda não salvas/);
    root
      .querySelector('form')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    for (let tick = 0; tick < 50 && !toasts.includes('Tudo pronto por aqui.'); tick++)
      await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(saved.length, 1);
    const payload = saved[0];
    assert.equal(payload.workspace_name, 'Workspace Principal');
    assert.equal(Object.hasOwn(payload, 'health'), false);
    assert.equal(payload.business_name, 'Estúdio Clara');
    assert.equal(payload.business_description, 'Psicoterapia online para adultos.');
    assert.equal(payload.solo_identity_mode, 'brand');
    assert.equal(payload.hours_mode, 'always');
    assert.equal(payload.solo_profile_name, 'Dra. Clara');
    assert.equal(payload.online_service_details, 'Atendimento para todo o Brasil via Google Meet.');
    assert.equal(payload.address, 'Rua guardada, 10');
    for (const hidden of [
      'offerings',
      'team_structure',
      'schedule_days',
      'in_person_location',
      'product_delivery',
    ])
      assert.equal(Object.hasOwn(payload, hidden), false, `não sobrescreve ${hidden} escondido`);
    assert.deepEqual(toasts, ['Tudo pronto por aqui.']);
    assert.match(status(), /Tudo certo por aqui/);
  } finally {
    await window.happyDOM.close();
  }
});

test('workspaceSettingsMissing pede dados obrigatórios do perfil sem exigir descrição opcional', () => {
  assert.deepEqual(workspaceSettingsMissing({ business_name: '' }), ['Nome do negócio']);

  const onlineSolo = {
    business_name: 'Ana Silva',
    business_description: 'Mentoria de carreira.',
    team_structure: 'solo' as const,
    solo_identity_mode: 'personal' as const,
    solo_profile_name: 'Ana Silva',
    offerings: ['online_services' as const],
    hours_mode: 'always' as const,
  };
  assert.deepEqual(workspaceSettingsMissing(onlineSolo), []);
  assert.deepEqual(
    workspaceSettingsMissing({
      ...onlineSolo,
      offerings: ['in_person_services', 'physical_products'],
    }),
    [],
  );

  // Solo com marca e horários definidos pede a marca e a grade.
  assert.deepEqual(
    workspaceSettingsMissing({
      ...onlineSolo,
      business_name: '',
      solo_identity_mode: 'brand',
      hours_mode: 'scheduled',
    }),
    ['Nome do negócio / marca', 'Seus horários de atendimento'],
  );

  // Equipe: o nome do negócio. Responsável e registro agora são perguntas do ramo.
  assert.deepEqual(
    workspaceSettingsMissing({
      business_name: '',
      business_description: 'Clínica odontológica.',
      team_structure: 'team',
      offerings: ['in_person_services'],
      address: 'Av. Brasil, 200',
    }),
    ['Nome do negócio'],
  );
});

test('Comunicação adaptativa (solo, equipe e neutro) atualiza ajudas de funis, catálogo, atendimento e aviso amarelo em Configurações', async () => {
  assert.match(
    ruleObjectiveSummary('booking', 'solo'),
    /seus horários livres.*com você direto na sua Agenda.*seus horários de atendimento/s,
  );
  assert.doesNotMatch(ruleObjectiveSummary('booking', 'solo'), /equipe|profissional/);
  assert.match(
    ruleObjectiveSummary('booking', 'team'),
    /horários livres da equipe.*profissional que faz o serviço.*Agenda > Profissionais/s,
  );
  assert.match(ruleObjectiveSummary('booking', null), /com você ou com um profissional/);
  assert.match(ruleObjectiveSummary('qualification', 'solo'), /reunião com você\./);
  assert.doesNotMatch(ruleObjectiveSummary('qualification', 'solo'), /equipe/);
  assert.match(ruleObjectiveSummary('sales', 'solo'), /você confirma o pagamento/);
  assert.match(ruleObjectiveSummary('support', 'solo'), /suas Configurações e no seu Catálogo/);
  for (const mode of ['solo', 'team', null] as const)
    for (const key of ['booking', 'qualification', 'sales', 'support'] as const)
      assert.match(
        ruleObjectiveSummary(key, mode),
        /\n\nIdeal para: .+\.\n\nVocê vai precisar: .+\.$/,
      );

  const okJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'ws-adapt',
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
    can_operate: false,
    team_structure: 'solo',
    settings_missing: ['Endereço completo', 'Registro profissional (CRO/CRM)'],
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: true },
    readiness: { training: false, agenda: true, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        requires_agenda: true,
        rule: { id: 'f1', name: 'Qualificar', kind: 'qualification', updated_at: '' },
        readiness: { training: false, agenda: true, whatsapp: false },
        blockers: [],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        requires_agenda: false,
        readiness: { training: false, agenda: true, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.fetch = (async (url: string) => {
    if (url === '/api/catalog') {
      return okJson({
        agenda: true,
        team_structure: 'solo',
        offerings: ['online_services'],
        revision: 'r1',
        professionals: [{ id: 1, name: 'Ana', all_services: true }],
        items: [
          {
            id: 's1',
            kind: 'service',
            modality: 'online',
            name: 'Sessão',
            duration: '50 min',
            pricing: 'paid',
            price: '150',
            note: 'Online',
            eligible: true,
            pending: [],
            professional_ids: [1],
          },
        ],
      });
    }
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();

    // Aviso amarelo no menu lateral listando o que falta
    const warnIcon = doc.getElementById('workspaceSettingsWarningIcon')!;
    const settingsBtn = doc.getElementById('workspaceSettingsIconBtn')!;
    assert.equal(warnIcon.hidden, false);
    assert.match(settingsBtn.title, /Endereço completo.*Registro profissional \(CRO\/CRM\)/);

    // Sem pendências, aviso some (sem checkmark)
    panelModule(window, 'core/state').currentAccess.value.settings_missing = [];
    panelModule(window, 'core/workspace-permissions').syncSettingsWarningBadge();
    assert.equal(warnIcon.hidden, true);
    assert.equal(settingsBtn.title, 'Configurações');

    // Ajudas ? de objetivos de funil e Ativação adaptam para Solo
    const scheduleHelp = doc
      .querySelector('[data-rule-objective-help="booking"]')!
      .getAttribute('data-pazo-help')!;
    assert.match(scheduleHelp, /marca o atendimento com você/);
    assert.doesNotMatch(scheduleHelp, /equipe/);
    const allowCatalogHelp = doc
      .querySelector('[data-allow-catalog-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(allowCatalogHelp, /encaminha para você\./);
    assert.doesNotMatch(allowCatalogHelp, /sua equipe/);
    assert.match(
      doc.querySelector('[data-fallback-option="wait"]')!.textContent!,
      /aguardar o seu retorno/,
    );

    // Ajuda de condição de pagamento no Catálogo de Serviços adapta para Solo
    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createService') as HTMLButtonElement).click();
    const pricingHelpBtn = doc.querySelector('[aria-label="Ajuda sobre condição de pagamento"]');
    assert.match(
      pricingHelpBtn?.getAttribute('data-pazo-help') || '',
      /você pode apresentar um serviço pago/,
    );
    assert.doesNotMatch(pricingHelpBtn?.getAttribute('data-pazo-help') || '', /sua equipe/);

    // Editor da regra adapta ajudas internas para Solo
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualification"]') as any).checked = true;
    (doc.getElementById('continueRuleObjective') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    const roomHelp = doc
      .querySelector('[data-room-link] [data-pazo-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(roomHelp, /só envia este link.*confirmada na agenda/);
    assert.doesNotMatch(roomHelp, /closers/);

    // Trocar para Equipe adapta todos os textos imediatamente
    panelModule(window, 'core/state').currentAccess.value.team_structure = 'team';
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    assert.match(
      doc.querySelector('[data-rule-objective-help="booking"]')!.getAttribute('data-pazo-help')!,
      /horários livres da equipe/,
    );
    assert.match(
      doc.querySelector('[data-allow-catalog-help]')!.getAttribute('data-pazo-help')!,
      /encaminha para a sua equipe\./,
    );
    assert.match(
      doc.querySelector('[data-fallback-option="wait"]')!.textContent!,
      /aguardar um especialista/,
    );

    // CSS mantém indicador amarelo visível mesmo no menu recolhido
    const css = fs.readFileSync('src/styles/panel.css', 'utf8');
    assert.match(css, /\.pz-nav-warning-icon \{[^}]*color: #d97706/);
    assert.match(
      css,
      /\.pz-sidebar-collapsed[\s\S]*?\.pz-nav-warning-icon \{\s*position: absolute;/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Toasts seguem verde = concluído, amarelo = aviso e vermelho = erro, e salvar Configurações sempre usa toast verde', async () => {
  const okJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/business.js',
  ]);
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'ws-toast',
    userSlug: 'ana',
  });
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  panelModule(window, 'core/state').currentAccess.value = {
    preset_id: 'agenda_services_products',
    can_prepare: true,
    can_read_history: true,
    can_operate: false,
    team_structure: 'solo',
    settings_missing: ['Endereço completo'],
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    readiness: { training: false, agenda: false, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: true,
        readiness: { training: false, agenda: false, whatsapp: false },
        blockers: ['bookable_offer'],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: false, agenda: false, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body || '{}'));
      return okJson({ success: true, config: { business_name: 'Ana', ...patch } });
    }
    if (url === '/api/workspace' && init?.method === 'PATCH') return okJson({ success: true });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    const toast = doc.getElementById('toastNotification')!;
    const icon = doc.getElementById('toastIcon')!;

    // Verde = concluído
    panelModule(window, 'core/feedback').showToast('Operação concluída', 'emerald');
    assert.equal(toast.dataset.toastTone, 'success');
    assert.ok(icon.querySelector('svg[data-icon="circle-check"][aria-hidden="true"]'));
    assert.match(icon.className, /is-success/);

    // Amarelo = aviso
    panelModule(window, 'core/feedback').showToast('Revise os horários', 'amber');
    assert.equal(toast.dataset.toastTone, 'warning');
    assert.ok(icon.querySelector('svg[data-icon="alert"][aria-hidden="true"]'));
    assert.match(icon.className, /is-warning/);

    // Vermelho = erro
    panelModule(window, 'core/feedback').showToast('Falha na operação', 'rose');
    assert.equal(toast.dataset.toastTone, 'error');
    assert.ok(icon.querySelector('svg[data-icon="circle-alert"][aria-hidden="true"]'));
    assert.match(icon.className, /is-error/);

    // Salvar Configurações com sucesso dispara toast verde mesmo sem serviços cadastrados no Catálogo
    await panelModule(window, 'business/business-page').loadBusinessConfig();
    const type = (id: string, value: string) => {
      const input = doc.getElementById(id) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    type('wsEditName', 'Workspace Ana');
    type('cfgBusinessName', 'Ana Silva');
    type('cfgBusinessDescription', 'Cursos online de confeitaria.');
    await panelModule(window, 'business/business-page').saveBusinessConfig();
    assert.equal(toast.dataset.toastTone, 'success');
    assert.ok(icon.querySelector('svg[data-icon="circle-check"][aria-hidden="true"]'));
    assert.match(icon.className, /is-success/);
    assert.equal(doc.getElementById('toastMsg')!.textContent, 'Tudo pronto por aqui.');

    const css = fs.readFileSync('src/styles/panel.css', 'utf8');
    assert.match(css, /\.pz-toast-icon\.is-success \{\s*color: #34d399;/);
    assert.match(css, /\.pz-toast-icon\.is-warning \{\s*color: #fbbf24;/);
    assert.match(css, /\.pz-toast-icon\.is-error \{\s*color: #f87171;/);
  } finally {
    await window.happyDOM.close();
  }
});
