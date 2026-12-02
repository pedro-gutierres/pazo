export type Stage = {
  id: string;
  name: string;
  kind: 'open' | 'won' | 'lost';
  color: string;
  is_default_initial: number;
  is_system_booking: number;
};
type Tag = { name: string; applied_by?: 'ai' | 'user' };
export type Card = {
  id?: string;
  channel?: string;
  contact_name?: string | null;
  external_contact_id?: string;
  stage_id: string;
  stage_kind: Stage['kind'];
  deal_value_cents: number | null;
  sale_count: number;
  sales_total_cents: number;
  lost_reason: string | null;
  lost_notes: string | null;
  tags: Tag[];
  display_value_cents?: number;
  attribution_source?: string | null;
  attribution_campaign?: string | null;
};
export type CrmDetail = Card & { stages: Stage[]; lost_reasons: string[] };
export type FollowupDetail = {
  followup_paused: number;
  followup_opt_out: number;
  consent_active: number;
  followup_consent_source: string | null;
  followup_consent_at: string | null;
  next_scheduled_at: number | null;
};

export const money = (cents: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const localDate = (epoch: number) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(epoch);

export function el<K extends keyof HTMLElementTagNameMap>(
  name: K,
  text?: string,
  classes?: string,
) {
  const element = document.createElement(name);
  if (text !== undefined) element.textContent = text;
  if (classes) element.className = classes;
  return element;
}
export function field(label: string, control: Node) {
  const element = el('label', label, 'pazo-field');
  element.appendChild(control);
  return element;
}
export function button(text: string, action: () => void, primary = false) {
  const element = el('button', text, primary ? 'pazo-primary' : 'pazo-secondary');
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}
export function select(options: { value: string; label: string }[], initial = '') {
  const element = el('select');
  for (const item of options) element.add(option(item.label, item.value));
  element.value = initial;
  return element;
}
export function option(label: string, value: string) {
  const element = el('option', label);
  element.value = value;
  return element;
}
export async function workspaceApi<T>(
  path: string,
  method = 'GET',
  data?: object,
  key?: string,
): Promise<T> {
  const result = await fetch(path, {
    method,
    headers: {
      ...(data ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const value = await result.json();
  if (!result.ok) throw new Error(value.error || 'A operação não foi concluída.');
  return value as T;
}
