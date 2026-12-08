import type { HomeNumberId, HomeStepId, PresetId } from '../shared/business-presets';

/** Um passo da jornada do Início: feito ou não, e a tela que resolve. */
export type HomeStep = {
  id: HomeStepId;
  done: boolean;
  /** Aba do painel que resolve o passo (ex.: `servicos`, `conexoes/whatsapp`). */
  tab: string;
  /** O dono pode seguir sem ele (ex.: sinal no orçamento). */
  optional?: boolean;
};

export const HOME_PENDING_IDS = [
  'pix_to_check',
  'waiting_conversations',
  'channel_down',
  'stalled_quotes',
  'online_payments',
] as const;
export type HomePendingId = (typeof HOME_PENDING_IDS)[number];

/** Algo que espera o dono agora. Só aparece quando existe. */
export type HomePending = { id: HomePendingId; count: number; tab: string };

export type HomeNumber = { id: HomeNumberId; value: number };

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
};
