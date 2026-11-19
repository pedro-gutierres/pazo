import type { BotConfig, ChannelAttendanceConfig } from './types';

export const CHANNEL_FIELDS = [
  'tone', 'voice_replies', 'price_strategy', 'prices_note',
  'unfilled_fallback', 'send_secondary_contact_on_finish',
  'message_style', 'emoji_style', 'booking_guidance', 'custom_instructions',
] as const;

export const BUSINESS_FIELDS = [
  'clinic_name', 'doctor_name', 'doctor_cro', 'business_kind', 'business_sector',
  'schedule_days', 'hours', 'holiday_service', 'address', 'parking',
  'payment_methods', 'insurance', 'procedure_items', 'procedures',
  'custom_procedures', 'initial_consultation', 'specialties', 'extra',
  'delay_tolerance', 'clinical_rules', 'emergency_contact',
] as const;

export function channelConfig(cfg: BotConfig, channel: string): ChannelAttendanceConfig {
  return cfg.channels?.[channel] || {};
}
