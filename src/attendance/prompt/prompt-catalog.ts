import {
  bookableCatalogServices,
  catalogItems,
  selectedCatalogItems,
  serviceAdvancePayment,
} from '../../catalog';
import { formatOfferPrice, PRICE_TO_AGREE } from '../../catalog';
import { productSteps, type AttendanceDefinition } from '../../rules';
import type { CatalogItem } from '../../shared/types';
import type { PromptContext } from './prompt-types';

function formatCatalogLine(
  item: CatalogItem,
  bookable: Set<CatalogItem>,
  options: {
    hidePrice: boolean;
    includeDetails: boolean;
    guidance?: string;
    includeCheckout?: boolean;
  },
): string {
  let line = `- ${item.name}`;
  if (item.kind === 'physical') line += ' (Produto físico)';
  else if (item.kind === 'digital') line += ' (Produto digital)';
  else if (bookable.has(item)) line += ` (Agendável, duração: ${item.duration})`;

  const price = formatOfferPrice(item);
  if (price && !options.hidePrice)
    line +=
      price === PRICE_TO_AGREE
        ? ` [Preço: ${price} com a equipe; não informe nem estime valor]`
        : ` [Preço: ${price}]`;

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
      item.fulfillment?.trim()
        ? `${item.kind === 'digital' ? 'Acesso' : 'Entrega deste produto'}: ${item.fulfillment.trim()}`
        : undefined,
    ]
      .filter(Boolean)
      .join(' ');
    if (notes) line += ` [Observações: ${notes}]`;
  }

  if (options.includeCheckout && (item.kind === 'physical' || item.kind === 'digital')) {
    const free = item.pricing === 'free';
    if (item.no_checkout_url === true && item.payment_instructions) {
      line += free
        ? ` | Sem link | Como solicitar: ${item.payment_instructions}`
        : ` | Sem link de pagamento | Como pagar: ${item.payment_instructions}`;
    } else if (item.checkout_url) {
      line += free ? ` | Link de entrega: ${item.checkout_url}` : ` | Link: ${item.checkout_url}`;
    }
  }

  if (options.guidance) line += ` | Quando oferecer: ${options.guidance}`;
  return line;
}

export function buildCatalogSection(
  catalog: readonly CatalogItem[],
  context: PromptContext | undefined,
  canBookAny: boolean,
  allFree: boolean,
): string[] {
  const activeItems = catalogItems(catalog).filter(
    (item) => item.checked !== false && Boolean(item.name?.trim()),
  );
  if (!activeItems.length) return [];

  const rule = context?.rule;
  const allowCatalogActions = context?.allowCatalogActions === true;
  const priceNever = rule?.behavior?.price_strategy === 'nunca';
  const hidePrice = allFree || priceNever;
  const bookable = new Set<CatalogItem>(canBookAny ? bookableCatalogServices(catalog) : []);
  const selected = selectedCatalogItems(catalog, rule);
  const selectedIds = new Set(selected?.map((item) => item.id) ?? []);
  const otherItems = selected
    ? activeItems.filter((item) => !item.id || !selectedIds.has(item.id))
    : [];
  const products = productSteps(rule)?.products;
  const productGuidance = new Map(products?.map((entry) => [entry.id, entry.guidance]));

  const lines: string[] = [];
  const hasAdvancePayment = activeItems.some(serviceAdvancePayment);
  const serviceItems = activeItems.filter((item) => item.kind === 'service');
  const mixedDeposits =
    hasAdvancePayment &&
    new Set(serviceItems.map((item) => serviceAdvancePayment(item) ?? '')).size > 1;
  const depositClarification = mixedDeposits
    ? '- As condições de sinal variam conforme o serviço (serviços sem sinal cadastrado não exigem pagamento antecipado). Se o contato perguntar sobre sinal sem especificar qual serviço deseja, pergunte primeiro qual serviço antes de informar valor ou percentual.'
    : '';

  if (selected && selected.length > 0) {
    lines.push('', 'OFERTAS PRIORITÁRIAS DESTA REGRA:');
    if (selected.some(serviceAdvancePayment)) {
      lines.push(
        '- Use apenas as condições de pagamento antecipado cadastradas para o serviço escolhido. Quando houver condições, confirme que o contato as aceita antes de agendar. Se a reserva depender de comprovação, encaminhe a verificação para a equipe. Nunca afirme que recebeu ou verificou um pagamento.',
      );
      if (depositClarification) lines.push(depositClarification);
    }
    for (const item of selected) {
      lines.push(
        formatCatalogLine(item, bookable, {
          hidePrice,
          includeDetails: true,
          guidance: productGuidance.get(item.id),
          includeCheckout: Boolean(products),
        }),
      );
    }
  } else {
    lines.push('', 'CATÁLOGO DE PRODUTOS E SERVIÇOS:');
    if (hasAdvancePayment) {
      lines.push(
        '- Use apenas as condições de pagamento antecipado cadastradas para o serviço escolhido. Quando houver condições, confirme que o contato as aceita antes de agendar. Nunca afirme que recebeu ou verificou um pagamento.',
      );
      if (depositClarification) lines.push(depositClarification);
    }
    for (const item of activeItems) {
      lines.push(
        formatCatalogLine(item, bookable, {
          hidePrice,
          includeDetails: true,
          includeCheckout: false,
        }),
      );
    }
  }

  if (otherItems.length > 0) {
    lines.push('', 'DEMAIS ITENS DO CATÁLOGO DO NEGÓCIO (FORA DESTA REGRA):');
    lines.push('- Dê sempre preferência às ofertas prioritárias da regra acima.');
    lines.push(
      '- Se o contato perguntar sobre algum item abaixo, responda naturalmente mantendo o tom de voz configurado e use a ferramenta consultar_catalogo se precisar de detalhes completos (descrição, modalidade, entrega ou condições).',
    );
    if (allowCatalogActions) {
      lines.push(
        '- Ações fora da regra ATIVADAS neste canal: se o cliente recusar ou mostrar resistência à oferta da regra e pedir uma alternativa abaixo, você pode usar obter_link_compra (para produtos) ou agendar_horario (para serviços agendáveis, confirmando antes condições de pagamento antecipado se houver). Nunca invente links.',
      );
    } else {
      lines.push(
        '- Ações fora da regra DESATIVADAS neste canal: você pode tirar dúvidas sobre os itens abaixo, mas NÃO venda, NÃO envie link de pagamento e NÃO agende nenhum item fora da regra. Se o cliente insistir em contratar ou agendar outro item, informe que a equipe humana pode ajudá-lo por aqui.',
      );
    }
    for (const item of otherItems) {
      lines.push(
        formatCatalogLine(item, bookable, {
          hidePrice: priceNever,
          includeDetails: false,
          includeCheckout: false,
        }),
      );
    }
  }

  return lines;
}

export function resolveSingleSalesLink(
  catalog: readonly CatalogItem[],
  rule?: AttendanceDefinition | null,
): string {
  const products = productSteps(rule)?.products;
  if (products?.length !== 1) return '';
  const firstProduct = products[0];
  if (!firstProduct) return '';
  const item = catalogItems(catalog).find((entry) => entry.id === firstProduct.id);
  if (!item || item.no_checkout_url === true) return '';
  return item.checkout_url ?? '';
}
