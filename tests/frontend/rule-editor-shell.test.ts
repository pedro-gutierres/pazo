import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  createRuleEditorRefs,
  RuleEditorScreen,
  type RuleEditorScreenActions,
  type RuleEditorScreenState,
} from '../../src/client/rules/rule-editor-screen';
import {
  EditorFooter,
  EditorHeader,
  type EditorSection,
  type EditorShellState,
  ObjectivePicker,
  RuleTabs,
} from '../../src/client/rules/rule-editor-shell';
import { preactDom } from '../helpers/preact-dom';

const base: EditorShellState = {
  step: 1,
  editing: false,
  name: '',
  section: 'ruleConfig',
  showReplies: true,
  writing: false,
  error: '',
  pickerKey: 0,
};

function setup(component: typeof EditorHeader, state: Partial<EditorShellState> = {}) {
  const calls: string[] = [];
  const actions = {
    onSection: (section: EditorSection) => calls.push(section),
    onCancelObjective: () => calls.push('cancel-objective'),
    onBack: () => calls.push('back'),
    onCancel: () => calls.push('cancel'),
    onChangeObjective: () => calls.push('change'),
    onSimulate: () => calls.push('simulate'),
    onDelete: () => calls.push('delete'),
  };
  const dom = preactDom();
  render(h(component, { state: { ...base, ...state }, actions }), dom.container);
  const byId = (id: string) => dom.document.getElementById(id) as unknown as HTMLElement;
  return { ...dom, calls, byId };
}

test('Cabeçalho do editor mostra o passo só ao criar e o excluir só ao editar', () => {
  const creating = setup(EditorHeader, { step: 1 });
  try {
    assert.equal(creating.byId('ruleStep').textContent, 'Passo 1 de 2');
    assert.equal(creating.byId('ruleEditorHeading').textContent, 'Escolha o objetivo da regra');
    assert.equal(creating.byId('deleteRule').hidden, true);
  } finally {
    creating.cleanup();
  }
  const editing = setup(EditorHeader, { step: 2, editing: true, name: 'Implantes' });
  try {
    assert.equal(editing.byId('ruleStep').hidden, true);
    assert.equal(editing.byId('ruleEditorHeading').textContent, 'Implantes');
    assert.equal(editing.byId('deleteRule').hidden, false);
    editing.byId('deleteRule').click();
    assert.deepEqual(editing.calls, ['delete']);
  } finally {
    editing.cleanup();
  }
});

test('Seletor de objetivo marca o objetivo atual e adapta os botões à edição', () => {
  const dom = setup(ObjectivePicker, { editing: true, objective: 'sell_link' });
  try {
    const radios = [...dom.container.querySelectorAll<HTMLInputElement>('input[name="objective"]')];
    assert.equal(radios.length, 4);
    assert.deepEqual(
      radios.filter((radio) => radio.checked).map((radio) => radio.value),
      ['sell_link'],
    );
    const row = radios[2].closest('.pazo-rule-objective')!;
    assert.equal(row.querySelector('strong')!.textContent, 'Vender produto');
    assert.match(
      row.querySelector('[data-rule-objective-help="sell_link"]')!.getAttribute('data-pazo-help')!,
      /envia o link ou as instruções de pagamento/,
    );
    assert.equal(dom.byId('cancelRuleObjective').textContent, 'Voltar');
    assert.equal(dom.byId('continueRuleObjective').textContent, 'Aplicar objetivo');
    assert.equal(dom.byId('continueRuleObjective').getAttribute('type'), 'submit');
  } finally {
    dom.cleanup();
  }
});

test('Abas escondem dúvidas e objeções no suporte e navegam pelo teclado', () => {
  const dom = setup(RuleTabs, { showReplies: false, section: 'ruleBehavior' });
  try {
    assert.equal(dom.byId('ruleRepliesTab').hidden, true);
    assert.equal(dom.byId('ruleBehaviorTab').getAttribute('aria-selected'), 'true');
    assert.equal(dom.byId('ruleConfigTab').getAttribute('tabindex'), '-1');
    const key = (id: string, keyName: string) =>
      dom.byId(id).dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: keyName,
          bubbles: true,
        }) as unknown as Event,
      );
    key('ruleBehaviorTab', 'ArrowLeft');
    key('ruleBehaviorTab', 'End');
    key('ruleBehaviorTab', 'ArrowRight');
    dom.byId('ruleKnowledgeTab').click();
    assert.deepEqual(dom.calls, ['ruleConfig', 'ruleKnowledge', 'ruleKnowledge', 'ruleKnowledge']);
  } finally {
    dom.cleanup();
  }
});

test('Rodapé do editor mostra o erro e trava o salvar durante a gravação', () => {
  const dom = setup(EditorFooter, { editing: true, writing: true, error: 'A regra mudou.' });
  try {
    assert.equal(dom.byId('ruleEditorError').textContent, 'A regra mudou.');
    assert.equal(dom.byId('ruleEditorError').hidden, false);
    assert.equal(dom.byId('ruleBack').hidden, true);
    assert.equal(dom.byId('saveRule').textContent, 'Salvar alterações');
    assert.equal((dom.byId('saveRule') as HTMLButtonElement).disabled, true);
    dom.byId('simulateDraftRule').click();
    dom.byId('cancelRuleDetails').click();
    assert.deepEqual(dom.calls, ['simulate', 'cancel']);
  } finally {
    dom.cleanup();
  }
});

test('Seletor de objetivo destaca o que combina com o que o negócio oferece', () => {
  const dom = setup(ObjectivePicker, { recommended: ['schedule_service', 'sell_link'] });
  try {
    const marked = Array.from(
      dom.container.querySelectorAll('[data-rule-objective-recommended]'),
      (badge) => badge.closest('.pazo-rule-objective')!.querySelector('input')!.value,
    );
    assert.deepEqual(marked, ['schedule_service', 'sell_link']);
    assert.match(
      dom.container.querySelector('[data-rule-objective-recommended]')!.textContent!,
      /Combina com o seu negócio/,
    );
  } finally {
    dom.cleanup();
  }
  const none = setup(ObjectivePicker);
  try {
    assert.equal(none.container.querySelector('[data-rule-objective-recommended]'), null);
  } finally {
    none.cleanup();
  }
});

test('Editor unificado alterna passos, abas e popula referências sem buscas no DOM', () => {
  const dom = preactDom();
  const refs = createRuleEditorRefs();
  const calls: string[] = [];
  const actions: RuleEditorScreenActions = {
    shell: {
      onSection: (section) => calls.push(`section:${section}`),
      onCancelObjective: () => calls.push('cancel-objective'),
      onBack: () => calls.push('back'),
      onCancel: () => calls.push('cancel'),
      onChangeObjective: () => calls.push('change'),
      onSimulate: () => calls.push('simulate'),
      onDelete: () => calls.push('delete'),
    },
    config: {
      onCondition: () => calls.push('condition'),
      onChoice: () => calls.push('choice'),
      onMove: () => calls.push('move'),
      onCreateItem: () => calls.push('create'),
      onMode: () => calls.push('mode'),
      onDigits: () => calls.push('digits'),
      onService: () => calls.push('service'),
      onClosers: () => calls.push('closers'),
      onRefreshMeeting: () => calls.push('refresh'),
    },
    behavior: {
      onFallback: () => calls.push('fallback'),
    },
    onObjectiveSubmit: () => calls.push('objective-submit'),
    onDetailsSubmit: () => calls.push('details-submit'),
    onDetailsDirty: () => calls.push('dirty'),
    onBehaviorInput: () => calls.push('behavior-input'),
  };
  const baseState: RuleEditorScreenState = {
    shell: { ...base, step: 1 },
    identity: { editing: false },
    configVisible: false,
    configVersion: 1,
    config: {
      teamCopy: 'neutral',
      condition: 'paid',
      catalog: { status: 'ready', message: '', choices: [], canCreate: false },
      guidance: {},
      checked: [],
      order: [],
      mode: '',
      optionalPhone: false,
      meeting: {
        loading: false,
        loaded: false,
        hint: '',
        services: [],
        serviceId: '',
        professionals: [],
        closers: [],
        solo: false,
      },
      soloWorkspace: false,
    },
    repliesVisible: false,
    behavior: { onlyFreeServices: false, fallback: 'aguardar_especialista' },
    knowledge: null,
  };
  const draw = (next: Partial<RuleEditorScreenState>) =>
    render(
      h(RuleEditorScreen, {
        state: { ...baseState, ...next },
        actions,
        refs,
      }),
      dom.container,
    );
  try {
    draw({});
    assert.equal(refs.objectiveForm?.id, 'ruleObjectiveForm');
    assert.equal(refs.detailsForm?.id, 'ruleDetailsForm');
    assert.equal(refs.objectiveForm?.hidden, false);
    assert.equal(refs.detailsForm?.hidden, true);
    assert.equal(refs.nameInput?.id, 'ruleName');
    assert.equal(refs.header.heading?.id, 'ruleEditorHeading');
    assert.equal(refs.header.deleteButton?.id, 'deleteRule');
    assert.equal(refs.footer.error?.id, 'ruleEditorError');
    refs.objectiveForm!.dispatchEvent(
      new dom.window.Event('submit', { cancelable: true }) as unknown as Event,
    );
    draw({
      shell: { ...base, step: 2, editing: true, name: 'Consulta', section: 'ruleKnowledge' },
      identity: { objective: 'schedule_service', editing: true },
      configVisible: true,
      repliesVisible: true,
      knowledge: {
        offers: { kind: 'note', text: 'Resumo de ofertas' },
        behavior: [{ label: 'Tom de voz', value: 'Adaptativo ao cliente' }],
        channels: [],
      },
    });
    assert.equal(refs.objectiveForm?.hidden, true);
    assert.equal(refs.detailsForm?.hidden, false);
    assert.equal(dom.document.getElementById('ruleConfig')!.hidden, true);
    assert.equal(dom.document.getElementById('ruleKnowledge')!.hidden, false);
    assert.match(dom.document.getElementById('ruleKnowledge')!.textContent!, /Resumo de ofertas/);
    refs.detailsForm!.dispatchEvent(
      new dom.window.Event('submit', { cancelable: true }) as unknown as Event,
    );
    assert.deepEqual(calls, ['objective-submit', 'details-submit']);
  } finally {
    dom.cleanup();
  }
});
