import {
  ruleObjectives,
  ruleTextLimits as limits,
  playbookLimits,
  ruleBehaviorTextLimits,
  ruleTones,
  ruleVoicePercentages,
  rulePriceStrategies,
  ruleFallbacks,
  meetingSchedulingPolicies,
  type RuleBehavior,
  type RuleDefinition,
} from './contract';

export class RuleInputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function inputObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new RuleInputError(label + ' inválido.');
  return value as Record<string, unknown>;
}

export function text(
  value: unknown,
  max: number,
  label: string,
  optional: true,
): string | undefined;
export function text(value: unknown, max: number, label: string, optional?: false): string;
export function text(value: unknown, max: number, label: string, optional = false) {
  if (optional && (value == null || (typeof value === 'string' && !value.trim()))) return;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new RuleInputError(`Informe ${label} com até ${max} caracteres.`);
  }
  return value.trim();
}

export function expectFields(input: Record<string, unknown>, fields: string[]) {
  if (Object.keys(input).some((key) => !fields.includes(key)))
    throw new RuleInputError('Há campos que não se aplicam a esta configuração.');
}

function list(
  value: unknown,
  key: keyof typeof playbookLimits,
  label: string,
  required = false,
): unknown[] {
  if (value == null && !required) return [];
  if (!Array.isArray(value) || value.length > playbookLimits[key] || (required && !value.length)) {
    throw new RuleInputError(
      `Informe ${required ? 'de 1 a' : 'até'} ${playbookLimits[key]} ${label}.`,
    );
  }
  return value;
}

function faq(value: unknown, required = false) {
  return list(value, 'faq_items', 'perguntas frequentes', required).map((item) => {
    const row = inputObject(item, 'Item de FAQ');
    expectFields(row, ['question', 'answer', 'target_id']);
    const target_id = text(row.target_id, limits.name, 'o item relacionado', true);
    return {
      question: text(row.question, limits.short, 'a pergunta frequente'),
      answer: text(row.answer, limits.answer, 'a resposta'),
      ...(target_id ? { target_id } : {}),
    };
  });
}

export function ruleWebUrl(value: unknown, limit: number = limits.url): string | undefined {
  if (typeof value !== 'string') return;
  const raw = value.trim();
  if (!raw || raw.length > limits.url) return;
  try {
    const url = new URL(raw);
    if (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.href.length <= limit
    )
      return url.href;
  } catch {}
}

function link(value: unknown, label: string, limit: number = limits.url) {
  const url = ruleWebUrl(value, limit);
  if (!url)
    throw new RuleInputError(
      `Informe um link HTTP ou HTTPS válido para ${label}, com até ${limit} caracteres.`,
    );
  return url;
}

export function validRuleName(value: unknown) {
  return text(value, limits.name, 'o nome da regra');
}

export function catalogId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value))
    throw new RuleInputError('Item do catálogo inválido.');
  return value;
}

function handoffPhone(value: unknown, label: string) {
  const raw = text(value, ruleBehaviorTextLimits.handoff_phone, label, true);
  if (!raw) return;
  const digits = raw.replace(/\D+/g, '');
  if (digits.length < 10 || digits.length > 13)
    throw new RuleInputError('Informe um celular com DDD válido para encaminhamento.');
  return digits;
}

function uniqueSelection<T>(
  value: unknown,
  label: string,
  parse: (value: unknown) => T,
  id: (item: T) => string,
): T[] {
  const parsed = list(value, 'catalog_items', label, true).map(parse);
  if (new Set(parsed.map(id)).size !== parsed.length)
    throw new RuleInputError('Selecione cada item apenas uma vez.');
  return parsed;
}

export function validateRuleBehavior(value: unknown = {}): RuleBehavior {
  const behavior = inputObject(value, 'Comportamento da regra');
  const booleanKeys = [
    'voice_replies',
    'split_messages',
    'send_secondary_contact_on_finish',
  ] as const;
  const textKeys = Object.keys(ruleBehaviorTextLimits) as (keyof typeof ruleBehaviorTextLimits)[];
  expectFields(behavior, [
    'tone',
    'response_delay_seconds',
    'voice_reply_percentage',
    'price_strategy',
    'unfilled_fallback',
    ...booleanKeys,
    ...textKeys,
  ]);
  const delay = behavior.response_delay_seconds;
  if (
    delay !== undefined &&
    (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 180)
  ) {
    throw new RuleInputError('Informe uma espera inteira de 0 a 180 segundos.');
  }
  const voiceRatio = behavior.voice_reply_percentage;
  if (
    voiceRatio !== undefined &&
    !ruleVoicePercentages.includes(voiceRatio as (typeof ruleVoicePercentages)[number])
  ) {
    throw new RuleInputError('Frequência de resposta em voz inválida.');
  }
  const choice = <T extends string>(field: string, values: readonly T[], label: string) => {
    if (behavior[field] === undefined) return undefined;
    const found = values.find((item) => item === behavior[field]);
    if (found === undefined) throw new RuleInputError(label + ' inválido.');
    return found;
  };
  const result: RuleBehavior = {
    tone: choice('tone', ruleTones, 'Tom'),
    price_strategy: choice('price_strategy', rulePriceStrategies, 'Comportamento de preços'),
    unfilled_fallback: choice('unfilled_fallback', ruleFallbacks, 'Encaminhamento'),
    response_delay_seconds: typeof delay === 'number' ? delay : undefined,
    voice_reply_percentage:
      typeof voiceRatio === 'number'
        ? (voiceRatio as (typeof ruleVoicePercentages)[number])
        : undefined,
  };
  for (const key of booleanKeys) {
    const enabled = behavior[key];
    if (enabled === undefined) continue;
    if (typeof enabled !== 'boolean') throw new RuleInputError('Opção inválida: ' + key + '.');
    result[key] = enabled;
  }
  for (const key of textKeys) {
    result[key] =
      key === 'handoff_phone'
        ? handoffPhone(behavior[key], key)
        : text(behavior[key], ruleBehaviorTextLimits[key], key, true);
  }
  return result;
}

export function validateRuleDefinition(objective: unknown, value: unknown): RuleDefinition {
  const objective_type = ruleObjectives.find((candidate) => candidate === objective);
  if (!objective_type) throw new RuleInputError('Escolha um objetivo válido.');
  const steps = inputObject(value, 'Formulário da regra');
  const playbookFields = ['objections', 'faq_items'];
  function playbook() {
    const objections = list(steps.objections, 'objections', 'objeções').map((item) => {
      const row = inputObject(item, 'Objeção');
      expectFields(row, ['trigger', 'response', 'target_id']);
      const target_id = text(row.target_id, limits.name, 'o item relacionado', true);
      return {
        trigger: text(row.trigger, limits.short, 'a objeção'),
        response: text(row.response, limits.answer, 'a resposta à objeção'),
        ...(target_id ? { target_id } : {}),
      };
    });
    return { objections, faq_items: faq(steps.faq_items) };
  }

  switch (objective_type) {
    case 'schedule_service': {
      expectFields(steps, [...playbookFields, 'service_ids', 'delay_tolerance']);
      const delay_tolerance = text(
        steps.delay_tolerance,
        limits.long,
        'a política de atrasos',
        true,
      );
      return {
        objective_type,
        steps: {
          ...playbook(),
          service_ids: uniqueSelection(steps.service_ids, 'serviços', catalogId, (id) => id),
          ...(delay_tolerance ? { delay_tolerance } : {}),
        },
      };
    }
    case 'qualify_handoff': {
      const { attendance_mode } = steps;
      if (attendance_mode !== 'chat' && attendance_mode !== 'local_agenda_with_room_link') {
        throw new RuleInputError('Escolha como encaminhar ou agendar.');
      }
      const baseFields = [...playbookFields, 'attendance_mode', 'qualification_questions'];
      const base = {
        ...playbook(),
        qualification_questions: list(
          steps.qualification_questions,
          'qualification_questions',
          'perguntas de qualificação',
          true,
        ).map((question) => text(question, limits.short, 'a pergunta de qualificação')),
      };
      if (attendance_mode === 'chat') {
        expectFields(steps, [...baseFields, 'whatsapp_phone']);
        const whatsapp_phone = handoffPhone(
          steps.whatsapp_phone,
          'o número de WhatsApp para encaminhamento',
        );
        return {
          objective_type,
          steps: { ...base, attendance_mode, ...(whatsapp_phone ? { whatsapp_phone } : {}) },
        };
      }
      expectFields(steps, [
        ...baseFields,
        'service_id',
        'professional_ids',
        'scheduling_policy',
        'room_link',
        'outside_hours_instruction',
      ]);
      const service_id = catalogId(steps.service_id);
      const room_link = link(steps.room_link, 'a sala', limits.roomUrl);
      const { professional_ids } = steps;
      if (
        !Array.isArray(professional_ids) ||
        !professional_ids.length ||
        professional_ids.some((id) => !Number.isSafeInteger(id) || id < 1) ||
        new Set(professional_ids).size !== professional_ids.length
      ) {
        throw new RuleInputError('Selecione um ou mais closers cadastrados na Agenda.');
      }
      const scheduling_policy = meetingSchedulingPolicies.find(
        (policy) => policy === steps.scheduling_policy,
      );
      if (!scheduling_policy)
        throw new RuleInputError('Escolha como definir o dia e o horário da reunião.');
      const outside_hours_instruction = text(
        steps.outside_hours_instruction,
        limits.long,
        'a orientação fora do expediente',
        true,
      );
      return {
        objective_type,
        steps: {
          ...base,
          attendance_mode,
          service_id,
          professional_ids,
          scheduling_policy,
          room_link,
          ...(outside_hours_instruction ? { outside_hours_instruction } : {}),
        },
      };
    }
    case 'sell_link': {
      expectFields(steps, [...playbookFields, 'products']);
      const products = uniqueSelection(
        steps.products,
        'produtos',
        (item) => {
          const row = inputObject(item, 'Produto');
          expectFields(row, ['id', 'guidance']);
          const guidance = text(row.guidance, limits.guidance, 'a orientação do produto', true);
          return { id: catalogId(row.id), ...(guidance ? { guidance } : {}) };
        },
        (item) => item.id,
      );
      return { objective_type, steps: { ...playbook(), products } };
    }
    case 'support_triage': {
      expectFields(steps, ['faq_items', 'escalation_rule']);
      const escalation_rule = text(
        steps.escalation_rule,
        limits.long,
        'a regra de encaminhamento',
        true,
      );
      return {
        objective_type,
        steps: {
          faq_items: faq(steps.faq_items, true),
          ...(escalation_rule ? { escalation_rule } : {}),
        },
      };
    }
  }
}
