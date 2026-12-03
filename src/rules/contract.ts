import type { SupportedChannel } from '../channels/core/channels';
import type { BusinessTeamStructure } from '../shared/types';

export const ruleObjectives = [
  'schedule_service',
  'qualify_handoff',
  'sell_link',
  'support_triage',
] as const;
export type AttendanceObjective = (typeof ruleObjectives)[number];

export const ruleAdaptiveSummaries: Record<
  AttendanceObjective,
  { solo: string; team: string; neutral: string }
> = {
  schedule_service: {
    solo: 'Conduz o contato até um atendimento agendado com você, para um serviço pago ou gratuito.\n\nA IA consulta a disponibilidade na sua Agenda Pazo, organiza os horários e agenda o serviço diretamente com você.',
    team: 'Conduz o contato até um atendimento agendado com sua equipe, para um serviço pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os horários e direciona o contato para um profissional que realiza o serviço.',
    neutral:
      'Conduz o contato até um atendimento agendado com você ou sua equipe, para um serviço pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os horários e direciona o contato para um profissional que realiza o serviço.',
  },
  qualify_handoff: {
    solo: 'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reunião com você.',
    team: 'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reunião com sua equipe.',
    neutral:
      'A IA faz as perguntas que você definir. Se o contato tiver o perfil, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reunião com você ou sua equipe.',
  },
  sell_link: {
    solo: 'A IA conduz o cliente até a compra de um ou mais produtos físicos ou digitais.\n\nQuando o link de pagamento oferece verificação automática, o sistema externo confirma o pagamento. Nos demais casos, você confirma o pagamento antes de liberar o produto.',
    team: 'A IA conduz o cliente até a compra de um ou mais produtos físicos ou digitais.\n\nQuando o link de pagamento oferece verificação automática, o sistema externo confirma o pagamento. Nos demais casos, sua equipe confirma o pagamento antes de liberar o produto.',
    neutral:
      'A IA conduz o cliente até a compra de um ou mais produtos físicos ou digitais.\n\nQuando o link de pagamento oferece verificação automática, o sistema externo confirma o pagamento. Nos demais casos, você ou sua equipe confirma o pagamento antes de liberar o produto.',
  },
  support_triage: {
    solo: 'A IA tira dúvidas e presta suporte aos seus clientes. Ela consulta suas Configurações e todo o seu catálogo de produtos e serviços para responder às perguntas e adaptar o próximo passo à conversa com cada cliente.',
    team: 'A IA presta suporte ao seu negócio. Ela consulta as Configurações e todo o catálogo de produtos e serviços para responder às perguntas e adaptar o próximo passo à conversa com cada cliente.',
    neutral:
      'A IA presta suporte ao seu negócio. Ela consulta as Configurações e todo o catálogo de produtos e serviços para responder às perguntas e adaptar o próximo passo à conversa com cada cliente.',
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
  schedule_service: {
    label: 'Agendar serviço',
    hint: 'A IA marca horários na sua agenda. Ex.: salão, clínica, estúdio, aulas.',
    summary: ruleAdaptiveSummaries.schedule_service.neutral,
  },
  qualify_handoff: {
    label: 'Qualificar e encaminhar',
    hint: 'A IA faz perguntas e passa para você só os contatos com perfil. Ex.: consultoria, imóveis, serviços sob orçamento.',
    summary: ruleAdaptiveSummaries.qualify_handoff.neutral,
  },
  sell_link: {
    label: 'Vender produto',
    hint: 'A IA tira dúvidas e envia o link ou as instruções de pagamento. Ex.: cursos, infoprodutos, produtos físicos.',
    summary: ruleAdaptiveSummaries.sell_link.neutral,
  },
  support_triage: {
    label: 'Prestar suporte geral',
    hint: 'A IA responde dúvidas sobre o negócio e indica o próximo passo. Ex.: atendimento geral, pós-venda.',
    summary: ruleAdaptiveSummaries.support_triage.neutral,
  },
} satisfies Record<AttendanceObjective, { label: string; hint: string; summary: string }>;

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
export const ruleFallbacks = [
  'aguardar_especialista',
  'contato_suporte',
  'avaliacao_presencial',
  'contato_secundario',
  'aguardar_humano',
] as const;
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
  send_secondary_contact_on_finish?: boolean;
};

export type RuleDefinition = { behavior?: RuleBehavior } & (
  | {
      objective_type: 'schedule_service';
      steps: Playbook & { service_ids: string[]; delay_tolerance?: string };
    }
  | {
      objective_type: 'qualify_handoff';
      steps: (Qualifying & { attendance_mode: 'chat'; whatsapp_phone?: string }) | MeetingSteps;
    }
  | { objective_type: 'sell_link'; steps: Playbook & { products: CatalogProductSelection[] } }
  | { objective_type: 'support_triage'; steps: { faq_items: FaqItem[]; escalation_rule?: string } }
);

export type Rule = RuleDefinition & { id: string; name: string; updated_at: string };
export type RuleSummary = Pick<Rule, 'id' | 'name' | 'updated_at' | 'objective_type'>;
export type RuleChannel = {
  channel: SupportedChannel;
  enabled: boolean;
  allow_catalog_actions: boolean;
};
export type ListedRule = RuleSummary & { channels: RuleChannel[] };
export type RuleDetail = Rule & { channels: RuleChannel[] };
export type ResolvedRule = Rule & { professional_active: boolean; catalog_ready?: boolean };
export type RuleImpact = { channel: SupportedChannel; pauses: boolean };
export type RuleConfirmation = { confirmation: string; impact: RuleImpact[] };

export function ruleMeeting(rule?: RuleDefinition | null) {
  return rule?.objective_type === 'qualify_handoff' &&
    rule.steps.attendance_mode === 'local_agenda_with_room_link'
    ? rule.steps
    : null;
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

export function ruleWhatsAppLink(rule?: RuleDefinition | null) {
  if (rule?.objective_type !== 'qualify_handoff' || rule.steps.attendance_mode !== 'chat') return;
  return whatsAppContactLink(rule.steps.whatsapp_phone);
}

export function isServiceBooking(rule?: RuleDefinition | null) {
  return rule?.objective_type === 'schedule_service';
}

export function resolveAttendance(rule: RuleDefinition | null | undefined, agenda: boolean) {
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
      (rule?.objective_type === 'qualify_handoff' && rule.steps.attendance_mode === 'chat') ||
      (rule?.objective_type === 'support_triage' && Boolean(rule.steps.escalation_rule)),
  };
}
