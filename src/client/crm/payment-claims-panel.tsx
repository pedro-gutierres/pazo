import { apiFetch } from '../core/fetch';
import { currentAccess, currentUser } from '../core/state';
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { Button, PartialListNote } from '../components';
import { hasScreen, loadScreen } from '../core/screens';

export type PaymentClaim = {
  id: string;
  conversation_id: string;
  channel: string;
  contact_name: string | null;
  external_contact_id: string;
  product_name: string;
  value_cents: number | null;
  created_at: string;
};
type Resolve = (claim: PaymentClaim, confirm: boolean, value?: number) => void;

const reais = (cents: number | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

function parseReais(text: string) {
  const value = Number(text.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function Row({
  claim,
  busy,
  onResolve,
}: {
  claim: PaymentClaim;
  busy: boolean;
  onResolve: Resolve;
}) {
  const [value, setValue] = useState(reais(claim.value_cents));
  const [invalid, setInvalid] = useState(false);
  const fieldId = `paymentClaimValue${claim.id}`;
  const name = claim.contact_name || claim.external_contact_id;
  const confirm = () => {
    const parsed = parseReais(value);
    setInvalid(parsed === null);
    if (parsed !== null) onResolve(claim, true, parsed);
  };
  return (
    <li
      data-payment-claim-id={claim.id}
      class="flex flex-col gap-3 border-t border-pz-line py-3.5 first:border-t-0 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
    >
      <div class="min-w-0">
        <p class="m-0 text-sm font-semibold text-pz-ink">
          {name} <span class="font-normal text-pz-muted">· {claim.product_name}</span>
        </p>
        <p class="m-0 text-[13px] text-pz-muted">Disse na conversa que já pagou.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label for={fieldId} class="flex items-center gap-1.5 text-[13px] text-pz-muted">
          R$
          <input
            id={fieldId}
            inputMode="decimal"
            value={value}
            placeholder="0,00"
            aria-label={`Valor recebido de ${name}`}
            aria-invalid={invalid ? 'true' : undefined}
            onInput={(event) => setValue(event.currentTarget.value)}
            class="h-10 w-24 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-sm tabular-nums text-pz-ink aria-[invalid=true]:border-pz-danger"
          />
        </label>
        <Button data-claim-action="confirm" disabled={busy} onClick={confirm}>
          Confirmar pagamento
        </Button>
        <Button
          data-claim-action="reject"
          variant="ghost"
          disabled={busy}
          onClick={() => onResolve(claim, false)}
        >
          Não recebi
        </Button>
      </div>
    </li>
  );
}

/** Pagamentos que os contatos disseram ter feito, no topo do Funil, à espera de conferência. */
export function PaymentClaimsPanel({
  claims,
  total = claims.length,
  busy = null,
  error = '',
  onResolve,
}: {
  claims: PaymentClaim[];
  /** Total pendente; a lista traz só os mais antigos. */
  total?: number;
  busy?: string | null;
  error?: string;
  onResolve: Resolve;
}) {
  if (!claims.length) return null;
  return (
    <section
      aria-label="Pagamentos informados"
      class="flex flex-col gap-3.5 rounded-xl border border-pz-line bg-pz-panel p-5"
    >
      <div>
        <h2 class="m-0 text-[15px] font-semibold text-pz-ink">
          Pagamentos informados <span class="tabular-nums text-pz-muted">({total})</span>
        </h2>
        <p class="m-0 text-[13px] text-pz-muted">
          Confira se o dinheiro entrou. Ao confirmar, o Pazo registra a venda e leva o lead para
          Fechado.
        </p>
        <PartialListNote
          shown={claims.length}
          total={total}
          rest="Os próximos aparecem conforme você resolve."
        />
      </div>
      {error && (
        <p role="alert" class="m-0 text-[13px] text-pz-danger">
          {error}
        </p>
      )}
      <ul class="m-0 flex list-none flex-col p-0">
        {claims.map((claim) => (
          <Row key={claim.id} claim={claim} busy={busy === claim.id} onResolve={onResolve} />
        ))}
      </ul>
    </section>
  );
}

let claims: PaymentClaim[] = [];
let total = 0;
let loadedTenant: string | undefined;
let request = 0;

function paint(busy: string | null = null, error = '') {
  const badge = document.getElementById('crmPendingCount');
  if (badge) {
    badge.hidden = total === 0;
    badge.textContent = String(total);
    badge.setAttribute('aria-label', `${total} pagamento${total === 1 ? '' : 's'} para confirmar`);
  }
  const root = document.getElementById('paymentClaimsRoot');
  if (root) render(h(PaymentClaimsPanel, { claims, total, busy, error, onResolve: resolve }), root);
}

async function resolve(claim: PaymentClaim, confirm: boolean, value?: number) {
  paint(claim.id);
  try {
    const response = await apiFetch('/api/workspace/crm/payment-claims', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: claim.id, confirm, value }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      paint(null, data.error || 'Não foi possível salvar. Tente de novo.');
      if (response.status === 409) void refreshPaymentClaims(true);
      return;
    }
    if (hasScreen('crm')) await loadScreen('crm');
    else await refreshPaymentClaims(true);
  } catch {
    paint(null, 'Sem conexão. Tente de novo.');
  }
}

/** Busca os pagamentos informados do negócio aberto; sem `force`, só uma vez por negócio. */
export async function refreshPaymentClaims(force = false) {
  const tenantId = currentUser.value?.tenantId;
  const enabled = Boolean(tenantId) && currentAccess.value?.modules?.crm === true;
  if (!enabled) {
    claims = [];
    total = 0;
    loadedTenant = undefined;
    return paint();
  }
  if (!force && loadedTenant === tenantId) return;
  loadedTenant = tenantId;
  const current = ++request;
  try {
    const response = await apiFetch('/api/workspace/crm/payment-claims');
    if (!response.ok || current !== request || tenantId !== currentUser.value?.tenantId) return;
    const data = (await response.json()) as { claims?: PaymentClaim[]; total?: number };
    claims = data.claims ?? [];
    total = data.total ?? claims.length;
    paint();
  } catch {
    // A faixa e o número voltam na próxima abertura do Funil.
  }
}
