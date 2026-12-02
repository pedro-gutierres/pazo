import { h } from 'preact';
import {
  behaviorFields,
  objective,
  digitsOnly,
  editableFields,
  existing,
  type Parts,
} from '../rules-page';
import { catalogFieldsState } from './config-fields';
import type { RuleBehavior } from '../../rules/contract';
import { validateRuleBehavior } from '../../rules/validation';
import { mountScreen, syncSelects } from '../components';
import { type BehaviorPanelState, RuleBehaviorPanel } from './rule-behavior-panel';

let fallback: BehaviorPanelState['fallback'] = 'aguardar_especialista';

function draw() {
  if (!behaviorFields) return;
  mountScreen(
    behaviorFields,
    h(RuleBehaviorPanel, {
      state: { objective, onlyFreeServices: catalogFieldsState.hasOnlyFreeServices, fallback },
      actions: {
        onFallback: (next) => {
          fallback = next;
          draw();
        },
      },
    }),
  );
}

/** Desenha a aba "Como a IA responde" e liga a limpeza dos campos numéricos. */
export function initBehaviorPanel() {
  draw();
  behaviorFields?.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name === 'response_delay_seconds' || target.name === 'handoff_phone')
      digitsOnly(event);
  });
}

/** Atualiza o que aparece na aba conforme o objetivo e os serviços escolhidos. */
export function syncBehaviorVisibility() {
  draw();
}

export function loadBehavior(behavior: RuleBehavior = {}) {
  fallback =
    behavior.unfilled_fallback === 'contato_suporte' ? 'contato_suporte' : 'aguardar_especialista';
  draw();
  for (const field of editableFields(behaviorFields)) {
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
  syncSelects(behaviorFields);
}

export function readBehavior() {
  const saved = existing?.behavior;
  const values: Parts =
    objective === 'qualify_handoff' && saved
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
        (field instanceof HTMLInputElement && field.type === 'number')
          ? Number(field.value.trim())
          : field.value;
    }
  }
  return validateRuleBehavior(values);
}
