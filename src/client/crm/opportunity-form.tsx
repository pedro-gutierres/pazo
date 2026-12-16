import { useRef, useState } from 'preact/hooks';
import { Button, controlClass, cx, FieldShell, SelectControl } from '../components';
import type { ConversationCrmBody } from '../../crm/crm-contract';
import { type Deal, money, type Stage } from './crm-shared';

export type OpportunitySave = (body: ConversationCrmBody, key?: string) => Promise<void>;

let formSeq = 0;

/** Estágio, valor, perda, venda e tags de uma oportunidade. Usado no Funil e em Conversas. */
export function OpportunityForm({
  card,
  stages,
  reasons,
  destination = card.stage_id,
  onSave,
}: {
  card: Deal;
  stages: Stage[];
  reasons: string[];
  destination?: string;
  onSave: OpportunitySave;
}) {
  const id = useRef(`opportunity-${++formSeq}`).current;
  const [stage, setStage] = useState(destination);
  const [estimate, setEstimate] = useState(
    card.deal_value_cents === null ? '' : String(card.deal_value_cents / 100),
  );
  const [reason, setReason] = useState(card.lost_reason ?? '');
  const [lossNotes, setLossNotes] = useState(card.lost_notes ?? '');
  const [tags, setTags] = useState(card.tags.map((tag) => tag.name).join(', '));
  const [record, setRecord] = useState(false);
  const [saleValue, setSaleValue] = useState(estimate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const saleRequest = useRef<{ amount: number; key: string } | undefined>(undefined);
  const kind = stages.find((item) => item.id === stage)?.kind;
  const choices = [...new Set([...reasons, ...(card.lost_reason ? [card.lost_reason] : [])])];

  const submit = async (event: Event) => {
    event.preventDefault();
    if (saving) return;
    const body = {
      stage_id: stage,
      tags: tags
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      ...(kind === 'open'
        ? { deal_value_cents: estimate === '' ? null : Math.round(Number(estimate) * 100) }
        : {}),
      ...(kind === 'lost' ? { lost_reason: reason, lost_notes: lossNotes } : {}),
      ...(kind === 'won' && record && !card.sale_count
        ? { record_sale: true, sale_value: Number(saleValue) }
        : {}),
    };
    if (
      'sale_value' in body &&
      (!saleRequest.current || saleRequest.current.amount !== body.sale_value)
    )
      saleRequest.current = { amount: body.sale_value!, key: crypto.randomUUID() };
    setSaving(true);
    setError('');
    try {
      await onSave(body, 'record_sale' in body ? saleRequest.current?.key : undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form class="flex flex-col gap-4" onSubmit={submit}>
      <FieldShell id={`${id}-stage`} label="Estágio">
        <SelectControl
          id={`${id}-stage`}
          labelledBy={`${id}-stage-label`}
          value={stage}
          onChange={(event) => setStage(event.currentTarget.value)}
          options={stages.map((item) => ({ value: item.id, label: item.name }))}
        />
      </FieldShell>
      <FieldShell id={`${id}-estimate`} label="Valor estimado em R$" hidden={kind !== 'open'}>
        <input
          id={`${id}-estimate`}
          type="number"
          min="0"
          step="0.01"
          value={estimate}
          onInput={(event) => setEstimate(event.currentTarget.value)}
          class={cx(controlClass, 'h-11 max-w-[12rem]')}
        />
      </FieldShell>
      <div class="flex flex-col gap-4" hidden={kind !== 'lost'}>
        <FieldShell id={`${id}-reason`} label="Motivo da perda">
          <SelectControl
            id={`${id}-reason`}
            labelledBy={`${id}-reason-label`}
            required={kind === 'lost'}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
            options={[
              { value: '', label: 'Selecione um motivo' },
              ...choices.map((item) => ({ value: item, label: item })),
            ]}
          />
        </FieldShell>
        <FieldShell id={`${id}-notes`} label="Observação da perda">
          <textarea
            id={`${id}-notes`}
            maxLength={500}
            rows={2}
            value={lossNotes}
            onInput={(event) => setLossNotes(event.currentTarget.value)}
            class={cx(controlClass, 'min-h-[4rem] py-2.5')}
          />
        </FieldShell>
      </div>
      <div class="flex flex-col gap-3" hidden={kind !== 'won'}>
        {card.sale_count ? (
          <p class="m-0 text-[13px] text-pz-muted">
            Vendas registradas · {money(card.sales_total_cents)}
          </p>
        ) : (
          <>
            <label class="flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
              <input
                type="checkbox"
                checked={record}
                onChange={(event) => setRecord(event.currentTarget.checked)}
                class="h-4 w-4 accent-[var(--pz-primary)]"
              />
              Registrar esta venda ao fechar
            </label>
            <FieldShell id={`${id}-sale`} label="Valor da venda em R$" hidden={!record}>
              <input
                id={`${id}-sale`}
                type="number"
                min="0.01"
                step="0.01"
                required={kind === 'won' && record}
                value={saleValue}
                onInput={(event) => setSaleValue(event.currentTarget.value)}
                class={cx(controlClass, 'h-11 max-w-[12rem]')}
              />
            </FieldShell>
          </>
        )}
      </div>
      <FieldShell id={`${id}-tags`} label="Tags separadas por vírgulas">
        <input
          id={`${id}-tags`}
          type="text"
          maxLength={1300}
          value={tags}
          onInput={(event) => setTags(event.currentTarget.value)}
          class={cx(controlClass, 'h-11')}
        />
      </FieldShell>
      <div class="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={saving}>
          Salvar alterações
        </Button>
        <p role="status" class="m-0 text-[13px] text-pz-danger" hidden={!error}>
          {error}
        </p>
      </div>
    </form>
  );
}
