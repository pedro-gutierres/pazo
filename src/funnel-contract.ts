import type { SupportedChannel } from './channels';

export const funnelObjectives = ['schedule_paid', 'schedule_free', 'qualify_handoff', 'sell_link', 'support_triage'] as const;
export type AttendanceObjective = typeof funnelObjectives[number];

export const funnelDescriptions = {
  schedule_paid: {
    label: 'Agendar atendimento pago', summary: 'Informe as condições de pagamento e reserve um horário na Agenda.',
  },
  schedule_free: {
    label: 'Agendar atendimento gratuito', summary: 'Convide o contato para uma cortesia e reserve um horário na Agenda.',
  },
  qualify_handoff: {
    label: 'Qualificar e agendar',
    summary: 'A IA faz as perguntas que você definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reunião com você ou sua equipe.',
  },
  sell_link: {
    label: 'Enviar link de pagamento', summary: 'Ajude o contato a escolher uma oferta e envie o link de pagamento.',
  },
  support_triage: {
    label: 'Prestar suporte geral',
    summary: 'A IA presta suporte ao seu negócio. Ela consulta as Configurações do negócio e todo o catálogo de produtos e serviços para responder às perguntas e adaptar o próximo passo à conversa com cada cliente.',
  },
} satisfies Record<AttendanceObjective, { label: string; summary: string }>;

export const playbookLimits = { qualification_questions: 10, objections: 20, faq_items: 30, conversion_offers: 10 } as const;
export const funnelTextLimits = { short: 300, answer: 1000, long: 2000, guidance: 500, name: 120, url: 2048, roomUrl: 986 } as const;

type FaqItem = { question: string; answer: string; target_id?: string };
type Playbook = { objections?: { trigger: string; response: string; target_id?: string }[]; faq_items?: FaqItem[] };
export type ConversionOffer = { name: string; guidance?: string } & (
  { url: string; payment_instructions?: never } | { payment_instructions: string; url?: never }
);
export type CatalogProductSelection = { id: string; guidance?: string };
type Qualifying = Playbook & { qualification_questions: string[] };
export const meetingSchedulingPolicies = ['customer_preference', 'earliest_available'] as const;
type Meeting = {
  service_id: string | null;
  outside_hours_instruction?: string;
  professional_ids?: number[];
  scheduling_policy?: typeof meetingSchedulingPolicies[number];
};

export const funnelTones = ['acolhedor', 'sofisticado', 'clinico'] as const;
export const funnelVoicePercentages = [25, 50, 75, 100] as const;
export const funnelPriceStrategies = ['nunca', 'direto', 'avaliacao', 'a_partir_de', 'tabela_fixa', 'valor_produto'] as const;
export const funnelFallbacks = ['aguardar_especialista', 'contato_suporte', 'avaliacao_presencial', 'contato_secundario', 'aguardar_humano'] as const;
export const funnelBehaviorTextLimits = {
  voice_id: 128, handoff_phone: 32, prices_note: 700, message_style: 500, emoji_style: 500,
  booking_guidance: 500, custom_instructions: 700, advanced_prompt: 4000,
} as const;

export type FunnelBehavior = Partial<Record<keyof typeof funnelBehaviorTextLimits, string>> & {
  tone?: typeof funnelTones[number];
  response_delay_seconds?: number;
  voice_replies?: boolean;
  voice_reply_percentage?: typeof funnelVoicePercentages[number];
  split_messages?: boolean;
  price_strategy?: typeof funnelPriceStrategies[number];
  unfilled_fallback?: typeof funnelFallbacks[number];
  send_secondary_contact_on_finish?: boolean;
};

export type FunnelDefinition = { behavior?: FunnelBehavior } & (
  | { objective_type: 'schedule_paid'; steps: Playbook & {
      price?: string; service_ids?: string[]; charge_timing: 'antes' | 'na_hora'; payment_methods?: string; delay_tolerance?: string;
    } }
  | { objective_type: 'schedule_free'; steps: Playbook & { invite_text: string; service_ids?: string[] } }
  | { objective_type: 'qualify_handoff'; steps: Qualifying & (
      { attendance_mode: 'chat'; whatsapp_phone?: string }
      | (Meeting & { attendance_mode: 'local_agenda'; professional_id: number })
      | (Meeting & { attendance_mode: 'local_agenda_with_room_link'; professional_id: number | null; room_link: string })
    ) }
  | { objective_type: 'sell_link'; steps: Playbook & { conversion_offers?: ConversionOffer[]; products?: CatalogProductSelection[] } }
  | { objective_type: 'support_triage'; steps: { faq_items: FaqItem[]; escalation_rule?: string } });

export type Funnel = FunnelDefinition & { id: string; name: string; updated_at: string };
export type FunnelSummary = Pick<Funnel, 'id' | 'name' | 'updated_at' | 'objective_type'>;
export type FunnelChannel = { channel: SupportedChannel; enabled: boolean };
export type ListedFunnel = FunnelSummary & { channels: FunnelChannel[] };
export type FunnelDetail = Funnel & { channels: FunnelChannel[] };
export type ResolvedFunnel = Funnel & { professional_active: boolean; catalog_ready?: boolean };
export type FunnelImpact = { channel: SupportedChannel; pauses: boolean };
export type FunnelConfirmation = { confirmation: string; impact: FunnelImpact[] };

export function funnelMeeting(funnel?: FunnelDefinition | null) {
  return funnel?.objective_type === 'qualify_handoff' && funnel.steps.attendance_mode !== 'chat' ? funnel.steps : null;
}

export function meetingAllowsProfessional(meeting: ReturnType<typeof funnelMeeting>, id: number) {
  return meeting?.professional_ids ? meeting.professional_ids.includes(id)
    : meeting?.professional_id == null || meeting.professional_id === id;
}

export function funnelWhatsAppLink(funnel?: FunnelDefinition | null) {
  if (funnel?.objective_type !== 'qualify_handoff' || funnel.steps.attendance_mode !== 'chat') return;
  const phone = funnel.steps.whatsapp_phone;
  if (phone) return 'https://wa.me/' + (phone.length <= 11 ? '55' + phone : phone);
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
