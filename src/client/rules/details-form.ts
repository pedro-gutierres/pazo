import {
  type Parts,
  objective,
  identity,
  fields,
  type ServiceCondition,
  replies,
  detailsForm,
  editableFields,
  existing,
  digitsOnly,
} from '../rules-page';
import { catalogObjective, readCatalogChoice } from './catalog-selection';
import { cardClasses, fieldsFor, group } from './objective-fields';
import { catalogFields, renderCatalogChoices, catalogFieldsState } from './catalog-fields';
import { syncBehaviorVisibility } from './behavior-form';
import { refreshKnowledgePanel } from './knowledge-panel';
import { setRepliesAvailable } from './editor-view';
import { ruleDescriptions } from '../../rules/contract';
import { renderHtml, html, emptyHtml } from '../html';
import { loadPlaybook, readPlaybook } from '../studio-fields';
import {
  isSoloMeeting,
  refreshMeetingOptions,
  syncCloserSummary,
  selectedMeetingClosers,
} from './meeting-fields';

export function renderDetails(saved: Parts) {
  const supportsReplies = objective !== 'support_triage';
  const qualifying = objective === 'qualify_handoff';
  const usesCatalog = catalogObjective(objective);
  for (const className of cardClasses.split(' ')) identity.classList.toggle(className, qualifying);
  fields.classList.toggle('space-y-4', qualifying || objective === 'support_triage');
  catalogFieldsState.hasOnlyFreeServices =
    objective === 'schedule_service' && catalogFieldsState.serviceCondition === 'free';
  syncBehaviorVisibility();
  document.getElementById('ruleCurrentObjective').textContent = ruleDescriptions[objective].label;
  setRepliesAvailable(supportsReplies);
  renderHtml(fields, html`${usesCatalog ? catalogFields() : ''}${fieldsFor(objective)}`);
  const pricing = fields.querySelector(
    '#ruleServicePricing',
  ) as unknown as HTMLSelectElement | null;
  if (pricing) {
    pricing.value = catalogFieldsState.serviceCondition;
    pricing.addEventListener('change', () => {
      const draft = readDetails();
      catalogFieldsState.serviceCondition = pricing.value as ServiceCondition;
      catalogFieldsState.inferServiceCondition = false;
      renderDetails(draft);
      fields.querySelector('#ruleServicePricing')?.focus();
    });
  }
  if (usesCatalog) void renderCatalogChoices(saved);
  const faqHelp =
    'Preencha com perguntas que são feitas com frequência sobre os serviços ou produtos desta regra.\n\nA IA usa essas respostas como base quando o cliente perguntar, adaptando a forma de falar ao contexto da conversa (sem precisar repetir palavra por palavra).';
  const objectionsHelp =
    'Adicione objeções que podem aparecer sobre os serviços ou produtos cadastrados e descreva como você quer que sejam conduzidas.\n\nA IA usa a sua orientação como abordagem principal para responder o lead. Caso não surta efeito, ela pode ajustar a estratégia para tentar avançar na conversa.';
  renderHtml(
    replies,
    supportsReplies
      ? html`${group('faq_items', 'Perguntas frequentes', 'Adicionar pergunta', false, faqHelp, true)}${group('objections', 'Objeções', 'Adicionar objeção', false, objectionsHelp, true)}`
      : emptyHtml(),
  );
  loadPlaybook(detailsForm, saved);
  for (const input of editableFields(fields)) {
    const value = saved[input.name];
    if (value === undefined) continue;
    if (input.name !== 'service_id') input.value = String(value);
  }
  const mode = fields.querySelector('[name="attendance_mode"]') as unknown as HTMLSelectElement;
  if (mode) {
    const phoneField = fields.querySelector(
      '[data-qualification-phone-field]',
    ) as unknown as HTMLElement;
    const phone = phoneField.querySelector('input') as unknown as HTMLInputElement;
    const meeting = fields.querySelector('[data-meeting-fields]') as unknown as HTMLElement;
    const room = meeting.querySelector('[data-room-link]') as unknown as HTMLElement;
    const closers = meeting.querySelector('[data-meeting-closers-field]') as unknown as HTMLElement;
    const schedule = fields.querySelector('[data-meeting-schedule]') as unknown as HTMLElement;
    const policy = schedule.querySelector('select') as unknown as HTMLSelectElement;
    if (
      saved.attendance_mode === 'local_agenda_with_room_link' &&
      saved.scheduling_policy === undefined
    )
      policy.value = 'customer_preference';
    const previousChatWithoutPhone =
      existing?.objective_type === 'qualify_handoff' &&
      existing.steps.attendance_mode === 'chat' &&
      !existing.steps.whatsapp_phone;
    if (previousChatWithoutPhone) {
      const hint = phoneField.querySelector(
        '[data-qualification-phone-hint]',
      ) as unknown as HTMLElement;
      hint.id = 'ruleQualificationPhoneHint';
      hint.hidden = false;
      phone.setAttribute('aria-describedby', hint.id);
    }
    let loaded = false;
    function syncMode() {
      phoneField.hidden = mode.value !== 'chat';
      phone.disabled = phoneField.hidden;
      phone.required = !phone.disabled && !previousChatWithoutPhone;
      const online = mode.value === 'local_agenda_with_room_link';
      meeting.hidden = room.hidden = schedule.hidden = !online;
      closers.hidden = !online || isSoloMeeting || window.isSoloWorkspace?.() === true;
      policy.disabled = !online;
      for (const input of editableFields(meeting)) input.disabled = !online;
      if (online && !loaded) {
        loaded = true;
        const initialClosers = Array.isArray(saved.professional_ids)
          ? saved.professional_ids
          : null;
        void refreshMeetingOptions(
          typeof saved.service_id === 'string' ? saved.service_id : '',
          initialClosers,
        );
      }
      window.pazoUI?.refresh();
    }
    phone.addEventListener('input', digitsOnly);
    mode.addEventListener('change', syncMode);
    closers.addEventListener('change', syncCloserSummary);
    fields
      .querySelector('[data-refresh-professionals]')
      .addEventListener('click', () => void refreshMeetingOptions());
    syncMode();
  }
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
