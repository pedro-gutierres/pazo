import { mediaUrl } from '../../chat/messages';
import { useEffect, useRef, useState } from 'preact/hooks';
import { parseCatalogPriceToCents } from '../../../catalog/catalog-contract';
import { formatBrlCents } from '../../../shared/orders-contract';
import {
  formatQuoteDate,
  QUOTE_MAX_OPTIONS,
  type QuoteActionInput,
  type QuoteRecord,
} from '../../../shared/quotes-contract';
import { Badge, Button, controlClass, cx } from '../../components';

export interface QuoteCardActions {
  onAct: (quoteId: string, input: QuoteActionInput) => Promise<boolean>;
  onConfirmPayment: (chargeId: string, confirm: boolean) => void;
  onDecline: (quote: QuoteRecord) => void;
  /** Só com o Mercado Pago ligado: manda o link do sinal na conversa. */
  onSendPaymentLink?: (quoteId: string) => void;
}

type PriceRow = { label: string; value: string };

function centsText(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',').replace(',00', '');
}

/** Campo de preço do dono: um valor só, ou até 4 opções com nome. */
function PriceForm({
  quote,
  busy,
  onSubmit,
  onCancel,
}: {
  quote: QuoteRecord;
  busy: boolean;
  onSubmit: (input: Extract<QuoteActionInput, { action: 'price' }>) => void;
  onCancel?: () => void;
}) {
  const [rows, setRows] = useState<PriceRow[]>(
    quote.options.length
      ? quote.options.map((option) => ({
          label: option.label,
          value: centsText(option.price_cents),
        }))
      : [{ label: '', value: '' }],
  );
  const [note, setNote] = useState(quote.note ?? '');
  const [error, setError] = useState('');
  const several = rows.length > 1;

  const update = (index: number, patch: Partial<PriceRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const submit = (event: Event) => {
    event.preventDefault();
    const options = rows.map((row) => ({
      label: row.label.trim(),
      price_cents: parseCatalogPriceToCents(row.value) ?? 0,
    }));
    if (options.some((option) => option.price_cents <= 0)) {
      setError('Escreva o valor com números, como 350 ou 350,50.');
      return;
    }
    if (several && options.some((option) => !option.label)) {
      setError('Dê um nome a cada opção, como “Só contorno”.');
      return;
    }
    setError('');
    onSubmit({ action: 'price', options, note: note.trim() });
  };

  return (
    <form
      data-quote-price-form={quote.id}
      class="flex flex-col gap-2 rounded-lg border border-pz-line bg-pz-soft/60 p-3"
      onSubmit={submit}
    >
      {rows.map((row, index) => (
        <div key={index} class="flex items-center gap-2">
          {several && (
            <input
              aria-label={`Nome da opção ${index + 1}`}
              placeholder="Ex.: Só contorno"
              class={cx(controlClass, 'h-11 min-w-0 flex-1')}
              value={row.label}
              onInput={(event) => update(index, { label: event.currentTarget.value })}
            />
          )}
          <div class={cx('flex items-center gap-1.5', several ? 'w-36' : 'flex-1')}>
            <span class="text-sm text-pz-muted">R$</span>
            <input
              aria-label={several ? `Valor da opção ${index + 1}` : 'Valor do orçamento'}
              inputMode="decimal"
              placeholder="0,00"
              class={cx(controlClass, 'h-11 min-w-0 flex-1 tabular-nums')}
              value={row.value}
              onInput={(event) => update(index, { value: event.currentTarget.value })}
            />
          </div>
          {several && (
            <button
              type="button"
              aria-label={`Tirar opção ${index + 1}`}
              class="px-1 text-lg leading-none text-pz-muted hover:text-pz-danger"
              onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {rows.length < QUOTE_MAX_OPTIONS && (
        <button
          type="button"
          class="self-start text-xs font-medium text-pz-ink underline underline-offset-2"
          onClick={() => setRows((current) => [...current, { label: '', value: '' }])}
        >
          + Outra opção de preço
        </button>
      )}
      <textarea
        aria-label="Observação para o cliente"
        placeholder="Observação (opcional): prazo, o que está incluso…"
        maxLength={500}
        class={cx(controlClass, 'min-h-[3.5rem] py-2 text-sm')}
        value={note}
        onInput={(event) => setNote(event.currentTarget.value)}
      />
      {error && (
        <p role="alert" class="m-0 text-xs text-pz-danger">
          {error}
        </p>
      )}
      <div class="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" class="min-h-[44px] flex-1" disabled={busy}>
          Mandar orçamento
        </Button>
        {onCancel && (
          <Button variant="ghost" class="min-h-[44px]" disabled={busy} onClick={onCancel}>
            Voltar
          </Button>
        )}
      </div>
    </form>
  );
}

function AgreedDate({
  quote,
  busy,
  onSave,
}: {
  quote: QuoteRecord;
  busy: boolean;
  onSave: (value: string | null) => void;
}) {
  const [date, setDate] = useState(quote.agreed_date?.slice(0, 10) ?? '');
  const [time, setTime] = useState(quote.agreed_date?.slice(11, 16) ?? '');
  const value = date ? (time ? `${date} ${time}` : date) : null;
  return (
    <div class="flex flex-wrap items-end gap-2 text-xs">
      <label class="flex flex-col gap-1 text-pz-muted">
        Data combinada
        <input
          type="date"
          class={cx(controlClass, 'h-10 text-sm')}
          value={date}
          onInput={(event) => setDate(event.currentTarget.value)}
        />
      </label>
      <label class="flex flex-col gap-1 text-pz-muted">
        Hora
        <input
          type="time"
          class={cx(controlClass, 'h-10 w-28 text-sm')}
          value={time}
          onInput={(event) => setTime(event.currentTarget.value)}
        />
      </label>
      <Button
        variant="secondary"
        data-save-agreed-date={quote.id}
        disabled={busy || value === quote.agreed_date}
        onClick={() => onSave(value)}
      >
        Anotar
      </Button>
    </div>
  );
}

function Media({ quote }: { quote: QuoteRecord }) {
  if (!quote.media.length) return null;
  return (
    <div class="flex flex-wrap gap-2">
      {quote.media.map((item) =>
        item.media_type === 'image' ? (
          <a
            key={item.message_id}
            href={mediaUrl(item.message_id)}
            target="_blank"
            rel="noreferrer"
          >
            <img
              src={mediaUrl(item.message_id)}
              alt="Foto enviada pelo cliente"
              loading="lazy"
              class="h-20 w-20 rounded-lg border border-pz-line object-cover"
            />
          </a>
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: áudio do cliente, sem legenda disponível.
          <audio
            key={item.message_id}
            controls
            preload="none"
            src={mediaUrl(item.message_id)}
            class="h-10 max-w-full"
          />
        ),
      )}
    </div>
  );
}

function PaymentBox({
  quote,
  busy,
  viewOnly,
  actions,
}: {
  quote: QuoteRecord;
  busy: boolean;
  viewOnly?: boolean;
  actions: QuoteCardActions;
}) {
  if (!quote.deposit_cents) return null;
  const proof = quote.proof;
  return (
    <div class="flex flex-col gap-2 text-xs">
      <div class="flex items-center justify-between gap-2">
        <span class="text-pz-muted">Sinal: {formatBrlCents(quote.deposit_cents)}</span>
        <Badge
          tone={
            quote.payment_status === 'paid'
              ? 'success'
              : quote.payment_status === 'informed'
                ? 'attention'
                : 'neutral'
          }
          marker
        >
          {quote.payment_status === 'paid'
            ? 'Sinal pago'
            : quote.payment_status === 'informed'
              ? 'Conferir Pix'
              : 'Esperando sinal'}
        </Badge>
      </div>
      {!viewOnly &&
        quote.status === 'approved' &&
        quote.payment_status === 'pending' &&
        actions.onSendPaymentLink && (
          <div class="flex justify-end">
            <Button
              variant="secondary"
              data-send-payment-link={quote.id}
              disabled={busy}
              onClick={() => actions.onSendPaymentLink?.(quote.id)}
            >
              Mandar link
            </Button>
          </div>
        )}
      {!viewOnly && proof && quote.payment_status === 'informed' && (
        <div
          data-quote-proof={proof.charge_id}
          class="flex flex-col gap-2 rounded-lg border border-pz-attention/40 bg-pz-attention-soft p-3"
        >
          <p class="m-0 font-semibold text-pz-ink">
            O cliente mandou o comprovante
            {proof.amount_cents ? ` de ${formatBrlCents(proof.amount_cents)}` : ''}. Chegou?
          </p>
          <div class="flex flex-wrap gap-2">
            <Button
              variant="primary"
              data-confirm-quote-payment={proof.charge_id}
              disabled={busy}
              onClick={() => actions.onConfirmPayment(proof.charge_id, true)}
            >
              Recebi
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => actions.onConfirmPayment(proof.charge_id, false)}
            >
              Não recebi
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Um orçamento: o caso que a IA coletou e o próximo passo do dono, em um toque. */
export function QuoteCard({
  quote,
  busy,
  viewOnly,
  highlighted,
  actions,
}: {
  quote: QuoteRecord;
  busy: boolean;
  viewOnly?: boolean;
  /** Aberto a partir do Início: rola até ele e recebe o foco. */
  highlighted?: boolean;
  actions: QuoteCardActions;
}) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!highlighted) return;
    card.current?.scrollIntoView({ block: 'center' });
    card.current?.focus({ preventScroll: true });
  }, [highlighted]);
  const [repricing, setRepricing] = useState(false);
  const [option, setOption] = useState(quote.options[0]?.id ?? '');
  const act = (input: QuoteActionInput) => void actions.onAct(quote.id, input);
  const chosen = quote.options.find((entry) => entry.id === quote.chosen_option_id);
  const open = quote.status === 'waiting' || quote.status === 'sent' || quote.status === 'approved';

  return (
    <article
      ref={card}
      tabIndex={highlighted ? -1 : undefined}
      data-quote-id={quote.id}
      data-quote-status={quote.status}
      class={cx(
        'flex flex-col gap-3 rounded-xl border bg-pz-panel p-4 focus:outline-none',
        highlighted ? 'border-pz-ink' : 'border-pz-line',
      )}
    >
      <header class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-base font-bold tabular-nums text-pz-ink">#{quote.quote_number}</span>
            <span class="truncate text-sm font-semibold text-pz-ink">
              {quote.customer_name || 'Cliente'}
            </span>
          </div>
          <p class="m-0 mt-0.5 text-xs text-pz-muted">
            {quote.service_name} · {formatQuoteDate(quote.created_at.slice(0, 10))}
          </p>
        </div>
        {quote.agreed_date && <Badge tone="neutral">{formatQuoteDate(quote.agreed_date)}</Badge>}
      </header>

      {(quote.answers.length > 0 || quote.summary) && (
        <dl class="m-0 flex flex-col gap-1.5 border-y border-pz-line py-2.5 text-sm">
          {quote.answers.map((answer, index) => (
            <div key={index}>
              <dt class="text-xs text-pz-muted">{answer.question}</dt>
              <dd class="m-0 text-pz-ink">{answer.answer}</dd>
            </div>
          ))}
          {quote.summary && (
            <p class="m-0 whitespace-pre-line text-xs text-pz-muted">{quote.summary}</p>
          )}
        </dl>
      )}

      <Media quote={quote} />

      {!viewOnly && (quote.status === 'waiting' || repricing) ? (
        <PriceForm
          quote={quote}
          busy={busy}
          onSubmit={(input) => {
            setRepricing(false);
            act(input);
          }}
          onCancel={repricing ? () => setRepricing(false) : undefined}
        />
      ) : (
        quote.options.length > 0 && (
          <ul class="m-0 flex list-none flex-col gap-1 pl-0 text-sm">
            {quote.options.map((entry) => (
              <li
                key={entry.id}
                class={cx(
                  'flex justify-between gap-2',
                  chosen && chosen.id !== entry.id && 'text-pz-muted line-through',
                )}
              >
                <span>{entry.label || 'Valor'}</span>
                <span class="font-semibold tabular-nums">{formatBrlCents(entry.price_cents)}</span>
              </li>
            ))}
            {quote.note && <li class="text-xs text-pz-muted">{quote.note}</li>}
          </ul>
        )
      )}

      {quote.status === 'sent' && !repricing && (
        <>
          <p class="m-0 text-xs text-pz-muted">
            {quote.valid_until ? `Vale até ${formatQuoteDate(quote.valid_until)}.` : ''}
            {quote.follow_up_sent_at ? ' Já lembrei o cliente uma vez.' : ''}
          </p>
          {!viewOnly && (
            <div class="flex flex-wrap items-center gap-2">
              {quote.options.length > 1 && (
                <select
                  aria-label="Opção que o cliente aprovou"
                  class={cx(controlClass, 'h-11 w-auto flex-1')}
                  value={option}
                  onChange={(event) => setOption(event.currentTarget.value)}
                >
                  {quote.options.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              )}
              <Button
                variant="primary"
                class="min-h-[44px] flex-1"
                data-approve-quote={quote.id}
                disabled={busy}
                onClick={() => act({ action: 'approve', option_id: option || undefined })}
              >
                Cliente aprovou
              </Button>
              <Button variant="secondary" class="min-h-[44px]" onClick={() => setRepricing(true)}>
                Mudar valor
              </Button>
            </div>
          )}
        </>
      )}

      {quote.status === 'approved' && (
        <>
          <PaymentBox quote={quote} busy={busy} viewOnly={viewOnly} actions={actions} />
          {!viewOnly && (
            <>
              <AgreedDate
                quote={quote}
                busy={busy}
                onSave={(agreed_date) => act({ action: 'agreed_date', agreed_date })}
              />
              <Button
                variant="primary"
                class="min-h-[44px]"
                data-complete-quote={quote.id}
                disabled={busy}
                onClick={() => act({ action: 'done' })}
              >
                Serviço feito
              </Button>
            </>
          )}
        </>
      )}

      {quote.status === 'declined' && quote.decline_reason && (
        <p class="m-0 text-xs text-pz-muted">Motivo: {quote.decline_reason}</p>
      )}

      {open && !viewOnly && (
        <button
          type="button"
          class="self-start text-xs text-pz-muted underline underline-offset-2 hover:text-pz-danger"
          disabled={busy}
          onClick={() => actions.onDecline(quote)}
        >
          Não vai rolar
        </button>
      )}
    </article>
  );
}
