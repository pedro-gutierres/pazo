import * as v from 'valibot';
import { text, validateAttendancePlaybook, validateRuleBehavior } from '../rules';
import type { RuleBehavior } from '../rules';
import { ruleTextLimits } from '../rules/contract';

const commonBehavior = v.strictObject({
  tone: v.optional(v.string()),
  effort: v.optional(v.string()),
  response_delay_seconds: v.optional(v.number()),
  voice_replies: v.optional(v.boolean()),
  voice_id: v.optional(v.string()),
  split_messages: v.optional(v.boolean()),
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

type CommonBehaviorKey = keyof v.InferOutput<typeof commonBehavior>;
type CommonBehavior = Pick<RuleBehavior, CommonBehaviorKey>;

export function validateAttendanceSettings(input: v.InferOutput<typeof attendanceSettingsBody>) {
  return {
    updated_at: input.updated_at,
    behavior: Object.fromEntries(
      Object.entries(validateRuleBehavior(input.behavior)).filter(
        ([, value]) => value !== undefined,
      ),
    ) as CommonBehavior,
    ...validateAttendancePlaybook(input),
    escalation: text(input.escalation, ruleTextLimits.long, 'o critério de encaminhamento', true),
  };
}

export type AttendanceSettings = ReturnType<typeof validateAttendanceSettings>;
