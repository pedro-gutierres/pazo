import { dashboardMounts } from '../dashboard/mounts';
import {
  refreshSimulationRules,
  pauseAttendanceSimulation,
  setAttendanceSimulationDraft,
} from '../simulation/simulation-hooks';
import { refreshRuleOptions } from '../attendance/attendance-channel-form';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { selectNavigationTab } from '../core/router';
import { currentAccess } from '../core/state';
import { showFieldErrors, validateField } from '../ui/form-ui';
import type { SupportedChannel } from '../../shared/types';
import {
  type RuleDetail,
  attendanceFormKind,
  type AttendanceObjective,
  ruleDescriptions,
  ruleTextLimits,
  type RuleChannel,
} from '../../rules/contract';
import {
  ruleWebUrl,
  validRuleName,
  validateRuleDefinition,
} from '../../rules/rule-validation-contract';
import { channelNames } from '../../shared/dashboard-navigation';
import { registerScreen } from '../core/screens';
import type { FormField } from '../ui/form-ui';
import { confirmRuleAction, confirmRuleImpact, rulesApi, ruleWorkspace } from './rules-api';
import { behaviorActions, loadBehavior, onBehaviorInput, readBehavior } from './behavior-form';
import {
  catalogFieldsState,
  catalogObjective,
  clearConfig,
  configActions,
  focusCatalogPicker,
  hasCatalogPicker,
  hasCheckedCatalogChoice,
  hasMeetingServiceField,
  readCatalogChoice,
  refreshMeetingOptions,
  renderCatalogChoices,
  setIdentity,
} from './config-fields';
import { readDetails, renderDetails } from './details-form';
import {
  clearDirectory,
  focusDirectory,
  initRuleDirectory,
  renderList,
  showDirectoryStatus,
} from './directory-view';
import {
  deleteButton,
  drawEditor,
  editorRefs,
  initEditorScreen,
  setRepliesVisible,
  setWriting,
  showError,
  showSection,
  showStep,
} from './editor-view';
import { refreshKnowledgePanel } from './knowledge-panel';
import { clearPlaybooks, setPlaybookRenderer } from './playbook';
import type { EditorSection } from './rule-editor-shell';

type Entry = {
  ruleId?: string;
  returnChannel?: SupportedChannel;
  createRule?: boolean;
  resumeCatalog?: boolean;
  duplicateRuleId?: string;
};
export type Parts = Record<string, unknown>;
export type ServiceCondition = 'paid' | 'free' | 'both';

export function editableFields(root: HTMLElement | null) {
  const form = editorRefs.detailsForm;
  if (!root || !form) return [];
  return Array.from(form.elements).filter(
    (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      (el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement) &&
      Boolean(el.name) &&
      root.contains(el),
  );
}

const overview = dashboardMounts.ruleOverview;
const editor = dashboardMounts.ruleEditor;

export function digitsOnly(event: Event) {
  const input = event.target as unknown as HTMLInputElement;
  const digits = input.value.replace(/\D+/g, '');
  if (input.value !== digits) input.value = digits;
}

function nameInput() {
  return editorRefs.nameInput as HTMLInputElement;
}

export let workspace = '';
let requestVersion = 0;
let editorVersion = 0;
export let existing: RuleDetail | undefined;
let origin: SupportedChannel | undefined;
export let objective: AttendanceObjective | undefined;
export const dirtyRef = { value: false };
let writing = false;

function setStep(step: 1 | 2) {
  setIdentity(Boolean(existing));
  showStep(step, existing, objective);
}

async function loadDirectory(focusId?: string) {
  setAttendanceSimulationDraft();
  const revision = ++requestVersion;
  const activeWorkspace = workspace;
  ++editorVersion;
  if (editor) editor.hidden = true;
  existing = undefined;
  origin = undefined;
  dirtyRef.value = false;
  if (overview) overview.hidden = false;
  clearDirectory('Carregando regras…');
  const current = () =>
    requestVersion === revision &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'atendimento';
  try {
    const result = await rulesApi.list(activeWorkspace);
    if (!current()) return;
    refreshRuleOptions(result);
    refreshSimulationRules(result);
    renderList(result);
  } catch (error) {
    if (current()) showDirectoryStatus((error as Error).message);
  }
  if (focusId !== undefined && current()) focusDirectory(focusId);
}

function inEditor(revision: number, activeWorkspace: string) {
  return (
    revision === editorVersion &&
    ruleWorkspace() === activeWorkspace &&
    document.body.dataset.view === 'atendimento'
  );
}

async function openEditor(options: Entry = {}) {
  setAttendanceSimulationDraft();
  const activeWorkspace = workspace;
  const revision = ++editorVersion;
  ++requestVersion;
  const ruleId = options.ruleId ?? options.duplicateRuleId;
  if (overview) overview.hidden = false;
  if (editor) editor.hidden = true;
  if (ruleId) showDirectoryStatus('Carregando regra…');
  try {
    const source = ruleId ? await rulesApi.get(activeWorkspace, ruleId) : undefined;
    if (!inEditor(revision, activeWorkspace)) return;
    const duplicating = Boolean(options.duplicateRuleId && source);
    existing = duplicating ? undefined : source;
    origin = existing ? options.returnChannel : undefined;
    const consultive = currentAccess.value?.vertical === 'consultive';
    objective = source
      ? attendanceFormKind(source.steps)
      : consultive
        ? 'qualification'
        : undefined;
    catalogFieldsState.serviceCondition = 'paid';
    catalogFieldsState.inferServiceCondition = objective === 'booking';
    nameInput().value = duplicating
      ? ('Cópia de ' + source!.name).slice(0, ruleTextLimits.name)
      : existing?.name || '';
    loadBehavior(source?.behavior);
    if (source) renderDetails(source.steps);
    else if (consultive) renderDetails({});
    else {
      clearPlaybooks();
      setRepliesVisible(false);
      clearConfig();
    }
    dirtyRef.value = false;
    showDirectoryStatus('');
    pauseAttendanceSimulation();
    if (overview) overview.hidden = true;
    if (editor) editor.hidden = false;
    if (source || consultive) setStep(2);
    else showObjectivePicker();
  } catch (error) {
    if (inEditor(revision, activeWorkspace)) showDirectoryStatus((error as Error).message);
  }
}

function showObjectivePicker() {
  if (currentAccess.value?.vertical !== 'consultive') setStep(1);
}

function leaveEditor() {
  setAttendanceSimulationDraft();
  if (origin) {
    const channel = origin;
    ++editorVersion;
    if (editor) editor.hidden = true;
    origin = undefined;
    selectNavigationTab('atendimento', {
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
  const form = editorRefs.detailsForm;
  if (!form) return true;
  const inputs = Array.from(form.elements).filter(
    (el): el is FormField =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement,
  );
  for (const field of inputs) {
    if (!field.willValidate) continue;
    const message = fieldProblem(field);
    if (field.validity.valid && !message) continue;
    showSection(field.closest('[role="tabpanel"]')!.id as EditorSection);
    if (!field.validity.valid) return validateField(field);
    return showFieldErrors([{ field, message, resolved: () => !fieldProblem(field) }]);
  }
  return true;
}

async function confirmDeletion(rule: RuleDetail, channels: RuleChannel[]) {
  if (!channels.length) {
    return confirmRuleAction(
      'Excluir regra?',
      'A regra “' + rule.name + '” será excluída.',
      'Excluir regra',
      deleteButton(),
    );
  }
  const names = channels.map((item) => channelNames[item.channel]).join(' e ');
  return confirmRuleAction(
    'Excluir regra vinculada?',
    'Esta regra está vinculada a ' +
      names +
      '. Excluí-la vai desvincular a regra e pausar o atendimento automático nesses canais.',
    'Excluir regra',
    deleteButton(),
  );
}

function loadRulesView(options: Entry = {}) {
  const scope = ruleWorkspace();
  if (!overview || !editor || !scope) return;
  if (scope !== workspace) {
    workspace = scope;
    editor.hidden = true;
    clearDirectory();
  }
  if (options.resumeCatalog && !editor.hidden && scope === workspace && hasMeetingServiceField()) {
    return refreshMeetingOptions();
  }
  if (
    options.resumeCatalog &&
    !editor.hidden &&
    catalogObjective(objective) &&
    scope === workspace
  ) {
    const saved = readCatalogChoice();
    if (hasCatalogPicker()) return renderCatalogChoices(saved);
  }
  if (options.createRule || options.ruleId || options.duplicateRuleId) return openEditor(options);
  return loadDirectory();
}

registerScreen('regras', (options) => loadRulesView((options as Entry | undefined) ?? {}));

if (overview) {
  setPlaybookRenderer(drawEditor, () => {
    dirtyRef.value = true;
  });
  initRuleDirectory({
    onCreate: () => {
      if (!writing) selectNavigationTab('atendimento', { createRule: true });
    },
    onOpen: (ruleId) => {
      if (!writing) void openEditor({ ruleId });
    },
    onDuplicate: (duplicateRuleId) => {
      if (!writing) void openEditor({ duplicateRuleId });
    },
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
  const simulateDraft = () => {
    showError('');
    if (writing || !validateDetailsForm()) return;
    try {
      setAttendanceSimulationDraft(
        {
          ...validateRuleDefinition(readDetails()),
          behavior: readBehavior(),
          name: validRuleName(nameInput().value),
        },
        (errors) => {
          if (errors.steps) showSection('ruleConfig');
          if (errors.behavior) showSection('ruleBehavior');
          if (errors.name) {
            showSection('ruleConfig');
            showFieldErrors([{ field: nameInput(), message: errors.name }]);
          }
          showError(Object.values(errors).join(' '));
        },
      );
    } catch (error) {
      showError((error as Error).message);
    }
  };
  const submitObjective = async () => {
    const selected = Array.from(editorRefs.objectiveForm?.elements ?? []).find(
      (el): el is HTMLInputElement =>
        el instanceof HTMLInputElement && el.type === 'radio' && el.checked,
    );
    const choice = selected?.value as AttendanceObjective | undefined;
    if (!choice || writing) return;
    const revision = editorVersion;
    const activeWorkspace = workspace;
    if (choice !== objective) {
      const draft = readDetails();
      const losesValues = Object.entries(draft).some(
        ([key, value]) =>
          key !== 'faq_items' &&
          (key !== 'objections' || choice === 'support') &&
          (Array.isArray(value) ? value.length > 0 : Boolean(value)),
      );
      if (
        objective &&
        losesValues &&
        !(await confirmRuleAction(
          'Trocar tipo de atendimento?',
          'Os campos específicos de “' +
            ruleDescriptions[objective].label +
            '” serão descartados. O nome, as perguntas frequentes e os ajustes da IA serão mantidos.' +
            (choice === 'support' && Array.isArray(draft.objections) && draft.objections.length
              ? ' As objeções também serão descartadas.'
              : ''),
          'Trocar tipo',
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
  };
  const submitDetails = async () => {
    if (writing) return;
    showError('');
    if (!validateDetailsForm()) return;
    if (catalogObjective(objective) && !hasCheckedCatalogChoice()) {
      showSection('ruleConfig');
      showError('Selecione pelo menos um item do catálogo.');
      focusCatalogPicker();
      return;
    }
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    const previous = existing;
    writing = true;
    setWriting(true);
    try {
      const definition = validateRuleDefinition(readDetails());
      const payload = {
        ...definition,
        behavior: readBehavior(),
        name: nameInput().value.trim(),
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
      if (current()) showError((error as Error).message);
    } finally {
      writing = false;
      setWriting(false);
    }
  };
  const removeRule = async () => {
    if (writing || !existing) return;
    const rule = existing;
    const activeWorkspace = workspace;
    const revision = editorVersion;
    const current = () => inEditor(revision, activeWorkspace);
    writing = true;
    try {
      if (!(await confirmDeletion(rule, rule.channels)) || !current()) return;
      setWriting(true);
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
      if (current()) showError((error as Error).message);
    } finally {
      writing = false;
      setWriting(false);
    }
  };
  initEditorScreen({
    shell: {
      onSection: (section) => {
        showSection(section);
        if (section === 'ruleKnowledge') refreshKnowledgePanel();
      },
      onCancelObjective: () => {
        if (existing) setStep(2);
        else void cancel();
      },
      onBack: () => {
        if (!writing) showObjectivePicker();
      },
      onCancel: () => void cancel(),
      onChangeObjective: () => {
        if (!writing) showObjectivePicker();
      },
      onSimulate: simulateDraft,
      onDelete: () => void removeRule(),
    },
    config: configActions,
    behavior: behaviorActions,
    onObjectiveSubmit: () => void submitObjective(),
    onDetailsSubmit: () => void submitDetails(),
    onDetailsDirty: () => {
      dirtyRef.value = true;
    },
    onBehaviorInput,
  });
  registerPendingEdit({
    id: 'rules-editor',
    screenKey: 'atendimento',
    sectionLabel: 'Editor de atendimento',
    workspaceSlug: ruleWorkspace(),
    isDirty: () => dirtyRef.value,
    isSaving: () => writing,
    canSave: () => false,
    save: async () => false,
    discard: () => {
      dirtyRef.value = false;
      if (editor) editor.hidden = true;
      if (overview) overview.hidden = false;
    },
  });
}
