import { conversionUrl } from './channel-config';
import { durationMinutes } from './dates';
import { funnelObjectives, funnelTextLimits as limits, playbookLimits, type FunnelDefinition } from './funnel-contract';

export class FunnelInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function inputObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FunnelInputError(label + ' inválido.');
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, label: string, optional: true): string | undefined;
function text(value: unknown, max: number, label: string, optional?: false): string;
function text(value: unknown, max: number, label: string, optional = false) {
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
    expectFields(row, ['question', 'answer']);
    return { question: text(row.question, limits.short, 'a pergunta frequente'), answer: text(row.answer, limits.answer, 'a resposta') };
  });
}

function link(value: unknown, label: string, limit: number = limits.url) {
  const url = conversionUrl(typeof value === 'string' ? value.trim() : value);
  if (!url || url.length > limit) throw new FunnelInputError(`Informe um link HTTP ou HTTPS válido para ${label}, com até ${limit} caracteres.`);
  return url;
}

export function validFunnelName(value: unknown) {
  return text(value, limits.name, 'o nome do funil');
}

export function validateFunnelDefinition(objective: unknown, value: unknown): FunnelDefinition {
  const objective_type = funnelObjectives.find(candidate => candidate === objective);
  if (!objective_type) throw new FunnelInputError('Escolha um objetivo válido.');
  const steps = inputObject(value, 'Formulário do funil');
  const playbookFields = ['objections', 'faq_items'];
  function playbook() {
    const objections = list(steps.objections, 'objections', 'objeções').map(item => {
      const row = inputObject(item, 'Objeção');
      expectFields(row, ['trigger', 'response']);
      return { trigger: text(row.trigger, limits.short, 'a objeção'), response: text(row.response, limits.answer, 'a resposta à objeção') };
    });
    return { objections, faq_items: faq(steps.faq_items) };
  }

  switch (objective_type) {
    case 'schedule_paid': {
      expectFields(steps, [...playbookFields, 'price', 'charge_timing', 'payment_methods', 'delay_tolerance']);
      const { charge_timing } = steps;
      if (charge_timing !== 'antes' && charge_timing !== 'na_hora') throw new FunnelInputError('Escolha o momento da cobrança.');
      return { objective_type, steps: { ...playbook(), charge_timing, price: text(steps.price, limits.short, 'o valor do atendimento'),
        payment_methods: text(steps.payment_methods, limits.long, 'as formas de pagamento', true),
        delay_tolerance: text(steps.delay_tolerance, limits.long, 'a política de atrasos', true) } };
    }
    case 'schedule_free':
      expectFields(steps, [...playbookFields, 'invite_text']);
      return { objective_type, steps: { ...playbook(), invite_text: text(steps.invite_text, limits.long, 'o texto do convite') } };
    case 'qualify_handoff': {
      const { attendance_mode } = steps;
      if (attendance_mode !== 'chat' && attendance_mode !== 'local_agenda' && attendance_mode !== 'local_agenda_with_room_link') {
        throw new FunnelInputError('Escolha como encaminhar ou agendar.');
      }
      const baseFields = [...playbookFields, 'attendance_mode', 'qualification_questions', 'handoff_rules'];
      const base = { ...playbook(), handoff_rules: text(steps.handoff_rules, limits.long, 'as regras de encaminhamento', true),
        qualification_questions: list(steps.qualification_questions, 'qualification_questions', 'perguntas de qualificação', true)
          .map(question => text(question, limits.short, 'a pergunta de qualificação')) };
      if (attendance_mode === 'chat') {
        expectFields(steps, baseFields);
        return { objective_type, steps: { ...base, attendance_mode } };
      }
      const meetingFields = [...baseFields, 'professional_id', 'duration', 'outside_hours_instruction'];
      const { professional_id } = steps;
      const minutes = durationMinutes(steps.duration);
      if (typeof professional_id !== 'number' || !Number.isSafeInteger(professional_id) || professional_id < 1) {
        throw new FunnelInputError('Escolha um profissional cadastrado na Agenda.');
      }
      if (minutes === null) throw new FunnelInputError('Informe uma duração de 1 a 720 minutos.');
      const meeting = { ...base, professional_id, duration: `${minutes} min`,
        outside_hours_instruction: text(steps.outside_hours_instruction, limits.long, 'a orientação fora do expediente', true) };
      if (attendance_mode === 'local_agenda_with_room_link') {
        expectFields(steps, [...meetingFields, 'room_link']);
        return { objective_type, steps: { ...meeting, attendance_mode, room_link: link(steps.room_link, 'a sala', limits.roomUrl) } };
      }
      expectFields(steps, meetingFields);
      return { objective_type, steps: { ...meeting, attendance_mode } };
    }
    case 'sell_link':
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
