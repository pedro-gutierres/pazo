import {
  behaviorFields,
  pricingHandoffCard,
  objective,
  digitsOnly,
  editableFields,
  existing,
  type Parts,
} from '../rules-page';
import { catalogFieldsState } from './catalog-fields';
import type { RuleBehavior } from '../../rules/contract';
import { validateRuleBehavior } from '../../rules/validation';

function syncVoiceFields() {
  const voiceSelect = behaviorFields?.querySelector(
    '[name="voice_replies"]',
  ) as unknown as HTMLSelectElement | null;
  const pctField = behaviorFields?.querySelector(
    '[data-voice-percentage-field]',
  ) as unknown as HTMLElement | null;
  const pctSelect = behaviorFields?.querySelector(
    '[name="voice_reply_percentage"]',
  ) as unknown as HTMLSelectElement | null;
  if (!voiceSelect || !pctField || !pctSelect) return;
  const enabled = voiceSelect.value === 'true';
  pctField.hidden = !enabled;
  pctSelect.disabled = !enabled;
  if (enabled && !pctSelect.value) pctSelect.value = '50';
}

export function syncBehaviorVisibility() {
  if (!pricingHandoffCard) return;
  const hideCard = objective === 'qualify_handoff';
  const support = objective === 'support_triage';
  pricingHandoffCard.hidden = hideCard;
  pricingHandoffCard.querySelector('legend').textContent = support
    ? 'Encaminhamento'
    : 'Preços e encaminhamento';
  const container = pricingHandoffCard.querySelector(
    '[data-pricing-behavior-field]',
  ) as unknown as HTMLElement | null;
  if (!container) return;
  const hidePricing =
    hideCard ||
    support ||
    (objective === 'schedule_service' && catalogFieldsState.hasOnlyFreeServices);
  container.hidden = hidePricing;
  const options = objective === 'sell_link' ? 'product' : 'general';
  for (const label of Array.from(
    container.querySelectorAll('[data-pricing-options]'),
  ) as unknown as HTMLElement[]) {
    label.hidden = label.dataset.pricingOptions !== options;
    label.querySelector('select').disabled = hidePricing || label.hidden;
  }
  syncHandoffFields();
}

function syncHandoffFields() {
  const fallbackSelect = behaviorFields?.querySelector(
    '[name="unfilled_fallback"]',
  ) as unknown as HTMLSelectElement | null;
  const phoneField = behaviorFields?.querySelector(
    '[data-handoff-phone-field]',
  ) as unknown as HTMLElement | null;
  const phoneInput = phoneField?.querySelector(
    '[name="handoff_phone"]',
  ) as unknown as HTMLInputElement | null;
  if (!fallbackSelect || !phoneField || !phoneInput) return;
  fallbackSelect.disabled = Boolean(pricingHandoffCard?.hidden);
  const showPhone = !fallbackSelect.disabled && fallbackSelect.value === 'contato_suporte';
  phoneField.hidden = !showPhone;
  phoneInput.disabled = !showPhone;
  phoneInput.required = showPhone;
}

behaviorFields
  ?.querySelector('[name="voice_replies"]')
  ?.addEventListener('change', syncVoiceFields);
behaviorFields
  ?.querySelector('[name="unfilled_fallback"]')
  ?.addEventListener('change', syncHandoffFields);
behaviorFields?.querySelector('[name="handoff_phone"]')?.addEventListener('input', digitsOnly);

export function loadBehavior(behavior: RuleBehavior = {}) {
  for (const field of editableFields(behaviorFields)) {
    const value = behavior[field.name as keyof RuleBehavior];
    if (field instanceof HTMLInputElement && field.type === 'checkbox')
      field.checked = value === true;
    else if (field.name === 'voice_replies') field.value = value === true ? 'true' : '';
    else if (field.name === 'price_strategy' && field instanceof HTMLSelectElement) {
      field.value = Array.from(field.options).some((option) => option.value === value)
        ? String(value)
        : 'direto';
    } else if (field.name === 'unfilled_fallback')
      field.value = value === 'contato_suporte' ? 'contato_suporte' : 'aguardar_especialista';
    else field.value = value === undefined ? '' : String(value);
  }
  syncVoiceFields();
  syncBehaviorVisibility();
}

export function readBehavior() {
  const saved = existing?.behavior;
  const values: Parts =
    pricingHandoffCard?.hidden && saved
      ? {
          price_strategy: saved.price_strategy,
          unfilled_fallback: saved.unfilled_fallback,
          handoff_phone: saved.handoff_phone,
        }
      : {};
  if (objective === 'support_triage' && existing?.objective_type === objective)
    values.price_strategy = saved?.price_strategy;
  for (const field of editableFields(behaviorFields)) {
    if (field.disabled) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (field.checked) values[field.name] = true;
    } else if (field.name === 'voice_replies') {
      if (field.value === 'true') values.voice_replies = true;
    } else if (field.value.trim()) {
      values[field.name] =
        field.name === 'response_delay_seconds' ||
        field.name === 'voice_reply_percentage' ||
        (field instanceof HTMLInputElement && field.type === 'number')
          ? Number(field.value.trim())
          : field.value;
    }
  }
  return validateRuleBehavior(values);
}
