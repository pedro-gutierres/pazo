import * as v from 'valibot';

/** Corpo de POST /api/workspace/operational: liga ou desliga a IA de um canal. */
export const attendanceActivationBody = v.object({
  channel: v.optional(v.string()),
  enabled: v.optional(v.boolean()),
  reviewId: v.optional(v.string()),
});
export type AttendanceActivationInput = v.InferOutput<typeof attendanceActivationBody>;
