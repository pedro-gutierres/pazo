import { bookingSteps } from '../../rules/contract';
import { type Parts, objective, editableFields, existing } from './rules-page';
import { syncBehaviorVisibility } from './behavior-form';
import {
  catalogFieldsState,
  catalogObjective,
  finishConfig,
  readCatalogChoice,
  selectedMeetingClosers,
  startConfig,
} from './config-fields';
import { editorRefs, setRepliesAvailable, setRepliesVisible } from './editor-view';
import { refreshKnowledgePanel } from './knowledge-panel';
import { syncSelects } from '../components';
import { clearPlaybooks, loadPlaybook, readPlaybook, registerPlaybook } from './playbook';

export function renderDetails(saved: Parts) {
  const supportsReplies = objective !== 'support';
  catalogFieldsState.hasOnlyFreeServices =
    objective === 'booking' && catalogFieldsState.serviceCondition === 'free';
  syncBehaviorVisibility();
  setRepliesAvailable(supportsReplies);
  clearPlaybooks();
  startConfig(saved);
  if (supportsReplies) {
    registerPlaybook({
      key: 'faq_items',
      title: 'Perguntas frequentes',
      action: 'Adicionar pergunta',
      required: false,
    });
    registerPlaybook({
      key: 'objections',
      title: 'Objeções',
      action: 'Adicionar objeção',
      required: false,
    });
  }
  setRepliesVisible(supportsReplies);
  loadPlaybook(editorRefs.detailsForm, saved);
  const fieldsContainer = editorRefs.fieldsContainer;
  for (const input of editableFields(fieldsContainer)) {
    const value = saved[input.name];
    if (value === undefined || input.name === 'service_id' || input.name === 'professional_ids')
      continue;
    input.value = String(value);
  }
  if (fieldsContainer) syncSelects(fieldsContainer);
  finishConfig(saved);
  refreshKnowledgePanel();
}

export function readDetails() {
  const steps: Parts = {
    ...(editorRefs.detailsForm ? readPlaybook(editorRefs.detailsForm) : {}),
    ...(catalogObjective(objective) ? readCatalogChoice() : {}),
  };
  for (const field of editableFields(editorRefs.fieldsContainer)) {
    if (field.disabled || field.name === 'professional_ids') continue;
    steps[field.name] = field.value.trim();
  }
  const configuredDelay = bookingSteps(existing)?.delay_tolerance;
  if (objective === 'booking' && configuredDelay) steps.delay_tolerance = configuredDelay;
  if (steps.attendance_mode === 'local_agenda_with_room_link')
    steps.professional_ids = selectedMeetingClosers();
  return steps;
}
