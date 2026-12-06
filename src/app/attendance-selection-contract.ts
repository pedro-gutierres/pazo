import * as v from 'valibot';
import { playbookLimits, ruleTextLimits } from '../rules/contract';

const offerId = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,80}$/));
const revision = v.nullable(v.pipe(v.string(), v.isoTimestamp()));
const source = v.strictObject({
  channel: v.picklist(['whatsapp', 'instagram']),
  rule_id: offerId,
  updated_at: v.string(),
});
const initialSource = { source: v.optional(source) };
export type AttendanceSelectionSource = v.InferOutput<typeof source>;
const products = v.array(
  v.strictObject({
    id: offerId,
    guidance: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(ruleTextLimits.guidance))),
  }),
);
const distinct = (ids: string[]) =>
  ids.length > 0 && ids.length <= playbookLimits.catalog_items && new Set(ids).size === ids.length;

export const attendanceSelectionBody = v.variant('vertical', [
  v.strictObject({
    ...initialSource,
    vertical: v.literal('agenda'),
    updated_at: revision,
    service_ids: v.pipe(v.array(offerId), v.check(distinct)),
    delay_tolerance: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(ruleTextLimits.long))),
    allow_catalog_actions: v.boolean(),
  }),
  v.strictObject({
    ...initialSource,
    vertical: v.literal('store'),
    updated_at: revision,
    products: v.pipe(
      products,
      v.check((items) => distinct(items.map((item) => item.id))),
    ),
    allow_catalog_actions: v.boolean(),
  }),
]);

export type AttendanceSelectionInput = v.InferOutput<typeof attendanceSelectionBody>;
export type AttendanceSelection =
  | Omit<Extract<AttendanceSelectionInput, { vertical: 'agenda' }>, 'source'>
  | Omit<Extract<AttendanceSelectionInput, { vertical: 'store' }>, 'source'>;

export type AttendanceSelectionResponse = {
  selection: AttendanceSelection | null;
  sources?: (AttendanceSelectionSource & {
    name: string;
    suggestion: AttendanceSelection | null;
  })[];
};
export const businessAttendanceId = 'attendance:business';
