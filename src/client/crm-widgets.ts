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

export function editOpportunity(
  card: Card,
  stages: Stage[],
  reasons: string[],
  save: (body: object, key?: string) => Promise<void>,
  destination = card.stage_id,
) {
  const form = el('form', undefined, 'space-y-3');
  const stage = select(
    stages.map((item) => ({ value: item.id, label: item.name })),
    destination,
  );
  const estimate = el('input');
  estimate.type = 'number';
  estimate.min = '0';
  estimate.step = '0.01';
  estimate.className = 'w-full max-w-[12rem]';
  estimate.value = card.deal_value_cents === null ? '' : String(card.deal_value_cents / 100);
  const choices = [...new Set([...reasons, ...(card.lost_reason ? [card.lost_reason] : [])])];
  const reason = select(
    [
      { value: '', label: 'Selecione um motivo' },
      ...choices.map((item) => ({ value: item, label: item })),
    ],
    card.lost_reason ?? '',
  );
  const lossNotes = el('textarea');
  lossNotes.maxLength = 500;
  lossNotes.rows = 2;
  lossNotes.value = card.lost_notes ?? '';
  const tags = el('input');
  tags.value = card.tags.map((tag) => tag.name).join(', ');
  tags.maxLength = 1300;
  const record = el('input');
  record.type = 'checkbox';
  const value = el('input');
  value.type = 'number';
  value.min = '0.01';
  value.step = '0.01';
  value.className = 'w-full max-w-[12rem]';
  value.value = estimate.value;
  const gain = el('section', undefined, 'space-y-2');
  const estimateField = field('Valor estimado em R$', estimate);
  const lostFields = el('div', undefined, 'space-y-2');
  lostFields.append(field('Motivo da perda', reason), field('Observação da perda', lossNotes));
  let saleValue: HTMLElement | undefined;
  if (card.sale_count)
    gain.append(
      el('p', 'Vendas registradas · ' + money(card.sales_total_cents), 'pazo-field-hint'),
    );
  else {
    saleValue = field('Valor da venda em R$', value);
    gain.append(field('Registrar esta venda ao fechar', record), saleValue);
  }
  const update = () => {
    const kind = stages.find((item) => item.id === stage.value)?.kind;
    estimateField.hidden = kind !== 'open';
    lostFields.hidden = kind !== 'lost';
    gain.hidden = kind !== 'won';
    reason.required = kind === 'lost';
    value.required = kind === 'won' && record.checked;
    if (saleValue) saleValue.hidden = !value.required;
  };
  stage.addEventListener('change', update);
  record.addEventListener('change', update);
  update();
  const submit = el('button', 'Salvar alterações', 'pazo-primary');
  submit.type = 'submit';
  const status = el('p', '', 'pazo-field-hint');
  status.setAttribute('role', 'status');
  form.append(
    field('Estágio', stage),
    estimateField,
    lostFields,
    gain,
    field('Tags separadas por vírgulas', tags),
    submit,
    status,
  );
  let saleRequest: { amount: number; key: string } | undefined;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const kind = stages.find((item) => item.id === stage.value)?.kind;
    const body = {
      stage_id: stage.value,
      tags: tags.value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      ...(kind === 'open'
        ? {
            deal_value_cents:
              estimate.value === '' ? null : Math.round(Number(estimate.value) * 100),
          }
        : {}),
      ...(kind === 'lost' ? { lost_reason: reason.value, lost_notes: lossNotes.value } : {}),
      ...(kind === 'won' && record.checked && !card.sale_count
        ? { record_sale: true, sale_value: Number(value.value) }
        : {}),
    };
    if ('sale_value' in body && (!saleRequest || saleRequest.amount !== body.sale_value))
      saleRequest = { amount: body.sale_value!, key: crypto.randomUUID() };
    submit.disabled = true;
    status.textContent = '';
    try {
      await save(body, 'record_sale' in body ? saleRequest?.key : undefined);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Falha ao salvar.';
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}
