import type { SupportedChannel } from './channels';

export const funnelObjectives = ['schedule_paid', 'schedule_free', 'qualify_handoff', 'sell_link', 'support_triage'] as const;
export type AttendanceObjective = typeof funnelObjectives[number];

export const funnelDescriptions = {
  schedule_paid: {
    label: 'Agendar atendimento pago', summary: 'Informe as condições de pagamento e reserve um horário na Agenda.',
    example: 'Olá! Quanto custa o atendimento? Quero marcar um horário.',
  },
  schedule_free: {
    label: 'Agendar atendimento gratuito', summary: 'Convide o contato para uma cortesia e reserve um horário na Agenda.',
    example: 'Olá! Como faço para marcar uma avaliação gratuita?',
  },
  qualify_handoff: {
    label: 'Qualificar e encaminhar', summary: 'Faça perguntas de qualificação e transfira a conversa ou agende uma reunião com a equipe.',
    example: 'Olá! Tenho interesse. Como funciona o atendimento?',
  },
  sell_link: {
    label: 'Enviar link de pagamento', summary: 'Ajude o contato a escolher uma oferta e envie o link de pagamento.',
    example: 'Oi! Gostaria de comprar. Como faço?',
  },
  support_triage: {
    label: 'Fazer triagem de suporte', summary: 'Responda às dúvidas frequentes e encaminhe casos à equipe conforme sua regra.',
    example: 'Oi! Estou com um problema e preciso de ajuda.',
  },
} satisfies Record<AttendanceObjective, { label: string; summary: string; example: string }>;

export const playbookLimits = { qualification_questions: 10, objections: 20, faq_items: 30, conversion_offers: 10 } as const;
export const funnelTextLimits = { short: 300, answer: 1000, long: 2000, guidance: 500, name: 120, url: 2048, roomUrl: 986 } as const;

type FaqItem = { question: string; answer: string };
type Playbook = { objections?: { trigger: string; response: string }[]; faq_items?: FaqItem[] };
export type ConversionOffer = { name: string; url: string; guidance?: string };
type Qualifying = Playbook & { qualification_questions: string[]; handoff_rules?: string };
type Meeting = { professional_id: number; duration: string; outside_hours_instruction?: string };

export const funnelTones = ['acolhedor', 'sofisticado', 'clinico'] as const;
export const funnelPriceStrategies = ['avaliacao', 'a_partir_de', 'tabela_fixa'] as const;
export const funnelFallbacks = ['avaliacao_presencial', 'contato_secundario', 'aguardar_humano'] as const;
export const funnelBehaviorTextLimits = {
  voice_id: 128, prices_note: 700, message_style: 500, emoji_style: 500,
  booking_guidance: 500, custom_instructions: 700, advanced_prompt: 4000,
} as const;

export type FunnelBehavior = Partial<Record<keyof typeof funnelBehaviorTextLimits, string>> & {
  tone?: typeof funnelTones[number];
  response_delay_seconds?: number;
  voice_replies?: boolean;
  split_messages?: boolean;
  price_strategy?: typeof funnelPriceStrategies[number];
  unfilled_fallback?: typeof funnelFallbacks[number];
  send_secondary_contact_on_finish?: boolean;
};

export type FunnelDefinition = { behavior?: FunnelBehavior } & (
  | { objective_type: 'schedule_paid'; steps: Playbook & {
      price: string; charge_timing: 'antes' | 'na_hora'; payment_methods?: string; delay_tolerance?: string;
    } }
  | { objective_type: 'schedule_free'; steps: Playbook & { invite_text: string } }
  | { objective_type: 'qualify_handoff'; steps: Qualifying & (
      { attendance_mode: 'chat' }
      | (Meeting & { attendance_mode: 'local_agenda' })
      | (Meeting & { attendance_mode: 'local_agenda_with_room_link'; room_link: string })
    ) }
  | { objective_type: 'sell_link'; steps: Playbook & { conversion_offers: ConversionOffer[] } }
  | { objective_type: 'support_triage'; steps: { faq_items: FaqItem[]; escalation_rule?: string } });

export type Funnel = FunnelDefinition & { id: string; name: string; active: boolean; updated_at: string };
export type FunnelSummary = Pick<Funnel, 'id' | 'name' | 'active' | 'updated_at' | 'objective_type'>;
export type FunnelChannel = { channel: SupportedChannel; enabled: boolean };
export type ListedFunnel = FunnelSummary & { channels: FunnelChannel[] };
export type FunnelDetail = Funnel & { channels: FunnelChannel[] };
export type ResolvedFunnel = Funnel & { professional_active: boolean };
export type FunnelImpact = { channel: SupportedChannel; pauses: boolean };
export type FunnelConfirmation = { confirmation: string; impact: FunnelImpact[] };

export const closerMeetingLabel = 'Reunião com closer';

export function funnelMeeting(funnel?: FunnelDefinition | null) {
  return funnel?.objective_type === 'qualify_handoff' && funnel.steps.attendance_mode !== 'chat' ? funnel.steps : null;
}

export function isServiceBooking(funnel?: FunnelDefinition | null) {
  return funnel?.objective_type === 'schedule_paid' || funnel?.objective_type === 'schedule_free';
}

export function resolveAttendance(funnel: FunnelDefinition | null | undefined, agenda: boolean) {
  const attendance = funnel?.behavior;
  const delay = attendance?.response_delay_seconds;
  const meeting = funnelMeeting(funnel);
  const requiresAgenda = isServiceBooking(funnel) || Boolean(meeting);
  return {
    ...attendance,
    response_delay_seconds: Number.isInteger(delay) ? Math.min(180, Math.max(0, delay!)) : 90,
    split_messages: attendance?.split_messages === true,
    requiresAgenda,
    canSchedule: agenda && requiresAgenda,
    canHandoff: (funnel?.objective_type === 'qualify_handoff' && funnel.steps.attendance_mode === 'chat')
      || (funnel?.objective_type === 'support_triage' && Boolean(funnel.steps.escalation_rule)),
  };
}
