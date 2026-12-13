export type FollowupWindow = 'within_24h' | 'template_after_24h';
export type FollowupMode = 'fixed' | 'ai_contextual' | 'meta_template';
export type TemplateVariable = {
  component: 'header' | 'body';
  position: number;
  source: 'contact_name' | 'business_name' | 'fixed';
  fallback: string;
};

type FollowupTemplateSlot = Pick<TemplateVariable, 'component' | 'position'>;

export type FollowupTemplate = {
  name: string;
  language: string;
  category?: string;
  slots: FollowupTemplateSlot[];
  compatible: boolean;
  preview: string;
  text: Partial<Record<FollowupTemplateSlot['component'], string>>;
};

export interface FollowupRule {
  id: string;
  position: number;
  enabled: number;
  delay_minutes: number;
  window_mode: FollowupWindow;
  message_mode: FollowupMode;
  message_body: string | null;
  template_name: string | null;
  template_language: string | null;
  template_waba_id: string | null;
  template_params_json: string;
  allowed_stage_ids_json: string;
  active_hours_start: string;
  active_hours_end: string;
  active_days_json: string;
}

export interface FollowupJob {
  channel_account_id: number;
  connection_version: number;
  ai_version: number;
  id: string;
  tenant_id: string;
  conversation_id: string;
  rule_id: string;
  cycle_anchor_msg_id: number;
  step_position: number;
  scheduled_for: number;
  status: 'pending' | 'processing' | 'sent' | 'canceled' | 'failed';
  lease_token: string | null;
  lease_until: number;
  attempts: number;
  rendered_body: string | null;
}

export const metaDay = 24 * 60 * 60 * 1000;
export const freeTextWindow = metaDay - 15 * 60 * 1000;

const saoPauloClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function localParts(epoch: number) {
  const fields = Object.fromEntries(
    saoPauloClock.formatToParts(epoch).map((part) => [part.type, Number(part.value)]),
  );
  return {
    day: Date.UTC(fields.year ?? 0, (fields.month ?? 1) - 1, fields.day ?? 1),
    minutes: (fields.hour ?? 0) * 60 + (fields.minute ?? 0),
  };
}

function minutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function nextBusinessTime(
  epoch: number,
  rule: Pick<FollowupRule, 'active_days_json' | 'active_hours_start' | 'active_hours_end'>,
) {
  const days = JSON.parse(rule.active_days_json) as number[];
  const start = minutes(rule.active_hours_start);
  const end = minutes(rule.active_hours_end);
  const local = localParts(epoch);
  for (let offset = 0; offset <= 7; offset++) {
    const day = local.day + offset * metaDay;
    if (!days.includes(new Date(day).getUTCDay())) continue;
    if (!offset && local.minutes >= end) continue;
    if (!offset && local.minutes >= start) return epoch;
    const expected = day + start * 60_000;
    let instant = expected;
    for (let pass = 0; pass < 2; pass++) {
      const observed = localParts(instant);
      instant += expected - (observed.day + observed.minutes * 60_000);
    }
    return instant;
  }
  return null;
}

export function utcEpoch(value: string | null) {
  if (!value) return NaN;
  return Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
}

export function scheduleFollowup(rule: FollowupRule, inbound: number, base: number) {
  const earliest = Math.max(
    base + rule.delay_minutes * 60_000,
    rule.window_mode === 'template_after_24h' ? inbound + metaDay + 1 : inbound,
  );
  const when = nextBusinessTime(earliest, rule);
  const outside =
    when === null || (rule.window_mode === 'within_24h' && when > inbound + freeTextWindow);
  return { when: when ?? earliest, outside };
}

export function normalizedTag(value: unknown) {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ');
  return name && name.length <= 40 && /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(name) ? name : null;
}

export function explicitFollowupOptOut(value: string | null | undefined) {
  const text = value?.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  if (!text) return false;
  return (
    /^(?:sair|stop|descadastrar|cancelar recebimento)[.!\s]*$/.test(text) ||
    /\b(?:nao (?:quero|desejo) (?:mais )?receber (?:mais )?mensagens|nao me (?:mande|envie) mais mensagens|pare(?:m)? de (?:me mandar|me enviar|enviar) mensagens|remov[ae]m? meu numero da (?:lista|cadencia))\b/.test(
      text,
    )
  );
}
