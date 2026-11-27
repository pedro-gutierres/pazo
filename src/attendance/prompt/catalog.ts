import {
  bookableCatalogServices, catalogItems, selectedCatalogItems, serviceAdvancePayment,
} from '../../catalog/catalog';
import { formatCatalogPrice, formatServicePrice } from '../../catalog/price';
import type { FunnelDefinition } from '../../funnels/contract';
import type { BotConfig, ProcedureItem } from '../../shared/types';
import type { PromptContext } from './types';

function formatCatalogLine(
  item: ProcedureItem,
  bookable: Set<ProcedureItem>,
  options: { hidePrice: boolean; includeDetails: boolean; guidance?: string; includeCheckout?: boolean },
): string {
  let line = `- ${item.name}`;
  if (item.kind === 'physical') line += ' (Produto físico)';
  else if (item.kind === 'digital') line += ' (Produto digital)';
  else if (bookable.has(item)) line += ` (Agendável, duração: ${item.duration})`;

  const price = item.kind === 'physical' || item.kind === 'digital'
    ? formatCatalogPrice(item) ?? item.price
    : formatServicePrice(item);
  if (price && !options.hidePrice) line += ` [Preço: ${price}]`;

  const payment = serviceAdvancePayment(item);
  if (payment) line += ` [${payment}]`;

  if (options.includeDetails) {
    const notes = [
      item.note,
      item.modality === 'presencial'
        ? 'Atendimento presencial.'
        : item.modality === 'online'
          ? 'Atendimento online.'
          : item.modality === 'ambos'
            ? 'Atendimento presencial ou online (pergunte a preferência do cliente).'
            : undefined,
      item.fulfillment,
    ].filter(Boolean).join(' ');
    if (notes) line += ` [Observações: ${notes}]`;
  }

  if (options.includeCheckout && (item.kind === 'physical' || item.kind === 'digital')) {
    if (item.no_checkout_url === true && item.payment_instructions) {
      line += ` | Sem link de pagamento | Como pagar: ${item.payment_instructions}`;
    } else if (item.checkout_url) {
      line += ` | Link: ${item.checkout_url}`;
    }
  }

  if (options.guidance) line += ` | Quando oferecer: ${options.guidance}`;
  return line;
}

export function buildCatalogSection(
  cfg: BotConfig,
  context: PromptContext | undefined,
  canBookAny: boolean,
  allFree: boolean,
): string[] {
  const activeItems = catalogItems(cfg).filter(item => item.checked !== false && Boolean(item.name?.trim()));
  if (!activeItems.length) return [];

  const funnel = context?.funnel;
  const allowCatalogActions = context?.allowCatalogActions === true;
  const priceNever = funnel?.behavior?.price_strategy === 'nunca';
  const hidePrice = allFree || priceNever;
  const bookable = new Set<ProcedureItem>(canBookAny ? bookableCatalogServices(cfg) : []);
  const selected = selectedCatalogItems(cfg, funnel);
  const selectedIds = new Set(selected?.map(item => item.id) ?? []);
  const otherItems = selected ? activeItems.filter(item => !item.id || !selectedIds.has(item.id)) : [];
  const productGuidance = new Map(
    funnel?.objective_type === 'sell_link'
      ? funnel.steps.products.map(entry => [entry.id, entry.guidance])
      : [],
  );

  const lines: string[] = [];
  const hasAdvancePayment = activeItems.some(serviceAdvancePayment);

  if (selected && selected.length > 0) {
    lines.push('', 'OFERTAS PRIORITÁRIAS DESTE FUNIL:');
    if (selected.some(serviceAdvancePayment)) {
      lines.push('- Use apenas as condições de pagamento antecipado cadastradas para o serviço escolhido. Quando houver condições, confirme que o contato as aceita antes de agendar. Se a reserva depender de comprovação, encaminhe a verificação para a equipe. Nunca afirme que recebeu ou verificou um pagamento.');
    }
    for (const item of selected) {
      lines.push(formatCatalogLine(item, bookable, {
        hidePrice,
        includeDetails: true,
        guidance: productGuidance.get(item.id),
        includeCheckout: funnel?.objective_type === 'sell_link',
      }));
    }
  } else {
    lines.push('', 'CATÁLOGO DE PRODUTOS E SERVIÇOS:');
    if (hasAdvancePayment) {
      lines.push('- Use apenas as condições de pagamento antecipado cadastradas para o serviço escolhido. Quando houver condições, confirme que o contato as aceita antes de agendar. Nunca afirme que recebeu ou verificou um pagamento.');
    }
    for (const item of activeItems) {
      lines.push(formatCatalogLine(item, bookable, {
        hidePrice,
        includeDetails: true,
        includeCheckout: false,
      }));
    }
  }

  if (otherItems.length > 0) {
    lines.push('', 'DEMAIS ITENS DO CATÁLOGO DO NEGÓCIO (FORA DESTE FUNIL):');
    lines.push('- Dê sempre preferência às ofertas prioritárias do funil acima.');
    lines.push('- Se o contato perguntar sobre algum item abaixo, responda naturalmente mantendo o tom de voz configurado e use a ferramenta consultar_catalogo se precisar de detalhes completos (descrição, modalidade, entrega ou condições).');
    if (allowCatalogActions) {
      lines.push('- Ações fora do funil ATIVADAS neste canal: se o cliente recusar ou mostrar resistência à oferta do funil e pedir uma alternativa abaixo, você pode usar obter_link_compra (para produtos) ou agendar_horario (para serviços agendáveis, confirmando antes condições de pagamento antecipado se houver). Nunca invente links.');
    } else {
      lines.push('- Ações fora do funil DESATIVADAS neste canal: você pode tirar dúvidas sobre os itens abaixo, mas NÃO venda, NÃO envie link de pagamento e NÃO agende nenhum item fora do funil. Se o cliente insistir em contratar ou agendar outro item, informe que a equipe humana pode ajudá-lo por aqui.');
    }
    for (const item of otherItems) {
      lines.push(formatCatalogLine(item, bookable, {
        hidePrice: priceNever,
        includeDetails: false,
        includeCheckout: false,
      }));
    }
  }

  return lines;
}

export function resolveSingleSalesLink(cfg: BotConfig, funnel?: FunnelDefinition | null): string {
  if (funnel?.objective_type !== 'sell_link' || funnel.steps.products.length !== 1) return '';
  const item = catalogItems(cfg).find(entry => entry.id === funnel.steps.products[0].id);
  if (!item || item.no_checkout_url === true) return '';
  return item.checkout_url ?? '';
}
