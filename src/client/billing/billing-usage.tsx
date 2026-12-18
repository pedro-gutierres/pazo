import { useState } from 'preact/hooks';
import type { BillingUsage, PlanMetric } from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { cx } from '../components';
import { ChevronIcon } from '../components/icons';
import { planDate, planDay, planMetrics, quotaAmount } from './format';

const NEAR_END = 0.8;

export interface Meter {
  level: 'ok' | 'near' | 'over' | 'unlimited' | 'excluded';
  /** Parte já usada, de 0 a 1. */
  share: number;
  used: number;
  limit: number | null;
  text: string;
}

export function quotaMeter(usage: BillingUsage, metric: PlanMetric): Meter {
  const used = usage.used[metric] ?? 0;
  const left = usage.available[metric];
  if (left === null) return { level: 'unlimited', share: 0, used, limit: null, text: 'Sem limite' };
  const limit = usage.limits[metric] ?? used + left;
  if (limit === 0) return { level: 'excluded', share: 0, used, limit, text: 'Só nos planos pagos' };
  if (left === 0) return { level: 'over', share: 1, used, limit, text: 'Acabou' };
  const share = Math.min(used / limit, 1);
  return {
    level: share >= NEAR_END ? 'near' : 'ok',
    share,
    used,
    limit,
    text: `${left === 1 ? 'Resta' : 'Restam'} ${quotaAmount(metric, left)}`,
  };
}

const fills: Partial<Record<Meter['level'], string>> = {
  near: 'bg-pz-attention-mark',
  over: 'bg-pz-danger',
};
const texts: Partial<Record<Meter['level'], string>> = {
  near: 'font-medium text-pz-attention',
  over: 'font-medium text-pz-danger',
  unlimited: 'text-pz-muted',
  excluded: 'text-pz-muted',
};

function Bar({ share, fill, thin }: { share: number; fill?: string; thin?: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={cx('block overflow-hidden rounded bg-pz-line', thin ? 'h-1' : 'h-2')}
    >
      <span
        class={cx(
          'pz-meter-fill block h-full rounded transition-[width] duration-500 motion-reduce:transition-none',
          fill ?? 'bg-pz-primary',
        )}
        // Pouco uso ainda aparece como um começo de barra, e não como barra vazia.
        style={{ width: share > 0 ? `max(${share * 100}%, 4px)` : '0' }}
      />
    </span>
  );
}

function QuotaRow({
  usage,
  metric,
  name,
  manyBusinesses,
}: {
  usage: BillingUsage;
  metric: PlanMetric;
  name: string;
  manyBusinesses: boolean;
}) {
  const [open, setOpen] = useState(false);
  const meter = quotaMeter(usage, metric);
  const measured = meter.level !== 'unlimited' && meter.level !== 'excluded';
  const detail = `quota-${metric}-detail`;
  const spenders = usage.businesses
    .filter((business) => business.used[metric])
    .sort((a, b) => (b.used[metric] ?? 0) - (a.used[metric] ?? 0));
  // Com um negócio só, a divisão repetiria a barra.
  const divisible = spenders.length > 0 && (manyBusinesses || spenders.length > 1);
  const summary = (
    <>
      <span class="flex items-center justify-between gap-3">
        <span class="text-sm font-medium text-pz-ink">{name}</span>
        <span
          class={cx(
            'flex items-center gap-1.5 text-[13px] tabular-nums',
            texts[meter.level] ?? 'text-pz-ink',
          )}
        >
          {meter.level === 'near' ? `Perto do fim · ${meter.text}` : meter.text}
          {divisible && (
            <ChevronIcon
              class={cx(
                'h-4 w-4 text-pz-muted transition-transform motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          )}
        </span>
      </span>
      {measured && <Bar share={meter.share} fill={fills[meter.level]} />}
    </>
  );
  if (!divisible)
    return (
      <li class="flex flex-col gap-2.5 px-5 py-4" data-quota={metric}>
        {summary}
      </li>
    );
  return (
    <li data-quota={metric}>
      <button
        type="button"
        class="flex w-full flex-col gap-2.5 px-5 py-4 text-left transition-colors hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pz-accent"
        aria-expanded={open}
        aria-controls={detail}
        onClick={() => setOpen(!open)}
      >
        {summary}
      </button>
      <ul
        id={detail}
        hidden={!open}
        aria-label={`${name} por negócio`}
        class={cx('m-0 list-none flex-col gap-2.5 px-5 pb-4 pt-1', open && 'flex')}
      >
        {spenders.map((business) => (
          <li key={business.id} class="flex flex-col gap-1.5 text-[13px]">
            <span class="flex justify-between gap-3">
              <span class="min-w-0 truncate text-pz-ink">{business.name}</span>
              <span class="shrink-0 tabular-nums text-pz-muted">
                {quotaAmount(metric, business.used[metric] ?? 0)}
              </span>
            </span>
            <Bar thin share={(business.used[metric] ?? 0) / meter.used} fill="bg-pz-muted" />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Uso do mês: uma barra por cota; com mais de um negócio, tocar mostra quanto cada um gastou. */
export function UsageSection({
  usage,
  manyBusinesses,
}: {
  usage: BillingUsage;
  manyBusinesses: boolean;
}) {
  return (
    <section id="billingQuota" class="flex flex-col gap-3" aria-labelledby="billingQuotaTitle">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id="billingQuotaTitle" class="m-0 text-base font-semibold text-pz-ink">
          Uso deste mês
        </h3>
        <p id="billingQuotaReset" class={pz.hint}>
          {usage.reset_at
            ? 'Renova em ' + planDay(usage.reset_at)
            : `Renova quando o pagamento for confirmado. Use até ${planDate(usage.grace_until ?? '')}.`}
        </p>
      </div>
      <ul
        id="billingQuotaList"
        class={`${pz.panel} m-0 grid list-none grid-cols-1 divide-y divide-pz-line overflow-hidden p-0`}
      >
        {planMetrics.map(([metric, name]) => (
          <QuotaRow
            key={metric}
            usage={usage}
            metric={metric}
            name={name}
            manyBusinesses={manyBusinesses}
          />
        ))}
      </ul>
    </section>
  );
}
