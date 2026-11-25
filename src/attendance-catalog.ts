import { redactAssistantText, redactSecrets, withoutActionTags } from './assistant-text';
import type { AttendanceIntent, CatalogRequest } from './attendance-intent';
import { bookableCatalogServices, catalogItems, catalogPending, catalogSelection, selectedCatalogItems, serviceAdvancePayment, type CatalogItem } from './catalog';
import { formatCatalogPrice, formatServicePrice } from './catalog-price';
import type { ChatTurn } from './claude';
import { isServiceBooking, type FunnelDefinition } from './funnel-contract';
import { funnelWebUrl } from './funnel-validation';
import type { BotConfig, ProcedureItem } from './types';

export const catalogTeamNextStep = 'A equipe pode ajudar você a concluir esse pedido por aqui.';
const clarifyCatalog = 'Qual é o nome do serviço ou produto que você procura?';
const noCatalogContext = 'Vou encaminhar sua dúvida para a equipe, que pode ajudar com as informações que faltam.';
export const catalogSupportReason = 'Faltam informações no catálogo para atender ao pedido.';

export type CatalogBooking = {
  serviceId: string;
  scheduledAt: string;
  customerName: string;
  professionalName?: string;
};

type CatalogAssistance =
  | { text: string; handoff?: true }
  | { booking: CatalogBooking };

const normalize = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '')
  .toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const links = /(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"']+/gi;
const publicText = (text: string | undefined, limit = 450) => withoutActionTags(redactSecrets(text ?? ''))
  .replace(links, '').replace(/\s+/g, ' ').trim().slice(0, limit);
const isService = (item: ProcedureItem) => !item.kind || item.kind === 'service';

export function futureCatalogSlot(at: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) return false;
  const slot = Date.parse(at.replace(' ', 'T') + ':00-03:00');
  return Number.isFinite(slot) && slot > Date.now()
    && new Date(slot - 3 * 60 * 60_000).toISOString().slice(0, 16).replace('T', ' ') === at;
}

export function catalogBookingTime(at: string) {
  const [date, time] = at.split(' ');
  return date.split('-').reverse().join('/') + ' às ' + time;
}

function belongsToFunnel(config: BotConfig, funnel: FunnelDefinition | null, id: string) {
  const selection = catalogSelection(funnel);
  if (selection) return selection.includes(id);
  if (isServiceBooking(funnel)) return bookableCatalogServices(config).some(item => item.id === id);
  const item = catalogItems(config).find(entry => entry.id === id);
  return funnel?.objective_type === 'sell_link' && funnel.steps.conversion_offers?.some(
    offer => normalize(offer.name) === normalize(item?.name ?? ''),
  );
}

function details(item: CatalogItem) {
  return {
    description: publicText(item.note),
    price: isService(item) && item.pricing === 'free' ? 'Gratuito' : formatCatalogPrice(item),
    duration: isService(item) ? publicText(item.duration, 50) : '',
    modality: item.modality === 'online' ? 'Online' : item.modality === 'presencial' ? 'Presencial' : '',
    fulfillment: publicText(item.fulfillment),
    payment: serviceAdvancePayment(item),
  };
}

function describe(item: CatalogItem) {
  const detail = details(item);
  return [
    publicText(item.name, 160),
    detail.description,
    detail.price && 'Preço: ' + detail.price,
    detail.duration && 'Duração: ' + detail.duration,
    detail.modality,
    detail.fulfillment,
    detail.payment,
  ].filter(Boolean).join('\n');
}

export function catalogBookingService(config: BotConfig, id: string) {
  return bookableCatalogServices(config).find(item => item.id === id
    && (item.pricing === 'free' || (item.pricing === 'paid' && formatCatalogPrice(item)))
    && catalogPending(item).length === 0);
}

function prepareBooking(item: CatalogItem, request: CatalogRequest, history: ChatTurn[], simulation: boolean): CatalogAssistance {
  const name = publicText(item.name, 160);
  const prefix = 'Posso tentar reservar ' + name + ' em ';
  const price = formatServicePrice(item);
  const payment = details(item).payment;
  const suffix = '? Condição: ' + price + '.' + (payment ? '\n\n' + payment : '');
  const expectedSuffix = simulation ? redactAssistantText(suffix) : suffix;
  const previous = history.slice(0, -1).at(-1);
  const consent = normalize(history.at(-1)?.content ?? '');
  const confirmed = /^(?:sim|confirmo|confirmado|pode|pode sim|pode marcar|pode agendar|pode reservar|pode confirmar|sim pode (?:marcar|agendar|reservar|confirmar))(?: por favor)?$/.test(consent);
  if (confirmed && previous?.role === 'assistant'
    && previous.content.startsWith(prefix) && previous.content.endsWith(expectedSuffix)) {
    const slot = previous.content.slice(prefix.length, -expectedSuffix.length);
    const match = /^(\d{2}\/\d{2}\/\d{4}) às (\d{2}:\d{2}) para (.+?)(?: com profissional (.+))?$/.exec(slot);
    if (match) {
      const scheduledAt = match[1].split('/').reverse().join('-') + ' ' + match[2];
      if (futureCatalogSlot(scheduledAt)) return { booking: { serviceId: item.id, scheduledAt, customerName: match[3], professionalName: match[4] } };
    }
  }
  const customerName = publicText(request.customerName, 120);
  const professionalName = publicText(request.professionalName, 120);
  const at = request.scheduledAt ?? '';
  if (!at.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/) || !customerName) {
    return { text: describe(item) + '\n\n' + (!customerName
      ? 'Em qual nome podemos fazer a reserva?' : 'Qual dia e horário você prefere?') };
  }
  if (!futureCatalogSlot(at)) return { text: 'Qual dia e horário futuro você prefere?' };
  return { text: prefix + catalogBookingTime(at) + ' para ' + customerName
    + (professionalName ? ' com profissional ' + professionalName : '') + suffix };
}

export function assistFromCatalog(options: {
  config: BotConfig;
  funnel: FunnelDefinition | null;
  intent: AttendanceIntent;
  request?: CatalogRequest;
  history: ChatTurn[];
  allowActions: boolean;
  canBook: boolean;
  simulation?: boolean;
}): CatalogAssistance | undefined {
  const { config, funnel, intent, request, history, allowActions, canBook, simulation = false } = options;
  const previous = history.slice(0, -1).at(-1);
  const clarificationAsked = previous?.role === 'assistant' && previous.content.startsWith(clarifyCatalog);
  const missing = (): CatalogAssistance => clarificationAsked
    ? { text: noCatalogContext, handoff: true } : { text: clarifyCatalog };
  if (!request) return intent === 'clarify' && clarificationAsked ? missing() : undefined;
  if (request.action === 'schedule' && intent === 'funnel' && funnel?.objective_type === 'qualify_handoff') return;

  const entries = catalogItems(config).filter((item): item is CatalogItem => Boolean(
    item?.id && item.name?.trim() && item.checked !== false
    && (request.kind === 'service' ? isService(item) : request.kind !== 'product' || !isService(item)),
  ));
  if (request.list) {
    const offers = intent === 'funnel' && request.kind !== 'service' && funnel?.objective_type === 'sell_link'
      ? selectedCatalogItems(config, funnel) ?? entries : entries;
    if (!offers.length) return { text: noCatalogContext, handoff: true };
    const names = offers.slice(0, 5).map(item => publicText(item.name, 160));
    return { text: (offers.length > names.length ? 'Algumas opções do catálogo: ' : 'Opções do catálogo: ')
      + names.join(', ') + '. Qual delas você quer conhecer?' };
  }

  const query = normalize(request.query ?? '');
  if (!query) return missing();
  const exact = entries.filter(item => normalize(item.name) === query);
  const matches = exact.length ? exact : entries.filter(item => (' ' + normalize(item.name) + ' ').includes(' ' + query + ' '));
  if (!matches.length) return missing();
  if (matches.length > 1) {
    if (clarificationAsked) return { text: noCatalogContext, handoff: true };
    return { text: clarifyCatalog + ' Encontrei estas opções: ' + matches.slice(0, 5).map(item => publicText(item.name, 160)).join(', ') + '.' };
  }
  const item = matches[0];
  if (intent === 'funnel' && belongsToFunnel(config, funnel, item.id)) return undefined;

  if (request.action === 'info' || intent !== 'funnel') {
    const detail = details(item);
    const requested = request.detail;
    if (requested === 'payment' && isService(item) && item.pricing === 'paid' && !detail.payment) {
      return { text: 'O cadastro de ' + publicText(item.name, 160) + ' não prevê pagamento antecipado.' };
    }
    if (requested && (!(requested in detail) || !detail[requested as keyof typeof detail])) {
      return { text: describe(item) + '\n\n' + noCatalogContext, handoff: true };
    }
    return { text: describe(item) };
  }
  if (!allowActions) return { text: describe(item) + '\n\n' + catalogTeamNextStep };
  if (request.action === 'buy' && !isService(item)) {
    if (catalogPending(item).length) return { text: describe(item) + '\n\n' + noCatalogContext, handoff: true };
    const checkout = item.no_checkout_url === true ? publicText(item.payment_instructions, 1000) : funnelWebUrl(item.checkout_url);
    return checkout
      ? { text: describe(item) + '\n\n' + (item.no_checkout_url === true ? checkout : 'Link para comprar: ' + checkout) }
      : { text: describe(item) + '\n\n' + noCatalogContext, handoff: true };
  }
  if (request.action === 'schedule' && isService(item)) {
    if (!canBook) return { text: describe(item) + '\n\n' + catalogTeamNextStep };
    if (catalogBookingService(config, item.id)) return prepareBooking(item, request, history, simulation);
    return { text: describe(item) + '\n\n' + noCatalogContext, handoff: true };
  }
  return { text: describe(item) + '\n\n' + catalogTeamNextStep };
}
