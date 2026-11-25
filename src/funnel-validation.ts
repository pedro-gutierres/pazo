import { funnelObjectives, funnelTextLimits as limits, playbookLimits, funnelBehaviorTextLimits, funnelTones, funnelVoicePercentages, funnelPriceStrategies, funnelFallbacks, meetingSchedulingPolicies, type FunnelBehavior, type FunnelDefinition } from './funnel-contract';

export class FunnelInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function inputObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FunnelInputError(label + ' inválido.');
  return value as Record<string, unknown>;
}

export function text(value: unknown, max: number, label: string, optional: true): string | undefined;
export function text(value: unknown, max: number, label: string, optional?: false): string;
export function text(value: unknown, max: number, label: string, optional = false) {
  if (optional && (value == null || typeof value === 'string' && !value.trim())) return;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new FunnelInputError(`Informe ${label} com até ${max} caracteres.`);
  }
  return value.trim();
}

export function expectFields(input: Record<string, unknown>, fields: string[]) {
  if (Object.keys(input).some(key => !fields.includes(key))) throw new FunnelInputError('Há campos que não se aplicam a esta configuração.');
}

function list(value: unknown, key: keyof typeof playbookLimits, label: string, required = false): unknown[] {
  if (value == null && !required) return [];
  if (!Array.isArray(value) || value.length > playbookLimits[key] || required && !value.length) {
    throw new FunnelInputError(`Informe ${required ? 'de 1 a' : 'até'} ${playbookLimits[key]} ${label}.`);
  }
  return value;
}

function faq(value: unknown, required = false) {
  return list(value, 'faq_items', 'perguntas frequentes', required).map(item => {
    const row = inputObject(item, 'Item de FAQ');
    expectFields(row, ['question', 'answer', 'target_id']);
    const target_id = text(row.target_id, limits.name, 'o item relacionado', true);
    return { question: text(row.question, limits.short, 'a pergunta frequente'), answer: text(row.answer, limits.answer, 'a resposta'), ...(target_id ? { target_id } : {}) };
  });
}

export function funnelWebUrl(value: unknown, limit: number = limits.url): string | undefined {
  if (typeof value !== 'string') return;
  const raw = value.trim();
  if (!raw || raw.length > limits.url) return;
  try {
    const url = new URL(raw);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= limit) return url.href;
  } catch {}
}

function link(value: unknown, label: string, limit: number = limits.url) {
  const url = funnelWebUrl(value, limit);
  if (!url) throw new FunnelInputError(`Informe um link HTTP ou HTTPS válido para ${label}, com até ${limit} caracteres.`);
  return url;
}

export function validFunnelName(value: unknown) {
  return text(value, limits.name, 'o nome do funil');
}

export function catalogId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(value)) throw new FunnelInputError('Item do catálogo inválido.');
  return value;
}

function handoffPhone(value: unknown, label: string) {
  const raw = text(value, funnelBehaviorTextLimits.handoff_phone, label, true);
  if (!raw) return;
  const digits = raw.replace(/\D+/g, '');
  if (digits.length < 10 || digits.length > 13) throw new FunnelInputError('Informe um celular com DDD válido para encaminhamento.');
  return digits;
}

function uniqueSelection<T>(value: unknown, label: string, parse: (value: unknown) => T, id: (item: T) => string): T[] {
  const parsed = list(value, 'conversion_offers', label, true).map(parse);
  if (new Set(parsed.map(id)).size !== parsed.length) throw new FunnelInputError('Selecione cada item apenas uma vez.');
  return parsed;
}

export function validateFunnelBehavior(value: unknown = {}): FunnelBehavior {
  const behavior = inputObject(value, 'Comportamento do funil');
  const booleanKeys = ['voice_replies', 'split_messages', 'send_secondary_contact_on_finish'] as const;
  const textKeys = Object.keys(funnelBehaviorTextLimits) as (keyof typeof funnelBehaviorTextLimits)[];
  expectFields(behavior, ['tone', 'response_delay_seconds', 'voice_reply_percentage', 'price_strategy', 'unfilled_fallback', ...booleanKeys, ...textKeys]);
  const delay = behavior.response_delay_seconds;
  if (delay !== undefined && (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 180)) {
    throw new FunnelInputError('Informe uma espera inteira de 0 a 180 segundos.');
  }
  const voiceRatio = behavior.voice_reply_percentage;
  if (voiceRatio !== undefined && !funnelVoicePercentages.includes(voiceRatio as typeof funnelVoicePercentages[number])) {
    throw new FunnelInputError('Frequência de resposta em voz inválida.');
  }
  const choice = <T extends string>(field: string, values: readonly T[], label: string) => {
    if (behavior[field] === undefined) return undefined;
    const found = values.find(item => item === behavior[field]);
    if (found === undefined) throw new FunnelInputError(label + ' inválido.');
    return found;
  };
  const result: FunnelBehavior = {
    tone: choice('tone', funnelTones, 'Tom'),
    price_strategy: choice('price_strategy', funnelPriceStrategies, 'Comportamento de preços'),
    unfilled_fallback: choice('unfilled_fallback', funnelFallbacks, 'Encaminhamento'),
    response_delay_seconds: typeof delay === 'number' ? delay : undefined,
    voice_reply_percentage: typeof voiceRatio === 'number' ? (voiceRatio as typeof funnelVoicePercentages[number]) : undefined,
  };
  for (const key of booleanKeys) {
    const enabled = behavior[key];
    if (enabled === undefined) continue;
    if (typeof enabled !== 'boolean') throw new FunnelInputError('Opção inválida: ' + key + '.');
    result[key] = enabled;
  }
  for (const key of textKeys) {
    result[key] = key === 'handoff_phone' ? handoffPhone(behavior[key], key) : text(behavior[key], funnelBehaviorTextLimits[key], key, true);
  }
  return result;
}

export function validateFunnelDefinition(objective: unknown, value: unknown, allowUnlinkedMeeting = false): FunnelDefinition {
  const objective_type = funnelObjectives.find(candidate => candidate === objective);
  if (!objective_type) throw new FunnelInputError('Escolha um objetivo válido.');
  const steps = inputObject(value, 'Formulário do funil');
  const playbookFields = ['objections', 'faq_items'];
  function playbook() {
    const objections = list(steps.objections, 'objections', 'objeções').map(item => {
      const row = inputObject(item, 'Objeção');
      expectFields(row, ['trigger', 'response', 'target_id']);
      const target_id = text(row.target_id, limits.name, 'o item relacionado', true);
      return { trigger: text(row.trigger, limits.short, 'a objeção'), response: text(row.response, limits.answer, 'a resposta à objeção'), ...(target_id ? { target_id } : {}) };
    });
    return { objections, faq_items: faq(steps.faq_items) };
  }

  switch (objective_type) {
    case 'schedule_paid': {
      expectFields(steps, [...playbookFields, steps.service_ids === undefined ? 'price' : 'service_ids', 'charge_timing', 'payment_methods', 'delay_tolerance']);
      const { charge_timing } = steps;
      if (charge_timing !== 'antes' && charge_timing !== 'na_hora') throw new FunnelInputError('Escolha o momento da cobrança.');
      const service = steps.service_ids === undefined ? { price: text(steps.price, limits.short, 'o valor do atendimento') }
        : { service_ids: uniqueSelection(steps.service_ids, 'serviços', catalogId, id => id) };
      return { objective_type, steps: { ...playbook(), charge_timing, ...service,
        payment_methods: text(steps.payment_methods, limits.long, 'as formas de pagamento', true),
        delay_tolerance: text(steps.delay_tolerance, limits.long, 'a política de atrasos', true) } };
    }
    case 'schedule_free':
      expectFields(steps, [...playbookFields, 'invite_text', 'service_ids']);
      return { objective_type, steps: { ...playbook(),
        invite_text: steps.service_ids !== undefined ? (text(steps.invite_text, limits.long, 'o texto do convite', true) ?? '') : text(steps.invite_text, limits.long, 'o texto do convite'),
        ...(steps.service_ids === undefined ? {} : { service_ids: uniqueSelection(steps.service_ids, 'serviços', catalogId, id => id) }) } };
    case 'qualify_handoff': {
      const { attendance_mode } = steps;
      if (attendance_mode !== 'chat' && attendance_mode !== 'local_agenda' && attendance_mode !== 'local_agenda_with_room_link') {
        throw new FunnelInputError('Escolha como encaminhar ou agendar.');
      }
      // Older saved configurations may still include handoff_rules.
      const baseFields = [...playbookFields, 'attendance_mode', 'qualification_questions', 'handoff_rules'];
      const base = { ...playbook(),
        qualification_questions: list(steps.qualification_questions, 'qualification_questions', 'perguntas de qualificação', true)
          .map(question => text(question, limits.short, 'a pergunta de qualificação')) };
      if (attendance_mode === 'chat') {
        expectFields(steps, [...baseFields, 'whatsapp_phone']);
        const whatsapp_phone = handoffPhone(steps.whatsapp_phone, 'o número de WhatsApp para encaminhamento');
        return { objective_type, steps: { ...base, attendance_mode, ...(whatsapp_phone ? { whatsapp_phone } : {}) } };
      }
      const meetingFields = [...baseFields, 'professional_id', 'service_id', 'outside_hours_instruction',
        ...(allowUnlinkedMeeting ? ['duration'] : [])];
      const professional_id = typeof steps.professional_id === 'number' ? steps.professional_id : null;
      if (professional_id === null ? steps.professional_id != null : !Number.isSafeInteger(professional_id) || professional_id < 1) {
        throw new FunnelInputError('Escolha um profissional cadastrado na Agenda.');
      }
      const service_id = steps.service_id == null && allowUnlinkedMeeting ? null : catalogId(steps.service_id);
      const meeting = { ...base, service_id,
        outside_hours_instruction: text(steps.outside_hours_instruction, limits.long, 'a orientação fora do expediente', true) };
      if (attendance_mode === 'local_agenda_with_room_link') {
        expectFields(steps, [...meetingFields, 'room_link', 'professional_ids', 'scheduling_policy']);
        const room_link = link(steps.room_link, 'a sala', limits.roomUrl);
        if (steps.professional_ids !== undefined || steps.scheduling_policy !== undefined) {
          const { professional_ids } = steps;
          if (!Array.isArray(professional_ids) || !professional_ids.length
            || professional_id !== null || professional_ids.some(id => !Number.isSafeInteger(id) || id < 1)
            || new Set(professional_ids).size !== professional_ids.length) {
            throw new FunnelInputError('Selecione um ou mais closers cadastrados na Agenda.');
          }
          const scheduling_policy = meetingSchedulingPolicies.find(policy => policy === steps.scheduling_policy);
          if (!scheduling_policy) throw new FunnelInputError('Escolha como definir o dia e o horário da reunião.');
          return { objective_type, steps: { ...base, service_id, attendance_mode, professional_id: null,
            professional_ids, scheduling_policy, room_link } };
        }
        return { objective_type, steps: { ...meeting, attendance_mode, professional_id, room_link } };
      }
      if (professional_id === null) throw new FunnelInputError('Escolha um profissional cadastrado na Agenda.');
      expectFields(steps, meetingFields);
      return { objective_type, steps: { ...meeting, attendance_mode, professional_id } };
    }
    case 'sell_link':
      if (steps.products !== undefined) {
        expectFields(steps, [...playbookFields, 'products']);
        const products = uniqueSelection(steps.products, 'produtos', item => {
          const row = inputObject(item, 'Produto');
          expectFields(row, ['id', 'guidance']);
          return { id: catalogId(row.id), guidance: text(row.guidance, limits.guidance, 'a orientação do produto', true) };
        }, item => item.id);
        return { objective_type, steps: { ...playbook(), products } };
      }
      expectFields(steps, [...playbookFields, 'conversion_offers']);
      return { objective_type, steps: { ...playbook(), conversion_offers: list(steps.conversion_offers, 'conversion_offers', 'ofertas', true).map(item => {
        const row = inputObject(item, 'Oferta');
        expectFields(row, ['name', 'url', 'guidance']);
        return { name: text(row.name, limits.name, 'o nome da oferta'), url: link(row.url, 'a oferta'),
          guidance: text(row.guidance, limits.guidance, 'a orientação da oferta', true) };
      }) } };
    case 'support_triage':
      expectFields(steps, ['faq_items', 'escalation_rule']);
      return { objective_type, steps: { faq_items: faq(steps.faq_items, true),
        escalation_rule: text(steps.escalation_rule, limits.long, 'a regra de encaminhamento', true) } };
  }
}
