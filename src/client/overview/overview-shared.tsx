import type {
  Overview,
  OverviewStatusFilter,
  OverviewWorkspace,
} from '../../app/workspace/overview-contract';
import { connectionTab, workspacePath } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../shared/types';
import { cx } from '../components';

export type { Overview, OverviewStatusFilter, OverviewWorkspace };

/** Limite mensal de respostas sendo editado; `null` com a janela fechada. */
export type OverviewQuota = {
  slug: string;
  name: string;
  limit: string;
  saving: boolean;
  error: string;
};

export type OverviewState = {
  /** Slug da conta, para montar os links de cada negócio. */
  userSlug: string;
  overview: Overview | null;
  status: string;
  error: boolean;
  /** Quem criou a conta pode criar negócios (fora do endereço de uma equipe). */
  canCreate: boolean;
  quota: OverviewQuota | null;
  query: string;
  statusFilter: OverviewStatusFilter;
  page: number;
  /** Negócio arquivado que está voltando agora. */
  restoring?: string | null;
};

export type OverviewActions = {
  onCreate: () => void;
  onOpenPlan?: () => void;
  onSearch?: (query: string) => void;
  onStatusFilter?: (status: OverviewStatusFilter) => void;
  onClearSearch?: () => void;
  onPage?: (page: number) => void;
  onRestore?: (slug: string) => void;
  onQuota: (slug: string) => void;
  onQuotaInput: (limit: string) => void;
  onQuotaSave: () => void;
  onQuotaClose: () => void;
};

export const initialOverviewState: OverviewState = {
  userSlug: '',
  overview: null,
  status: '',
  error: false,
  canCreate: false,
  quota: null,
  query: '',
  statusFilter: 'all',
  page: 1,
  restoring: null,
};

export const formatNumber = new Intl.NumberFormat('pt-BR');
export const formatDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
export const overviewStates: Record<string, string> = {
  connected: 'Conectado',
  disconnected: 'Desconectado',
  error: 'Falha na conexão',
  unconfigured: 'Não conectado',
  unknown: 'Aguardando verificação',
  exhausted: 'Chegou ao limite deste mês',
  warning: 'Mais de 80% do limite usado',
};

export const overviewChannels = ['whatsapp', 'instagram'] as const;

export const overviewLinkClass =
  'font-medium text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
export const connectionPath = (userSlug: string, slug: string, channel: SupportedChannel) =>
  workspacePath(userSlug, slug, connectionTab(channel));

export function UsageMeter({
  used,
  limit,
  state = 'ok',
}: {
  used: number;
  limit: number | null;
  state?: string;
}) {
  const ratio = limit === null ? 0 : limit === 0 ? 1 : Math.min(used / limit, 1);
  return (
    <span class="flex min-w-[6rem] flex-col gap-1.5">
      <span class="tabular-nums text-pz-ink">
        {formatNumber.format(used)} /{' '}
        {limit === null ? 'sem limite definido' : formatNumber.format(limit)}
      </span>
      {limit !== null && (
        <span
          role="progressbar"
          aria-label="Uso de respostas"
          aria-valuemin={0}
          aria-valuemax={Math.max(limit, 1)}
          aria-valuenow={limit === 0 ? 1 : Math.min(used, limit)}
          data-state={state}
          class="block h-1.5 w-full overflow-hidden rounded-full bg-pz-soft"
        >
          <span
            class={cx(
              'block h-full rounded-full',
              state === 'exhausted'
                ? 'bg-pz-danger'
                : state === 'warning'
                  ? 'bg-pz-attention-mark'
                  : 'bg-pz-ink',
            )}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </span>
      )}
    </span>
  );
}

export function QuotaButton({ slug, onQuota }: { slug: string; onQuota: (slug: string) => void }) {
  return (
    <button
      type="button"
      class={cx(overviewLinkClass, 'bg-transparent p-0 text-left')}
      data-overview-quota={slug}
      onClick={() => onQuota(slug)}
    >
      Limite por mês
    </button>
  );
}
