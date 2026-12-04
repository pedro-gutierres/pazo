import { recommendedObjectives } from '../../account/business-profile-contract';
import { h } from 'preact';
import type { AttendanceObjective, RuleDetail } from '../../rules/contract';
import { mountScreen } from '../components';
import {
  EditorFooter,
  EditorHeader,
  type EditorSection,
  type EditorShellActions,
  type EditorShellState,
  ObjectivePicker,
  RuleTabs,
} from './rule-editor-shell';

export const objectiveForm = document.getElementById('ruleObjectiveForm') as HTMLFormElement;
export const detailsForm = document.getElementById('ruleDetailsForm') as HTMLFormElement;
const headerRoot = document.getElementById('ruleEditorHeaderRoot');
const tabsRoot = document.getElementById('ruleTabsRoot');
const footerRoot = document.getElementById('ruleEditorFooterRoot');
const sections: EditorSection[] = ['ruleConfig', 'ruleReplies', 'ruleBehavior', 'ruleKnowledge'];

let state: EditorShellState = {
  step: 1,
  editing: false,
  name: '',
  section: 'ruleConfig',
  showReplies: true,
  writing: false,
  error: '',
  pickerKey: 0,
};
let actions: EditorShellActions | undefined;

function draw() {
  if (!actions) return;
  const props = {
    state: { ...state, recommended: recommendedObjectives(window.currentAccess) },
    actions,
  };
  if (headerRoot) mountScreen(headerRoot, h(EditorHeader, props));
  if (objectiveForm) mountScreen(objectiveForm, h(ObjectivePicker, props));
  if (tabsRoot) mountScreen(tabsRoot, h(RuleTabs, props));
  if (footerRoot) mountScreen(footerRoot, h(EditorFooter, props));
}

function update(next: Partial<EditorShellState>) {
  state = { ...state, ...next };
  draw();
}

/** Liga a moldura do editor às ações da tela de regras. */
export function initEditorShell(next: EditorShellActions) {
  actions = next;
  draw();
}

export function showSection(section: EditorSection) {
  update({ section });
  for (const id of sections) {
    const panel = document.getElementById(id);
    if (panel) panel.hidden = id !== section;
  }
}

export function showError(error: string) {
  update({ error });
  if (error) document.getElementById('ruleEditorError')?.focus();
}

export function setWriting(writing: boolean) {
  update({ writing });
}

export function setRepliesAvailable(showReplies: boolean) {
  update({ showReplies });
}

export function deleteButton() {
  return document.getElementById('deleteRule') as HTMLButtonElement;
}

export function showStep(
  step: 1 | 2,
  existing: Pick<RuleDetail, 'name'> | undefined,
  objective?: AttendanceObjective,
) {
  objectiveForm.hidden = step !== 1;
  detailsForm.hidden = step !== 2;
  update({
    step,
    editing: Boolean(existing),
    name: existing?.name ?? '',
    error: '',
    objective,
    pickerKey: step === 1 ? state.pickerKey + 1 : state.pickerKey,
  });
  window.syncAdaptiveTeamCopy?.();
  if (step === 2) showSection('ruleConfig');
  const heading = document.getElementById('ruleEditorHeading');
  heading?.scrollIntoView({ block: 'start' });
  heading?.focus();
}
