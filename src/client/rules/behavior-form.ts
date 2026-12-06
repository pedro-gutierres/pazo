import { supportSteps } from '../../rules/contract';
import type { RuleBehavior } from '../../rules/contract';
import { validateRuleBehavior } from '../../rules/rule-validation-contract';
import { syncSelects } from '../components';
import { digitsOnly, editableFields, existing, objective, type Parts } from './rules-page';
import { catalogFieldsState } from './config-fields';
import { editorRefs, setBehaviorState } from './editor-view';
import type { BehaviorPanelActions, BehaviorPanelState } from './rule-behavior-panel';

let fallback: BehaviorPanelState['fallback'] = 'aguardar_especialista';

function draw() {
  setBehaviorState({
    objective,
    onlyFreeServices: catalogFieldsState.hasOnlyFreeServices,
    fallback,
  });
}

export const behaviorActions: BehaviorPanelActions = {
  onFallback: (next) => {
    fallback = next;
    draw();
  },
};

export function onBehaviorInput(event: Event) {
  const target = event.target as HTMLInputElement;
  if (target.name === 'response_delay_seconds' || target.name === 'handoff_phone')
    digitsOnly(event);
}

/** Atualiza o que aparece na aba conforme o objetivo e os serviços escolhidos. */
export function syncBehaviorVisibility() {
  draw();
}

export function loadBehavior(behavior: RuleBehavior = {}) {
  fallback =
    behavior.unfilled_fallback === 'contato_suporte' ? 'contato_suporte' : 'aguardar_especialista';
  draw();
  const container = editorRefs.behaviorContainer;
  for (const field of editableFields(container)) {
    const value = behavior[field.name as keyof RuleBehavior];
    if (field instanceof HTMLInputElement && field.type === 'checkbox')
      field.checked = value === true;
    else if (field.name === 'effort' && value === 'auto') field.value = '';
    else if (field.name === 'voice_replies') field.value = value === true ? 'true' : '';
    else if (field.name === 'price_strategy' && field instanceof HTMLSelectElement) {
      field.value = Array.from(field.options).some((option) => option.value === value)
        ? String(value)
        : 'direto';
    } else if (field.name === 'unfilled_fallback') field.value = fallback;
    else field.value = value === undefined ? '' : String(value);
  }
  if (container) syncSelects(container);
}

export function readBehavior() {
  const saved = existing?.behavior;
  const values: Parts =
    objective === 'qualification' && saved
      ? {
          price_strategy: saved.price_strategy,
          unfilled_fallback: saved.unfilled_fallback,
          handoff_phone: saved.handoff_phone,
        }
      : {};
  if (objective === 'support' && supportSteps(existing))
    values.price_strategy = saved?.price_strategy;
  for (const field of editableFields(editorRefs.behaviorContainer)) {
    if (field.disabled) continue;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (field.checked) values[field.name] = true;
    } else if (field.name === 'voice_replies') {
      if (field.value === 'true') values.voice_replies = true;
    } else if (field.value.trim()) {
      values[field.name] =
        field.name === 'response_delay_seconds' ||
        (field instanceof HTMLInputElement && field.type === 'number')
          ? Number(field.value.trim())
          : field.value;
    }
  }
  return validateRuleBehavior(values);
}
