import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import { playbookLimits, ruleTextLimits } from '../../rules/contract';
import { businessAttendanceId } from '../../shared/vertical-contract';

const offerId = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,80}$/));
const revision = v.nullable(v.pipe(v.string(), v.isoTimestamp()));
const products = v.array(
  v.strictObject({
    id: offerId,
    guidance: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(ruleTextLimits.guidance))),
  }),
);
const distinct = (ids: string[]) =>
  ids.length > 0 && ids.length <= playbookLimits.catalog_items && new Set(ids).size === ids.length;

const profileId = v.optional(v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,80}$/)));
const impactToken = v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(128)));

export const attendanceSelectionBody = v.variant('vertical', [
  v.strictObject({
    vertical: v.literal('agenda'),
    attendanceId: profileId,
    impactId: impactToken,
    updated_at: revision,
    service_ids: v.pipe(v.array(offerId), v.check(distinct)),
    delay_tolerance: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(ruleTextLimits.long))),
    allow_catalog_actions: v.boolean(),
  }),
  v.strictObject({
    vertical: v.literal('store'),
    attendanceId: profileId,
    impactId: impactToken,
    updated_at: revision,
    products: v.pipe(
      products,
      v.check((items) => distinct(items.map((item) => item.id))),
    ),
    allow_catalog_actions: v.boolean(),
  }),
]);

export type AttendanceSelectionInput = v.InferOutput<typeof attendanceSelectionBody>;
export type OrdersAttendanceSelection = {
  vertical: 'orders';
  updated_at: string | null;
  allow_catalog_actions: boolean;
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
};
export type QuotesAttendanceSelection = {
  vertical: 'quotes';
  updated_at: string | null;
  allow_catalog_actions: boolean;
  validity_days: number;
  conditions: string;
  deposit_percent: number;
  pix_key: string;
  pix_recipient_name: string;
  follow_up: boolean;
};
export type AttendanceSelection = AttendanceSelectionInput;
export type BusinessAttendanceSnapshot =
  | AttendanceSelectionInput
  | OrdersAttendanceSelection
  | QuotesAttendanceSelection;

export const attendanceSelectionRoutes = {
  read: defineRoute({
    method: 'GET',
    path: '/api/attendance/selection',
    /** Sem `attendanceId`, vale o atendimento principal. */
    query: v.object({
      attendanceId: v.optional(v.pipe(v.string(), v.trim(), v.regex(/^[a-zA-Z0-9_-]{0,80}$/))),
    }),
    response: responseOf<{ selection: BusinessAttendanceSnapshot | null }>(),
  }),
  save: defineRoute({
    method: 'PUT',
    path: '/api/attendance/selection',
    body: attendanceSelectionBody,
    bodyLimit: 96 * 1024,
    response: responseOf<{ selection: AttendanceSelection }>(),
  }),
};

export { businessAttendanceId };
