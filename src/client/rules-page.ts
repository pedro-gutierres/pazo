import type { SupportedChannel } from '../channels/core/channels';
import {
  type RuleDetail,
  type AttendanceObjective,
  ruleDescriptions,
  ruleTextLimits,
  type RuleChannel,
} from '../rules/contract';
import { channelNames } from '../shared/dashboard-navigation';
import { ruleWorkspace, rulesApi, confirmRuleAction, confirmRuleImpact } from './rules-api';
import { renderCatalogChoices, catalogFieldsState } from './rules/catalog-fields';
import { loadBehavior, readBehavior } from './rules/behavior-form';
import { renderDetails, readDetails } from './rules/details-form';
import { refreshKnowledgePanel } from './rules/knowledge-panel';
import type { FormField } from './form-ui';
import { ruleWebUrl, validRuleName, validateRuleDefinition } from '../rules/validation';
import { refreshMeetingOptions } from './rules/meeting-fields';
import { catalogObjective, readCatalogChoice } from './rules/catalog-selection';
import { list, renderList, showDirectoryStatus, table } from './rules/directory-view';
import {
  detailsForm,
  objectiveForm,
  remove,
  save,
  showError,
  showSection,
  showStep,
  tabs,
} from './rules/editor-view';

export { detailsForm } from './rules/editor-view';

type Entry = {
  ruleId?: string;
  returnChannel?: SupportedChannel;
  createRule?: boolean;
  resumeCatalog?: boolean;
  duplicateRuleId?: string;
};
export type Parts = Record<string, unknown>;
export type ServiceCondition = 'paid' | 'free' | 'both';

export function editableFields(root: HTMLElement) {
  return Array.from(root.querySelectorAll('[name]')) as unknown as (
    | HTMLInputElement
    | HTMLSelectElement
    | HTMLTextAreaElement
  )[];
}

const overview = document.getElementById('ruleOverview');
const editor = document.getElementById('ruleEditor');
export const identity = document.getElementById('ruleIdentity');
export const fields = document.getElementById('ruleDetailsFields');
export const replies = document.getElementById('ruleReplies');
export const repliesTab = document.getElementById('ruleRepliesTab');
export const behaviorFields = document.getElementById('ruleBehavior');
export const pricingHandoffCard = behaviorFields?.querySelector(
  '[data-pricing-handoff-card]',
) as unknown as HTMLElement | null;
export function digitsOnly(event: Event) {
  const input = event.target as unknown as HTMLInputElement;
  const digits = input.value.replace(/\D+/g, '');
  if (input.value !== digits) input.value = digits;
}
behaviorFields
  ?.querySelector('[name="response_delay_seconds"]')
  ?.addEventListener('input', digitsOnly);
const create = document.getElementById('createRule') as HTMLButtonElement;
const nameInput = detailsForm?.querySelector('[name="name"]') as unknown as HTMLInputElement;

export let workspace = '';
let requestVersion = 0;
let editorVersion = 0;
export let existing: RuleDetail | undefined;
let origin: SupportedChannel | undefined;
export let objective: AttendanceObjective | undefined;
export const dirtyRef = { value: false };
let writing = false;

function setStep(step: 1 | 2) {
  showStep(step, existing);
}

async function loadDirectory(focusId?: string) {
  window.setAttendanceSimulationDraft?.();
  const revision = ++requestVersion;
  const activeWorkspace = workspace;
  ++editorVersion;
  editor.hidden = true;
  existing = undefined;
  origin = undefined;
  dirtyRef.value = false;
  overview.hidden = false;
  showDirectoryStatus('Carregando regras…');
  table.hidden = true;
  list.replaceChildren();
  const current = () =>
    requestVersion === revision &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'regras';
  try {
    const result = await rulesApi.list(activeWorkspace);
    if (!current()) return;
    window.refreshRuleOptions?.(result);
    window.refreshSimulationRules?.(result);
    renderList(result);
  } catch (error) {
    if (current()) showDirectoryStatus(error.message);
  }
  if (focusId !== undefined && current()) {
    const opener = (
      Array.from(list.querySelectorAll('[data-rule-id]')) as unknown as HTMLElement[]
    ).find((button) => button.dataset.ruleId === focusId);
    (opener || create).focus();
  }
}

function inEditor(revision: number, activeWorkspace: string) {
  return (
    revision === editorVersion &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'regras'
  );
}

async function openEditor(options: Entry = {}) {
  window.setAttendanceSimulationDraft?.();
  const activeWorkspace = workspace;
  const revision = ++editorVersion;
  ++requestVersion;
  const ruleId = options.ruleId ?? options.duplicateRuleId;
  overview.hidden = false;
  editor.hidden = true;
  if (ruleId) showDirectoryStatus('Carregando regra…');
  try {
    const source = ruleId ? await rulesApi.get(activeWorkspace, ruleId) : undefined;
    if (!inEditor(revision, activeWorkspace)) return;
    const duplicating = Boolean(options.duplicateRuleId && source);
    existing = duplicating ? undefined : source;
    origin = existing ? options.returnChannel : undefined;
    objective = source?.objective_type;
    catalogFieldsState.serviceCondition = 'paid';
    catalogFieldsState.inferServiceCondition = source?.objective_type === 'schedule_service';
    nameInput.value = duplicating
      ? ('Cópia de ' + source.name).slice(0, ruleTextLimits.name)
      : existing?.name || '';
    loadBehavior(source?.behavior);
    if (source) renderDetails(source.steps);
    else {
      fields.replaceChildren();
      replies.replaceChildren();
    }
    dirtyRef.value = false;
    showDirectoryStatus('');
    window.pauseAttendanceSimulation?.();
    overview.hidden = true;
    editor.hidden = false;
    if (source) setStep(2);
    else showObjectivePicker();
  } catch (error) {
    if (inEditor(revision, activeWorkspace)) showDirectoryStatus(error.message);
  }
}

function showObjectivePicker() {
  for (const input of editableFields(objectiveForm) as HTMLInputElement[])
    input.checked = input.value === objective;
  setStep(1);
}

function leaveEditor() {
  window.setAttendanceSimulationDraft?.();
  if (origin) {
    const channel = origin;
    ++editorVersion;
    editor.hidden = true;
    origin = undefined;
    selectNavigationTab('ativacao', {
      returnChannel: channel,
      focus: 'channelRule' + (channel === 'instagram' ? '-instagram' : ''),
    });
    return;
  }
  return loadDirectory(existing?.id ?? '');
}

function fieldProblem(field: FormField) {
  const value = field.value.trim();
  if (field.required && !value) return 'Preencha este campo.';
  if (
    value &&
    field instanceof HTMLInputElement &&
    field.type === 'url' &&
    !ruleWebUrl(value, field.maxLength)
  ) {
    return 'Informe um link HTTP ou HTTPS válido.';
  }
  return '';
}

function validateDetailsForm() {
  const inputs = Array.from(
    detailsForm.querySelectorAll('input, select, textarea'),
  ) as unknown as FormField[];
  for (const field of inputs) {
    if (!field.willValidate) continue;
    const message = fieldProblem(field);
    if (field.validity.valid && !message) continue;
    showSection(field.closest('[role="tabpanel"]').id);
    if (!field.validity.valid) return window.pazoUI.validateField(field);
    return window.pazoUI.showFieldErrors([
      { field, message, resolved: () => !fieldProblem(field) },
    ]);
  }
  return true;
}

async function confirmDeletion(rule: RuleDetail, channels: RuleChannel[]) {
  if (!channels.length) {
    return confirmRuleAction(
      'Excluir regra?',
      'A regra “' + rule.name + '” será excluída.',
      'Excluir regra',
      remove,
    );
  }
  const names = channels.map((item) => channelNames[item.channel]).join(' e ');
  return confirmRuleAction(
    'Excluir regra vinculada?',
    'Esta regra está vinculada a ' +
      names +
      '. Excluí-la vai desvincular a regra e pausar o atendimento automático nesses canais.',
    'Excluir regra',
    remove,
  );
}

window.loadRulesView = (options: Entry = {}) => {
  const scope = ruleWorkspace();
  if (!overview || !scope) return;
  if (scope !== workspace) {
    workspace = scope;
    editor.hidden = true;
    table.hidden = true;
    list.replaceChildren();
    showDirectoryStatus('');
  }
  if (
    options.resumeCatalog &&
    !editor.hidden &&
    scope === workspace &&
    fields.querySelector('[name="service_id"]')
  ) {
    return refreshMeetingOptions();
  }
  if (
    options.resumeCatalog &&
    !editor.hidden &&
    catalogObjective(objective) &&
    scope === workspace
  ) {
    const saved = readCatalogChoice();
    const picker = fields.querySelector('[data-catalog-picker]');
    if (picker) {
      picker.replaceWith(picker.cloneNode(false));
      return renderCatalogChoices(saved);
    }
  }
  if (options.createRule || options.ruleId || options.duplicateRuleId) return openEditor(options);
  return loadDirectory();
};

if (overview) {
  create.addEventListener('click', () => {
    if (!writing) selectNavigationTab('regras', { createRule: true });
  });
  for (const id of ['ruleBack', 'changeRuleObjective']) {
    document.getElementById(id).addEventListener('click', () => {
      if (!writing) showObjectivePicker();
    });
  }
  for (const tab of tabs) {
    const selectTab = (next: HTMLElement) => {
      const panelId = next.getAttribute('aria-controls');
      showSection(panelId);
      if (panelId === 'ruleKnowledge') refreshKnowledgePanel();
    };
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event: KeyboardEvent) => {
      const available = tabs.filter((item) => !item.hidden);
      const index = available.indexOf(tab);
      let next: HTMLElement;
      switch (event.key) {
        case 'ArrowLeft':
          next = available[(index + available.length - 1) % available.length];
          break;
        case 'ArrowRight':
          next = available[(index + 1) % available.length];
          break;
        case 'Home':
          next = available[0];
          break;
        case 'End':
          next = available[available.length - 1];
          break;
        default:
          return;
      }
      event.preventDefault();
      selectTab(next);
      next.focus();
    });
  }
  detailsForm.addEventListener('input', () => {
    dirtyRef.value = true;
  });
  detailsForm.addEventListener('change', () => {
    dirtyRef.value = true;
  });
  detailsForm.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('[data-playbook-add], [data-playbook-remove]'))
      dirtyRef.value = true;
  });
  const cancel = async () => {
    if (writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (
      dirtyRef.value &&
      !(await confirmRuleAction(
        'Descartar alterações?',
        'Os dados editados nesta tela serão descartados.',
        'Descartar',
      ))
    )
      return;
    if (inEditor(revision, activeWorkspace)) await leaveEditor();
  };
  document.getElementById('cancelRuleObjective').addEventListener('click', () => {
    if (existing) setStep(2);
    else void cancel();
  });
  document.getElementById('cancelRuleDetails').addEventListener('click', () => void cancel());
  objectiveForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const choice = (objectiveForm.querySelector(':checked') as unknown as HTMLInputElement)
      ?.value as AttendanceObjective;
    if (!choice || writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (choice !== objective) {
      const draft = readDetails();
      const losesValues = Object.entries(draft).some(
        ([key, value]) =>
          key !== 'faq_items' &&
          (key !== 'objections' || choice === 'support_triage') &&
          (Array.isArray(value) ? value.length > 0 : Boolean(value)),
      );
      if (
        objective &&
        losesValues &&
        !(await confirmRuleAction(
          'Trocar objetivo?',
          'Os campos específicos de “' +
            ruleDescriptions[objective].label +
            '” serão descartados. O nome, as perguntas frequentes e os ajustes da IA serão mantidos.' +
            (choice === 'support_triage' &&
            Array.isArray(draft.objections) &&
            draft.objections.length
              ? ' As objeções também serão descartadas.'
              : ''),
          'Trocar objetivo',
        ))
      )
        return;
      if (!inEditor(revision, activeWorkspace)) return;
      objective = choice;
      catalogFieldsState.serviceCondition = 'paid';
      catalogFieldsState.inferServiceCondition = false;
      renderDetails({ faq_items: draft.faq_items, objections: draft.objections });
      dirtyRef.value = true;
    }
    setStep(2);
  });
  document.getElementById('simulateDraftRule')?.addEventListener('click', () => {
    showError('');
    if (writing || !validateDetailsForm()) return;
    try {
      window.setAttendanceSimulationDraft?.(
        {
          ...validateRuleDefinition(objective, readDetails()),
          behavior: readBehavior(),
          name: validRuleName(nameInput.value),
        },
        (errors) => {
          if (errors.steps) showSection('ruleConfig');
          if (errors.behavior) showSection('ruleBehavior');
          if (errors.name) {
            showSection('ruleConfig');
            window.pazoUI.showFieldErrors([{ field: nameInput, message: errors.name }]);
          }
          showError(Object.values(errors).join(' '));
        },
      );
    } catch (error) {
      showError(error.message);
    }
  });
  detailsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (writing) return;
    showError('');
    if (!validateDetailsForm()) return;
    if (catalogObjective(objective) && !fields.querySelector('[data-catalog-choice]:checked')) {
      showSection('ruleConfig');
      showError('Selecione pelo menos um item do catálogo.');
      fields.querySelector('[data-catalog-picker]')?.focus();
      return;
    }
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    const previous = existing;
    writing = true;
    save.disabled = true;
    remove.disabled = true;
    try {
      const definition = validateRuleDefinition(objective, readDetails());
      const payload = {
        ...definition,
        behavior: readBehavior(),
        name: nameInput.value.trim(),
        ...(previous ? { updated_at: previous.updated_at } : {}),
      };
      const send = (body: unknown) =>
        rulesApi.write(activeWorkspace, previous?.id, previous ? 'PATCH' : 'POST', body);
      let response = await send(payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'RULE_CONFIRMATION') {
        if (!(await confirmRuleImpact(result)) || !current()) return;
        response = await send({ ...payload, confirmation: result.confirmation });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar a regra.');
      dirtyRef.value = false;
      void loadOnboarding();
      const leaving = leaveEditor();
      showToast(previous ? 'Edição da regra concluída' : 'Criação da regra concluída');
      await leaving;
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      save.disabled = false;
      remove.disabled = false;
    }
  });
  list.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const duplicate = target.closest('[data-duplicate-rule-id]') as HTMLElement | null;
    if (duplicate) {
      if (!writing) void openEditor({ duplicateRuleId: duplicate.dataset.duplicateRuleId });
      return;
    }
    const button = target.closest('[data-rule-id]') as unknown as HTMLButtonElement;
    if (button && !writing) void openEditor({ ruleId: button.dataset.ruleId });
  });
  remove.addEventListener('click', async () => {
    if (writing || !existing) return;
    const rule = existing;
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    writing = true;
    try {
      if (!(await confirmDeletion(rule, rule.channels)) || !current()) return;
      remove.disabled = true;
      save.disabled = true;
      showError('');
      const payload = { updated_at: rule.updated_at };
      let response = await rulesApi.write(activeWorkspace, rule.id, 'DELETE', payload);
      let result = await response.json();
      if (!current()) return;
      if (result.code === 'RULE_DELETE_CONFIRMATION') {
        const serverChannels: RuleChannel[] = result.channels;
        const changed =
          serverChannels.length !== rule.channels.length ||
          serverChannels.some(
            (item) => !rule.channels.some((saved) => saved.channel === item.channel),
          );
        if (changed && (!(await confirmDeletion(rule, serverChannels)) || !current())) return;
        response = await rulesApi.write(activeWorkspace, rule.id, 'DELETE', {
          ...payload,
          confirmation: result.confirmation,
        });
        result = await response.json();
      }
      if (!current()) return;
      if (!response.ok) throw new Error(result.error || 'Não foi possível excluir a regra.');
      void loadOnboarding();
      await leaveEditor();
    } catch (error) {
      if (current()) showError(error.message);
    } finally {
      writing = false;
      remove.disabled = false;
      save.disabled = false;
    }
  });
}
