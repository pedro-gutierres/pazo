import type { SupportedChannel } from '../shared/types';
import type { BusinessTeamStructure } from '../shared/types';

export const ruleObjectives = ['booking', 'qualification', 'sales', 'support'] as const;
export type AttendanceObjective = (typeof ruleObjectives)[number];

/** Ajuda de cada objetivo: o que a IA faz, para quem serve e o que precisa estar pronto. */
const objectiveHelp = (does: string, idealFor: string, needs: string) =>
  `${does}\n\nIdeal para: ${idealFor}.\n\nVocê vai precisar: ${needs}.`;

const confirmsPayment = (who: string) =>
  'A IA tira dúvidas sobre os produtos e envia o link ou as instruções de pagamento.\n\n' +
  'Quando o link de pagamento tem verificação automática, a própria plataforma confirma o pagamento. ' +
  `Nos outros casos, ${who} o pagamento antes de liberar o produto.`;

const qualificationNeeds =
  'pelo menos uma pergunta de qualificação. Para marcar reuniões, também a reunião cadastrada como serviço no Catálogo e horários na Agenda';

export const ruleAdaptiveSummaries: Record<
  AttendanceObjective,
  { solo: string; team: string; neutral: string }
> = {
  booking: {
    solo: objectiveHelp(
      'A IA tira dúvidas, mostra os seus horários livres e marca o atendimento com você direto na sua Agenda.',
      'salão, clínica, estúdio, aulas',
      'serviços com duração no Catálogo e seus horários de atendimento',
    ),
    team: objectiveHelp(
      'A IA tira dúvidas, mostra os horários livres da equipe e marca o atendimento com um profissional que faz o serviço.',
      'salão, clínica, estúdio, aulas',
      'serviços com duração no Catálogo e os profissionais com horários em Agenda > Profissionais',
    ),
    neutral: objectiveHelp(
      'A IA tira dúvidas, mostra os horários livres e marca o atendimento na Agenda, com você ou com um profissional da sua equipe.',
      'salão, clínica, estúdio, aulas',
      'serviços com duração no Catálogo e horários na Agenda',
    ),
  },
  qualification: {
    solo: objectiveHelp(
      'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela passa a conversa para você ou marca uma reunião com você.',
      'consultoria, imóveis, serviços sob orçamento',
      qualificationNeeds,
    ),
    team: objectiveHelp(
      'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela passa a conversa para a sua equipe ou marca uma reunião com alguém da equipe.',
      'consultoria, imóveis, serviços sob orçamento',
      qualificationNeeds,
    ),
    neutral: objectiveHelp(
      'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela passa a conversa para você ou sua equipe, ou marca uma reunião.',
      'consultoria, imóveis, serviços sob orçamento',
      qualificationNeeds,
    ),
  },
  sales: {
    solo: objectiveHelp(
      confirmsPayment('você confirma'),
      'cursos, infoprodutos, produtos físicos',
      'produtos no Catálogo, com link ou instruções de pagamento',
    ),
    team: objectiveHelp(
      confirmsPayment('sua equipe confirma'),
      'cursos, infoprodutos, produtos físicos',
      'produtos no Catálogo, com link ou instruções de pagamento',
    ),
    neutral: objectiveHelp(
      confirmsPayment('você ou sua equipe confirma'),
      'cursos, infoprodutos, produtos físicos',
      'produtos no Catálogo, com link ou instruções de pagamento',
    ),
  },
  support: {
    solo: objectiveHelp(
      'A IA tira as dúvidas dos seus clientes com base nas suas Configurações e no seu Catálogo e indica o próximo passo de cada conversa.',
      'atendimento geral, pós-venda',
      'pelo menos uma pergunta frequente com a resposta',
    ),
    team: objectiveHelp(
      'A IA tira as dúvidas dos clientes com base nas Configurações e no Catálogo do negócio e indica o próximo passo de cada conversa.',
      'atendimento geral, pós-venda',
      'pelo menos uma pergunta frequente com a resposta',
    ),
    neutral: objectiveHelp(
      'A IA tira as dúvidas dos clientes com base nas Configurações e no Catálogo do negócio e indica o próximo passo de cada conversa.',
      'atendimento geral, pós-venda',
      'pelo menos uma pergunta frequente com a resposta',
    ),
  },
};

export function ruleObjectiveSummary(
  key: AttendanceObjective,
  teamStructure?: BusinessTeamStructure | null,
): string {
  const variant = teamStructure === 'solo' ? 'solo' : teamStructure === 'team' ? 'team' : 'neutral';
  return ruleAdaptiveSummaries[key][variant];
}

export const ruleDescriptions = {
  booking: {
    label: 'Agendar serviço',
    summary: ruleAdaptiveSummaries.booking.neutral,
  },
  qualification: {
    label: 'Qualificar e encaminhar',
    summary: ruleAdaptiveSummaries.qualification.neutral,
  },
  sales: {
    label: 'Vender produto',
    summary: ruleAdaptiveSummaries.sales.neutral,
  },
  support: {
    label: 'Prestar suporte geral',
    summary: ruleAdaptiveSummaries.support.neutral,
  },
} satisfies Record<AttendanceObjective, { label: string; summary: string }>;

export const playbookLimits = {
  qualification_questions: 10,
  objections: 20,
  faq_items: 30,
  catalog_items: 10,
} as const;
export const ruleTextLimits = {
  short: 300,
  answer: 1000,
  long: 2000,
  guidance: 500,
  name: 120,
  url: 2048,
  roomUrl: 986,
} as const;

type FaqItem = { question: string; answer: string; target_id?: string };
type Playbook = {
  objections?: { trigger: string; response: string; target_id?: string }[];
  faq_items?: FaqItem[];
};
export type CatalogProductSelection = { id: string; guidance?: string };
type Qualifying = Playbook & { qualification_questions: string[] };
export const meetingSchedulingPolicies = ['customer_preference', 'earliest_available'] as const;
export type MeetingSchedulingPolicy = (typeof meetingSchedulingPolicies)[number];

export type MeetingSteps = Qualifying & {
  attendance_mode: 'local_agenda_with_room_link';
  service_id: string;
  professional_ids: number[];
  scheduling_policy: MeetingSchedulingPolicy;
  room_link: string;
  outside_hours_instruction?: string;
};

export const ruleTones = ['acolhedor', 'sofisticado', 'tecnico'] as const;
export const rulePriceStrategies = [
  'nunca',
  'direto',
  'avaliacao',
  'a_partir_de',
  'tabela_fixa',
  'valor_produto',
] as const;
export const ruleFallbacks = ['aguardar_especialista', 'contato_suporte'] as const;
export const ruleBehaviorTextLimits = {
  voice_id: 128,
  handoff_phone: 32,
  prices_note: 700,
  message_style: 500,
  emoji_style: 500,
  booking_guidance: 500,
  custom_instructions: 700,
  advanced_prompt: 4000,
} as const;

export type RuleBehavior = Partial<Record<keyof typeof ruleBehaviorTextLimits, string>> & {
  effort?: 'auto' | 'low' | 'medium';
  tone?: (typeof ruleTones)[number];
  response_delay_seconds?: number;
  voice_replies?: boolean;
  split_messages?: boolean;
  price_strategy?: (typeof rulePriceStrategies)[number];
  unfilled_fallback?: (typeof ruleFallbacks)[number];
};

type ServiceBooking = Playbook & { service_ids: string[]; delay_tolerance?: string };
type Qualification =
  | (Qualifying & { attendance_mode: 'chat'; whatsapp_phone?: string })
  | MeetingSteps;
type ProductSales = Playbook & { products: CatalogProductSelection[] };
type SupportPlaybook = { faq_items: FaqItem[]; escalation_rule?: string };
type OrdersAttendanceSteps = {
  vertical: 'orders';
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  min_order_cents: number;
  prep_time_minutes: number;
  order_hours: string;
  accepts_cash_change: boolean;
  accepts_pay_on_delivery: boolean;
  pix_key: string;
  pix_recipient_name: string;
  max_concurrent_orders: number | null;
  suggest_upsell: boolean;
  pre_order_enabled: boolean;
  pre_order_min_hours: number;
  pre_order_deposit_percent: number;
  faq_items?: FaqItem[];
};

type QuotesAttendanceSteps = {
  vertical: 'quotes';
  validity_days: number;
  conditions: string;
  deposit_percent: number;
  pix_key: string;
  pix_recipient_name: string;
  follow_up: boolean;
  faq_items?: FaqItem[];
};

export type AttendanceDefinition = {
  behavior?: RuleBehavior;
  steps:
    | ServiceBooking
    | Qualification
    | ProductSales
    | SupportPlaybook
    | OrdersAttendanceSteps
    | QuotesAttendanceSteps;
};

export type RuleDefinition = AttendanceDefinition;

export function attendanceFormKind(steps: object): AttendanceObjective {
  if ('service_ids' in steps) return 'booking';
  if ('products' in steps) return 'sales';
  if ('qualification_questions' in steps || 'attendance_mode' in steps) return 'qualification';
  return 'support';
}

export function bookingSteps(attendance?: AttendanceDefinition | null) {
  const steps = attendance?.steps;
  return steps && 'service_ids' in steps ? steps : undefined;
}

export function qualificationSteps(attendance?: AttendanceDefinition | null) {
  const steps = attendance?.steps;
  return steps && 'qualification_questions' in steps ? steps : undefined;
}

export function productSteps(attendance?: AttendanceDefinition | null) {
  const steps = attendance?.steps;
  return steps && 'products' in steps ? steps : undefined;
}

export function supportSteps(attendance?: AttendanceDefinition | null) {
  const steps = attendance?.steps;
  return steps &&
    !(
      'service_ids' in steps ||
      'qualification_questions' in steps ||
      'products' in steps ||
      'vertical' in steps
    )
    ? steps
    : undefined;
}

export type Rule = RuleDefinition & { id: string; name: string; updated_at: string };
export type RuleSummary = Pick<Rule, 'id' | 'name' | 'updated_at'> & { kind: AttendanceObjective };
export type RuleChannel = {
  channel: SupportedChannel;
  enabled: boolean;
  allow_catalog_actions: boolean;
};
export type ListedRule = RuleSummary & { channels: RuleChannel[] };
export type RuleDetail = Rule & { channels: RuleChannel[] };
export type ResolvedRule = AttendanceDefinition &
  Pick<RuleSummary, 'id' | 'name' | 'updated_at'> & {
    professional_active: boolean;
    catalog_ready?: boolean;
    allow_catalog_actions?: boolean;
  };
export type RuleImpact = { channel: SupportedChannel; pauses: boolean };
export type RuleConfirmation = { confirmation: string; impact: RuleImpact[] };

export function ruleMeeting(rule?: AttendanceDefinition | null) {
  const steps = qualificationSteps(rule);
  return steps?.attendance_mode === 'local_agenda_with_room_link' ? steps : null;
}

export function meetingAllowsProfessional(meeting: ReturnType<typeof ruleMeeting>, id: number) {
  return !meeting || meeting.professional_ids.includes(id);
}

export function whatsAppContactLink(raw?: string, message?: string) {
  if (!raw || !/^[+\d ().-]+$/.test(raw.trim())) return;
  const digits = raw.replace(/\D/g, '');
  const phone = !raw.trim().startsWith('+') && /^\d{10,11}$/.test(digits) ? '55' + digits : digits;
  if (!/^[1-9]\d{9,14}$/.test(phone)) return;
  return 'https://wa.me/' + phone + (message ? '?text=' + encodeURIComponent(message) : '');
}

export function ruleWhatsAppLink(rule?: AttendanceDefinition | null) {
  const steps = qualificationSteps(rule);
  if (steps?.attendance_mode === 'chat') return whatsAppContactLink(steps.whatsapp_phone);
}

export function isServiceBooking(rule?: AttendanceDefinition | null) {
  return Boolean(bookingSteps(rule));
}

export function resolveAttendance(
  rule: AttendanceDefinition | null | undefined,
  agenda: boolean,
  hasEscalation = false,
) {
  const attendance = rule?.behavior;
  const delay = attendance?.response_delay_seconds;
  const meeting = ruleMeeting(rule);
  const requiresAgenda = isServiceBooking(rule) || Boolean(meeting);
  return {
    ...attendance,
    response_delay_seconds: Number.isInteger(delay) ? Math.min(180, Math.max(0, delay!)) : 90,
    split_messages: attendance?.split_messages === true,
    requiresAgenda,
    canSchedule: agenda && requiresAgenda,
    canHandoff:
      qualificationSteps(rule)?.attendance_mode === 'chat' ||
      Boolean(supportSteps(rule)?.escalation_rule) ||
      hasEscalation,
  };
}

export interface RulesListResponse {
  rules: ListedRule[];
}

export interface RuleDetailResponse {
  rule: RuleDetail;
}
