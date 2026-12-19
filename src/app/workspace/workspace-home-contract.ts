import { defineRoute, responseOf } from '../../shared/api-contract';
import type {
  HomeChartId,
  HomeOpportunityId,
  HomeStepId,
  PresetId,
} from '../../shared/business-presets';
import type { SupportedChannel } from '../../shared/types';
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

export type HomeNeedId =
  | 'ai_paused'
  | 'grave_case'
  | 'owner_question'
  | 'waiting_conversations'
  | 'pix_to_check'
  | 'quotes_waiting'
  | 'channel_down'
  | 'online_payments'
  | 'grow_products';

/** Algo que espera o dono agora. Só vem quando existe, já na ordem de mostrar. */
export type HomeNeed = {
  id: HomeNeedId;
  /** Quantos casos o item junta. */
  count: number;
  /** Aba do painel que resolve. */
  tab: string;
  /** O caso, ou o mais antigo deles: quem é, do que se trata e desde quando (ISO). */
  who?: string;
  about?: string;
  since?: string;
  cents?: number;
  /** Com um caso só, a conversa ou o orçamento que abre direto. */
  conversation?: { id: string; channel: SupportedChannel };
  itemId?: string;
  /** Dúvida da IA, respondida sem sair do Início. */
  questionId?: string;
};

export type HomeAppointment = {
  id: number;
  person: number;
  /** `HH:MM`; o fim vai até `24:00`. */
  start: string;
  end: string;
  contact: string;
  service: string;
  state: 'confirmed' | 'open' | 'missed';
};

export type HomeNextAppointment = {
  /** `AAAA-MM-DD` */
  day: string;
  start: string;
  contact: string;
  service: string;
  person: string;
  /** É o único horário que o negócio já teve. */
  first: boolean;
};

/** O gráfico grande, conforme o jeito de trabalhar do negócio. */
export type HomeDay =
  | {
      kind: 'agenda';
      /** Agora, `HH:MM`. */
      now: string;
      /** Primeira e última hora da linha do dia. */
      from: number;
      to: number;
      people: { id: number; name: string }[];
      appointments: HomeAppointment[];
      next: HomeNextAppointment | null;
    }
  | {
      kind: 'orders_hours';
      /** Agora, `HH:MM`. */
      now: string;
      count: number;
      cents: number;
      /** É o primeiro pedido do negócio. */
      first: boolean;
      stages: { new: number; preparing: number; out: number; ready: number };
      /** `usual` só com 3 semanas de histórico no mesmo dia da semana. */
      hours: { hour: number; value: number; usual?: number }[];
    }
  | {
      kind: 'sales_week';
      source: 'orders' | 'link';
      count: number;
      cents: number;
      first: boolean;
      to_prepare: number;
      days: HomePoint[];
    }
  | { kind: 'quotes'; waiting: number; sent: number; approved: number; approved_cents: number }
  | {
      kind: 'funnel';
      new_contacts: number;
      visits: number;
      next: HomeNextAppointment | null;
      stages: { name: string; count: number }[];
    };

/** Um ponto por dia (`AAAA-MM-DD`) ou por trecho do mês (`1 a 7`). */
export type HomePoint = { label: string; value: number; count?: number };

/** O que a IA fechou: horários, pedidos, vendas por link ou orçamentos abertos. */
export type HomeAiResult = 'appointments' | 'orders' | 'sales' | 'quotes';

/** Gráfico pequeno. Só vem quando tem o que mostrar. */
export type HomeChart = {
  id: HomeChartId;
  total: number;
  /** Em `ai_results`, o que `total` conta (ou soma, em centavos). */
  what?: HomeAiResult;
  points?: HomePoint[];
  rows?: { label: string; value: number }[];
  /** O todo de que `total` faz parte (faltas de quantos horários, valor de quantos orçamentos). */
  of?: number;
  /** A semana anterior, só com 3 semanas de histórico. */
  previous?: number;
  /** Contatos novos que já compraram. */
  bought?: number;
  /** Conversas atendidas fora do horário cadastrado. */
  outside_hours?: number;
};

/** Alguém que vale chamar, com o que ajuda a puxar assunto. */
export type HomePerson = {
  /** Contato, conversa ou orçamento. */
  id: string;
  name: string;
  phone?: string;
  /** Usuário do Instagram. */
  username?: string;
  conversation?: { id: string; channel: SupportedChannel };
  /** O serviço. */
  about?: string;
  /** Última visita, pedido, mensagem ou envio (ISO). */
  since: string;
};

/** A oportunidade do nicho. `people` traz as primeiras; `total` conta todas. */
export type HomeOpportunity = { kind: HomeOpportunityId; total: number; people: HomePerson[] };

/** Início do negócio: os passos até a IA atender e, depois, o dia. */
export type WorkspaceHome = {
  preset_id: PresetId;
  niche_template: string | null;
  /** `setup`: a IA nunca atendeu; `paused`: já atendeu e está desligada. */
  moment: 'setup' | 'live' | 'paused';
  /** Dia de hoje em Brasília, `AAAA-MM-DD`. */
  today: string;
  /** Passos até a IA atender; vazio fora de `setup` e para quem só acompanha. */
  journey: HomeStep[];
  /** Sugestões do pacote de nicho ainda não adotadas no catálogo (nunca gravadas sozinhas). */
  suggested_offers: HomeSuggestedOffer[];
  /** Titular de um negócio ainda vazio: pode contar de novo e remontar no lugar. */
  can_rebuild: boolean;
  /** Precisa de você; vazio para quem só acompanha. */
  needs: HomeNeed[];
  /** Quem vale chamar; `null` sem ninguém ou para quem só acompanha. */
  opportunity: HomeOpportunity | null;
  day: HomeDay | null;
  charts: HomeChart[];
};

export const workspaceHomeRoute = defineRoute({
  method: 'GET',
  path: '/api/workspace/home',
  response: responseOf<WorkspaceHome>(),
});
