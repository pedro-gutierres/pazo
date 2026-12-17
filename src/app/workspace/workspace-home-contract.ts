import { defineRoute, responseOf } from '../../shared/api-contract';
import type { HomeNumberId, HomeStepId, PresetId } from '../../shared/business-presets';
import type { ReadinessIssue } from '../../shared/readiness-contract';
import type { CatalogPriceType } from '../../shared/vertical-contract';

export type HomeSuggestedOffer = {
  key: string;
  name: string;
  category: string;
  duration?: string;
  price_type: CatalogPriceType;
  return_after_days?: number;
};

/** Um passo da jornada do Início: feito ou não, e a tela que resolve. */
export type HomeStep = {
  id: HomeStepId;
  done: boolean;
  /** Aba do painel que resolve o passo (ex.: `servicos`, `conexoes`). */
  tab: string;
  /** O dono pode seguir sem ele (ex.: sinal no orçamento). */
  optional?: boolean;
  /** Item específico para abrir diretamente (ex.: primeiro serviço incompleto). */
  itemId?: string;
  /** Quantidade de itens ativos incompletos para completar em vez de sugerir adicionar. */
  incompleteCount?: number;
  /** Seção ou campo alvo tipado. */
  section?: string;
  field?: string;
};

export const HOME_PENDING_IDS = [
  'pix_to_check',
  'waiting_conversations',
  'channel_down',
  'stalled_quotes',
  'online_payments',
  'owner_questions',
  'grave_cases',
] as const;
export type HomePendingId = (typeof HOME_PENDING_IDS)[number];

/** Algo que espera o dono agora. Só aparece quando existe. */
export type HomePending = { id: HomePendingId; count: number; tab: string };

export type HomeNumber = { id: HomeNumberId; value: number };

/** Dúvida que a IA não soube e espera a resposta do dono. */
export type HomeOwnerQuestion = { id: string; question: string; contact_name: string };

export const HOME_QUICK_ACTIONS = ['block_time', 'close_day', 'pause_ai'] as const;
export type HomeQuickAction = (typeof HOME_QUICK_ACTIONS)[number];

/** Início do negócio: jornada até a IA atender e, depois, o resumo do dia. */
export type WorkspaceHome = {
  preset_id: PresetId;
  niche_template: string | null;
  /** A IA já atende em pelo menos um canal. */
  live: boolean;
  journey: HomeStep[];
  pending: HomePending[];
  numbers: HomeNumber[];
  /** Titular de um negócio ainda vazio: pode contar de novo e remontar no lugar. */
  can_rebuild: boolean;
  /** Modelos para onde o negócio pode crescer (só para o titular). */
  growth: PresetId[];
  /** Conversas em que clientes pediram produto, num negócio que ainda não vende. */
  product_requests: number;
  /** Pede você: dúvidas que a IA perguntou ao dono. */
  owner_questions: HomeOwnerQuestion[];
  /** Ajustes rápidos; vazio para quem não cuida do negócio. */
  quick_actions: HomeQuickAction[];
  /** Pendências bloqueantes calculadas pela fonte única de prontidão. */
  issues?: ReadinessIssue[];
  /** Recomendações opcionais (nunca bloqueiam teste nem ativação). */
  recommendations?: ReadinessIssue[];
  /** Verdadeiro quando todos os canais estão pausados mas já há atendimento pronto para retomar. */
  paused_ready?: boolean;
  /** Sugestões do pacote de nicho ainda não adotadas no catálogo (nunca gravadas automaticamente). */
  suggested_offers?: HomeSuggestedOffer[];
};

export const workspaceHomeRoute = defineRoute({
  method: 'GET',
  path: '/api/workspace/home',
  response: responseOf<WorkspaceHome>(),
});
