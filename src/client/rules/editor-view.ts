import { effect } from '@preact/signals';
import { dashboardMounts } from '../dashboard/mounts';
import { currentAccess, teamStructure } from '../core/state';
import { h } from 'preact';
import { recommendedObjectives } from '../../account/business-profile-contract';
import type { AttendanceObjective, RuleDetail } from '../../rules/contract';
import { mountScreen } from '../components';
import { renderPlaybookGroup } from './playbook';
import type { BehaviorPanelState } from './rule-behavior-panel';
import type { ConfigState } from './rule-config-fields';
import {
  createRuleEditorRefs,
  RuleEditorScreen,
  type RuleEditorScreenActions,
  type RuleEditorScreenState,
} from './rule-editor-screen';
import type { EditorSection, EditorShellState } from './rule-editor-shell';
import type { KnowledgeState } from './rule-knowledge-panel';

const editorRoot = dashboardMounts.ruleEditorRoot;
export const editorRefs = createRuleEditorRefs();

const emptyConfig: ConfigState = {
  teamCopy: 'neutral',
  condition: 'paid',
  catalog: { status: 'loading', message: '', choices: [], canCreate: false },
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
};

let shellState: EditorShellState = {
  step: 1,
  editing: false,
  name: '',
  section: 'ruleConfig',
  showReplies: true,
  writing: false,
  error: '',
  pickerKey: 0,
};
let identityState: RuleEditorScreenState['identity'] = { editing: false };
let configVisible = false;
let configVersion = 0;
let configState: ConfigState = emptyConfig;
let repliesVisible = false;
let behaviorState: BehaviorPanelState = {
  onlyFreeServices: false,
  fallback: 'aguardar_especialista',
};
let knowledgeState: KnowledgeState | null = null;
let screenActions: RuleEditorScreenActions | undefined;

export function drawEditor() {
  if (!editorRoot || !screenActions) return;
  const mode = teamStructure.value;
  mountScreen(
    editorRoot,
    h(RuleEditorScreen, {
      state: {
        shell: {
          ...shellState,
          recommended: recommendedObjectives(currentAccess.value),
          teamStructure: mode,
          consultive: currentAccess.value?.vertical === 'consultive',
        },
        identity: identityState,
        configVisible,
        configVersion,
        config: configState,
        repliesVisible,
        behavior: { ...behaviorState, teamStructure: mode },
        knowledge: knowledgeState,
      },
      actions: screenActions,
      refs: editorRefs,
      renderPlaybook: renderPlaybookGroup,
    }),
  );
}

function updateShell(next: Partial<EditorShellState>) {
  shellState = { ...shellState, ...next };
  drawEditor();
}

let subscribed = false;

/** Liga o editor unificado às ações da tela de regras e desenha o estado inicial. */
export function initEditorScreen(next: RuleEditorScreenActions) {
  screenActions = next;
  if (!subscribed) {
    subscribed = true;
    effect(() => {
      void teamStructure.value;
      void currentAccess.value;
      drawEditor();
    });
    return;
  }
  drawEditor();
}

export function setIdentityState(objective: AttendanceObjective | undefined, editing: boolean) {
  identityState = { objective, editing };
  drawEditor();
}

export function setConfigState(next: ConfigState, version: number, visible: boolean) {
  configState = next;
  configVersion = version;
  configVisible = visible;
  drawEditor();
}

export function setRepliesVisible(visible: boolean) {
  repliesVisible = visible;
  drawEditor();
}

export function setBehaviorState(next: BehaviorPanelState) {
  behaviorState = next;
  drawEditor();
}

export function setKnowledgeState(next: KnowledgeState | null) {
  knowledgeState = next;
  drawEditor();
}

export function showSection(section: EditorSection) {
  updateShell({ section });
}

export function showError(error: string) {
  updateShell({ error });
  if (error) editorRefs.footer.error?.focus();
}

export function setWriting(writing: boolean) {
  updateShell({ writing });
}

export function setRepliesAvailable(showReplies: boolean) {
  updateShell({ showReplies });
}

export function deleteButton() {
  return editorRefs.header.deleteButton as HTMLButtonElement;
}

export function showStep(
  step: 1 | 2,
  existing: Pick<RuleDetail, 'name'> | undefined,
  objective?: AttendanceObjective,
) {
  updateShell({
    step,
    editing: Boolean(existing),
    name: existing?.name ?? '',
    error: '',
    objective,
    pickerKey: step === 1 ? shellState.pickerKey + 1 : shellState.pickerKey,
  });
  if (step === 2) showSection('ruleConfig');
  const heading = editorRefs.header.heading;
  heading?.scrollIntoView({ block: 'start' });
  heading?.focus();
}
