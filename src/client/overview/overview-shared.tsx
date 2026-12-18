import type {
  Overview,
  OverviewStatusFilter,
  OverviewWorkspace,
} from '../../app/workspace/overview-contract';
import { connectionTab, workspacePath } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../shared/types';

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
  /** Negócio arquivado sendo excluído de vez; `null` com a janela fechada. */
  deleting?: OverviewDeletion | null;
};

/** Exclusão de vez: o nome digitado precisa bater com o do negócio. */
export type OverviewDeletion = {
  slug: string;
  name: string;
  typed: string;
  saving: boolean;
  error: string;
};

export type OverviewActions = {
  onCreate: () => void;
  onSearch?: (query: string) => void;
  onStatusFilter?: (status: OverviewStatusFilter) => void;
  onClearSearch?: () => void;
  onPage?: (page: number) => void;
  onRestore?: (slug: string) => void;
  onArchive?: (slug: string) => void;
  onDelete?: (slug: string) => void;
  onDeleteInput?: (typed: string) => void;
  onDeleteConfirm?: () => void;
  onDeleteClose?: () => void;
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
  deleting: null,
};

export const overviewChannels = ['whatsapp', 'instagram'] as const;

export const connectionPath = (userSlug: string, slug: string, channel: SupportedChannel) =>
  workspacePath(userSlug, slug, connectionTab(channel));
