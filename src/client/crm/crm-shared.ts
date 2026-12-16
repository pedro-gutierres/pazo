import type {
  ConversationCrmDetail,
  ConversationFollowupDetail,
  CrmCard,
  CrmDeal,
  CrmStage,
} from '../../crm/crm-contract';

/** Estágio no painel; o rascunho de um estágio novo ainda não tem posição. */
export type Stage = Omit<CrmStage, 'position'>;
export type Card = CrmCard;
export type Deal = CrmDeal;
export type CrmDetail = ConversationCrmDetail;
export type FollowupDetail = ConversationFollowupDetail;

export const money = (cents: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const localDate = (epoch: number) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(epoch);

/** Histórico de quem já comprou em ciclos anteriores: "Já comprou 2× · R$ 160,00". */
export function purchaseHistory(card: {
  previous_sale_count?: number;
  previous_sales_cents?: number;
}) {
  const count = card.previous_sale_count ?? 0;
  return count > 0 ? `Já comprou ${count}× · ${money(card.previous_sales_cents ?? 0)}` : '';
}
