import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import {
  text,
  validateAttendancePlaybook,
  validateRuleBehavior,
} from '../../rules/rule-validation-contract';
import { ruleTextLimits } from '../../rules/contract';

const commonBehavior = v.strictObject({
  tone: v.optional(v.string()),
  effort: v.optional(v.string()),
  response_delay_seconds: v.optional(v.number()),
  voice_replies: v.optional(v.boolean()),
  voice_id: v.optional(v.string()),
  split_messages: v.optional(v.boolean()),
  price_strategy: v.optional(v.string()),
  prices_note: v.optional(v.string()),
  booking_guidance: v.optional(v.string()),
  unfilled_fallback: v.optional(v.string()),
  handoff_phone: v.optional(v.string()),
  message_style: v.optional(v.string()),
  emoji_style: v.optional(v.string()),
  custom_instructions: v.optional(v.string()),
  advanced_prompt: v.optional(v.string()),
});

export const attendanceSettingsBody = v.strictObject({
  updated_at: v.nullable(v.pipe(v.string(), v.isoTimestamp())),
  behavior: commonBehavior,
  faq_items: v.array(v.unknown()),
  objections: v.array(v.unknown()),
  escalation: v.optional(v.string()),
});

export function validateAttendanceSettings(input: v.InferOutput<typeof attendanceSettingsBody>) {
  return {
    updated_at: input.updated_at,
    behavior: Object.fromEntries(
      Object.entries(validateRuleBehavior(input.behavior)).filter(
        ([, value]) => value !== undefined,
      ),
    ) as ReturnType<typeof validateRuleBehavior>,
    ...validateAttendancePlaybook(input),
    escalation: text(input.escalation, ruleTextLimits.long, 'o critério de encaminhamento', true),
  };
}

export const emptyAttendanceSettings = {
  updated_at: null,
  behavior: {},
  faq_items: [],
  objections: [],
  escalation: undefined,
} satisfies AttendanceSettings;

export type AttendanceSettings = ReturnType<typeof validateAttendanceSettings>;

export const attendanceSettingsRoutes = {
  read: defineRoute({
    method: 'GET',
    path: '/api/attendance/settings',
    response: responseOf<{ settings: AttendanceSettings }>(),
  }),
  save: defineRoute({
    method: 'PUT',
    path: '/api/attendance/settings',
    body: attendanceSettingsBody,
    bodyLimit: 600_000,
    response: responseOf<{ settings: AttendanceSettings }>(),
  }),
};
