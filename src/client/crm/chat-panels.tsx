import { dashboardHref } from '../core/dashboard-location';
import type { ConversationCrmBody } from '../../crm/crm-contract';
import { useState } from 'preact/hooks';
import { Button, controlClass, cx, FieldShell } from '../components';
import {
  type CrmDetail,
  type FollowupDetail,
  localDate,
  money,
  purchaseHistory,
} from './crm-shared';

const heading = 'm-0 text-[13px] font-semibold text-pz-ink';
const hint = 'm-0 text-[13px] text-pz-muted';
const chip =
  'inline-flex h-[22px] max-w-full items-center truncate rounded bg-pz-soft px-2 text-xs font-medium text-pz-ink';

/** Etapa do funil da conversa aberta, só para leitura: a IA e a agenda a atualizam e as exceções se editam no Funil. */
export function ChatOpportunity({ crm, viewOnly }: { crm: CrmDetail; viewOnly?: boolean }) {
  const stage = crm.stages.find((item) => item.id === crm.stage_id);
  return (
    <>
      <h4 class={heading}>Etapa no funil</h4>
      <div class="flex flex-wrap gap-1">
        <span class={chip}>
          {stage && (
            <span
              aria-hidden="true"
              class="mr-1.5 h-2 w-2 shrink-0 rotate-45 rounded-[1px]"
              style={{ background: stage.color }}
            />
          )}
          {stage?.name ?? '—'}
        </span>
        {crm.tags.map((tag) => (
          <span key={tag.name} class={cx(chip, 'text-pz-muted')}>
            {tag.name + (tag.applied_by === 'ai' ? ' · IA' : '')}
          </span>
        ))}
      </div>
      {crm.stage_kind === 'won' && crm.sale_count > 0 && (
        <p class={hint}>{money(crm.sales_total_cents)}</p>
      )}
      {purchaseHistory(crm) && (
        <p data-purchase-history class={hint}>
          {purchaseHistory(crm)}
        </p>
      )}
      {crm.reported_payments?.map((claim) => (
        <p
          key={claim.product_name}
          data-payment-claim
          class="m-0 rounded-lg bg-pz-soft px-3 py-2 text-[13px] text-pz-ink"
        >
          O contato disse que pagou {claim.product_name}
          {claim.value_cents ? ` (${money(claim.value_cents)})` : ''}.{' '}
          {!viewOnly && (
            <a href={dashboardHref('crm')} class="font-medium underline underline-offset-2">
              Confirmar no Funil
            </a>
          )}
        </p>
      ))}
    </>
  );
}

/** Situação do follow-up automático da conversa: autorização, pausa e descadastro. */
export function ChatFollowup({
  followup,
  viewOnly,
  onSave,
}: {
  followup: FollowupDetail;
  viewOnly?: boolean;
  onSave: (body: ConversationCrmBody) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState('');
  const act = async (body: ConversationCrmBody) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(body);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  };
  const consent = followup.followup_opt_out
    ? 'Contato descadastrado'
    : followup.consent_active
      ? 'Autorização ativa'
      : 'Aguardando autorização';
  return (
    <>
      <h4 class={heading}>Follow-up</h4>
      {followup.next_scheduled_at && (
        <p class={hint}>Próximo envio · {localDate(followup.next_scheduled_at)}</p>
      )}
      <p class={hint}>{consent}</p>
      {followup.consent_active && followup.followup_consent_source && (
        <p class={hint}>{followup.followup_consent_source}</p>
      )}
      {!viewOnly && (
        <>
          <Button
            class="min-h-9 self-start px-3 text-[13px]"
            disabled={busy}
            onClick={() => void act({ followup_paused: !followup.followup_paused })}
          >
            {followup.followup_paused ? 'Retomar follow-up' : 'Pausar follow-up'}
          </Button>
          {Boolean(followup.followup_paused) && (
            <p class={hint}>Ao retomar, a cadência aguarda uma nova interação elegível.</p>
          )}
          {followup.consent_active ? (
            <Button
              variant="danger"
              class="min-h-9 self-start px-3 text-[13px]"
              disabled={busy}
              onClick={() => void act({ followup_opt_out: true })}
            >
              Registrar descadastro
            </Button>
          ) : (
            <form
              class="flex flex-col gap-2.5"
              onSubmit={(event) => {
                event.preventDefault();
                void act({ followup_consent_source: source.trim() });
              }}
            >
              <FieldShell id="chat-followup-consent" label="Origem da autorização do contato">
                <input
                  id="chat-followup-consent"
                  required
                  maxLength={160}
                  placeholder="Ex. autorização na conversa"
                  value={source}
                  onInput={(event) => setSource(event.currentTarget.value)}
                  class={cx(controlClass, 'h-10 text-sm')}
                />
              </FieldShell>
              <Button
                type="submit"
                variant="primary"
                class="min-h-9 self-start px-3 text-[13px]"
                disabled={busy}
              >
                Registrar autorização
              </Button>
            </form>
          )}
        </>
      )}
      <p role="status" class="m-0 text-[13px] text-pz-danger" hidden={!error}>
        {error}
      </p>
    </>
  );
}
