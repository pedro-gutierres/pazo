import {
  type Parts,
  objective,
  fields,
  replies,
  detailsForm,
  editableFields,
  existing,
} from '../rules-page';
import { syncBehaviorVisibility } from './behavior-form';
import {
  catalogFieldsState,
  catalogObjective,
  finishConfig,
  readCatalogChoice,
  selectedMeetingClosers,
  startConfig,
} from './config-fields';
import { refreshKnowledgePanel } from './knowledge-panel';
import { syncSelects } from '../components';
import { setRepliesAvailable } from './editor-view';
import { renderHtml, html, emptyHtml } from '../html';
import { loadPlaybook, playbookSlot, readPlaybook } from './playbook';

const faqHelp =
  'Preencha com perguntas que são feitas com frequência sobre os serviços ou produtos desta regra.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).';
const objectionsHelp =
  'Adicione objeções que podem aparecer sobre os serviços ou produtos cadastrados e descreva como você quer que sejam conduzidas.\n\nA IA usa a sua orientação como abordagem principal para responder o contato. Caso não surta efeito, ela pode ajustar a estratégia para tentar avançar na conversa.';

export function renderDetails(saved: Parts) {
  const supportsReplies = objective !== 'support_triage';
  catalogFieldsState.hasOnlyFreeServices =
    objective === 'schedule_service' && catalogFieldsState.serviceCondition === 'free';
  syncBehaviorVisibility();
  setRepliesAvailable(supportsReplies);
  startConfig(saved);
  renderHtml(
    replies,
    supportsReplies
      ? html`${playbookSlot({ key: 'faq_items', title: 'Perguntas frequentes', action: 'Adicionar pergunta', required: false, help: faqHelp })}${playbookSlot({ key: 'objections', title: 'Objeções', action: 'Adicionar objeção', required: false, help: objectionsHelp })}`
      : emptyHtml(),
  );
  loadPlaybook(detailsForm, saved);
  for (const input of editableFields(fields)) {
    const value = saved[input.name];
    if (value === undefined || input.name === 'service_id' || input.name === 'professional_ids')
      continue;
    input.value = String(value);
  }
  syncSelects(fields);
  finishConfig(saved);
  refreshKnowledgePanel();
}

export function readDetails() {
  const steps: Parts = {
    ...readPlaybook(detailsForm),
    ...(catalogObjective(objective) ? readCatalogChoice() : {}),
  };
  for (const field of editableFields(fields)) {
    if (field.disabled || field.name === 'professional_ids') continue;
    steps[field.name] = field.value.trim();
  }
  if (
    objective === 'schedule_service' &&
    existing?.objective_type === 'schedule_service' &&
    existing.steps.delay_tolerance
  ) {
    steps.delay_tolerance = existing.steps.delay_tolerance;
  }
  if (steps.attendance_mode === 'local_agenda_with_room_link')
    steps.professional_ids = selectedMeetingClosers();
  return steps;
}
