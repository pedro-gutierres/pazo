import { useState } from 'preact/hooks';
import { Button, controlClass, cx, FieldShell } from '../components';
import { type CrmDetail, type FollowupDetail, localDate, money } from '../crm-widgets';
import { OpportunityForm, type OpportunitySave } from './opportunity-form';

const heading = 'm-0 text-[13px] font-semibold text-pz-ink';
const hint = 'm-0 text-[13px] text-pz-muted';
const chip = 'inline-flex h-[22px] max-w-full items-center truncate rounded bg-pz-soft px-2 text-xs font-medium text-pz-ink';

/** Oportunidade da conversa aberta, com a edição de estágio e tags. */
export function ChatOpportunity({ crm, onSave }: { crm: CrmDetail; onSave: OpportunitySave }) {
  const [open, setOpen] = useState(false);
  const stage = crm.stages.find((item) => item.id === crm.stage_id);
  // Ao mudar a oportunidade (depois de salvar ou sincronizar), o formulário recomeça.
  const revision = JSON.stringify([crm.id, crm.stage_id, crm.deal_value_cents, crm.lost_reason, crm.tags, crm.sale_count]);
  return (
    <>
      <h4 class={heading}>Oportunidade</h4>
      <div class="flex flex-wrap gap-1">
        <span class={chip}>
          {stage && (
            <span aria-hidden="true" class="mr-1.5 h-2 w-2 shrink-0 rotate-45 rounded-[1px]" style={{ background: stage.color }} />
          )}
          {stage?.name ?? '—'}
        </span>
        {crm.tags.map((tag) => (
          <span key={tag.name} class={cx(chip, 'text-pz-muted')}>
            {tag.name + (tag.applied_by === 'ai' ? ' · IA' : '')}
          </span>
        ))}
      </div>
      {crm.stage_kind === 'won' && (
        <p class={hint}>{crm.sale_count ? money(crm.sales_total_cents) : 'Sem venda registrada'}</p>
      )}
      <Button class="min-h-9 self-start px-3 text-[13px]" aria-expanded={open} onClick={() => setOpen(!open)}>
        Editar estágio e tags
      </Button>
      {open && (
        <OpportunityForm
          key={revision}
          card={crm}
          stages={crm.stages}
          reasons={crm.lost_reasons}
          onSave={async (body, key) => {
            await onSave(body, key);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** Situação do follow-up automático da conversa: autorização, pausa e descadastro. */
export function ChatFollowup({ followup, onSave }: { followup: FollowupDetail; onSave: (body: object) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState('');
  const act = async (body: object) => {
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
      {followup.next_scheduled_at && <p class={hint}>Próximo envio · {localDate(followup.next_scheduled_at)}</p>}
      <p class={hint}>{consent}</p>
      {followup.consent_active && followup.followup_consent_source && <p class={hint}>{followup.followup_consent_source}</p>}
      <Button
        class="min-h-9 self-start px-3 text-[13px]"
        disabled={busy}
        onClick={() => void act({ followup_paused: !followup.followup_paused })}
      >
        {followup.followup_paused ? 'Retomar follow-up' : 'Pausar follow-up'}
      </Button>
      {Boolean(followup.followup_paused) && <p class={hint}>Ao retomar, a cadência aguarda uma nova interação elegível.</p>}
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
          <Button type="submit" variant="primary" class="min-h-9 self-start px-3 text-[13px]" disabled={busy}>
            Registrar autorização
          </Button>
        </form>
      )}
      <p role="status" class="m-0 text-[13px] text-pz-danger" hidden={!error}>
        {error}
      </p>
    </>
  );
}
