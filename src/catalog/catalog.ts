import { redactSecrets, withoutActionTags } from '../shared/text-sanitize';
import { durationMinutes } from '../shared/dates';
import {
  catalogItems,
  catalogProductPending,
  catalogServices,
  formatCatalogPrice,
  productFreeInstructionsLabel,
  productFulfillmentLabel,
  productInstructionsLabel,
  productLinkLabel,
  productPaymentInstructionsLabel,
  productPaymentInstructionsLimit,
  professionalOffers,
  professionalScope,
  readCatalogPrice,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
  type CatalogDirectory,
  type CatalogEntry,
  type ProfessionalScope,
  type StoredCatalogItem,
} from './catalog-contract';
import { bookingSteps, productSteps, ruleMeeting, type AttendanceDefinition } from '../rules';
import { ruleWebUrl } from '../rules';
import type { CatalogItem, ProfessionalRecord } from '../shared/types';

export {
  catalogItems,
  catalogProductPending,
  catalogServices,
  productFreeInstructionsLabel,
  productFulfillmentLabel,
  productInstructionsLabel,
  productLinkLabel,
  productPaymentInstructionsLabel,
  productPaymentInstructionsLimit,
  professionalOffers,
  professionalScope,
  readCatalogPrice,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
  type CatalogDirectory,
  type CatalogEntry,
  type ProfessionalScope,
  type StoredCatalogItem,
};

export const catalogName = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

export function normalizeCatalogText(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function catalogProducts(items?: readonly CatalogItem[] | null): StoredCatalogItem[] {
  return catalogItems(items).filter((item): item is StoredCatalogItem =>
    Boolean(item?.id && (item.kind === 'physical' || item.kind === 'digital')),
  );
}

export function bookableCatalogServices(items?: readonly CatalogItem[] | null) {
  return catalogServices(items).filter(
    (item) =>
      item.checked !== false && item.name?.trim() && durationMinutes(item.duration) !== null,
  );
}

export function catalogBookingService(items: readonly CatalogItem[], id: string) {
  return bookableCatalogServices(items).find(
    (item) =>
      item.id === id &&
      (item.pricing === 'free' || (item.pricing === 'paid' && Boolean(formatCatalogPrice(item)))) &&
      catalogPending(item).length === 0,
  );
}

export function futureCatalogSlot(at: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) return false;
  const slot = Date.parse(at.replace(' ', 'T') + ':00-03:00');
  return (
    Number.isFinite(slot) &&
    slot > Date.now() &&
    new Date(slot - 3 * 60 * 60_000).toISOString().slice(0, 16).replace('T', ' ') === at
  );
}

export function formatBookingTime(at: string) {
  const [date = '', time = ''] = at.split(' ');
  return date.split('-').reverse().join('/') + ' às ' + time;
}

export function professionalOffersService(professional: ProfessionalRecord, serviceId: string) {
  return professionalOffers(professionalScope(professional), serviceId);
}

export function catalogPending(item: CatalogItem): string[] {
  if (item.vertical === 'quotes') {
    return item.price_type === 'from' && !readCatalogPrice(item) ? ['Preço inicial'] : [];
  }
  if (item.kind && item.kind !== 'service') return catalogProductPending(item);
  const missing: string[] = [];
  if (durationMinutes(item.duration) === null) missing.push('Duração');
  if (item.modality !== 'presencial' && item.modality !== 'online' && item.modality !== 'ambos')
    missing.push('Modalidade');
  if (!item.pricing) missing.push('Condição de pagamento');
  if (item.pricing === 'paid' && !readCatalogPrice(item)) missing.push('Preço');
  return missing;
}

/** Códigos estáveis das pendências de um item do catálogo (sem comparar textos traduzidos). */
export function catalogPendingCodes(item: CatalogItem): string[] {
  const hasText = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
  if (item.vertical === 'quotes') {
    return item.price_type === 'from' && !readCatalogPrice(item) ? ['price'] : [];
  }
  if (item.vertical === 'orders') {
    const codes: string[] = [];
    if (!hasText(item.name)) codes.push('name');
    if (
      item.price_type !== 'by_option' &&
      item.price_type !== 'quote' &&
      item.pricing !== 'free' &&
      !readCatalogPrice(item)
    ) {
      codes.push('price');
    }
    return codes;
  }
  if (item.kind && item.kind !== 'service') {
    const codes: string[] = [];
    if (!hasText(item.name)) codes.push('name');
    if (item.kind !== 'physical' && item.kind !== 'digital') codes.push('kind');
    if (!hasText(item.note)) codes.push('note');
    if (item.pricing !== 'paid' && item.pricing !== 'free') codes.push('pricing');
    if (item.pricing !== 'free' && !readCatalogPrice(item)) codes.push('price');
    if (item.no_checkout_url === true) {
      if (!hasText(item.payment_instructions)) codes.push('payment_instructions');
    } else if (!ruleWebUrl(item.checkout_url)) {
      codes.push('checkout_url');
    }
    if (item.kind === 'digital' && !hasText(item.fulfillment)) codes.push('fulfillment');
    return codes;
  }
  const codes: string[] = [];
  if (!hasText(item.name)) codes.push('name');
  if (durationMinutes(item.duration) === null) codes.push('duration');
  if (item.modality !== 'presencial' && item.modality !== 'online' && item.modality !== 'ambos')
    codes.push('modality');
  if (!item.pricing) codes.push('pricing');
  if (item.pricing === 'paid' && !readCatalogPrice(item)) codes.push('price');
  return codes;
}

/** Valor do sinal do serviço em centavos, só com preço fixo; `null` sem sinal. */
export function serviceDepositCents(item: CatalogItem): number | null {
  if ((item.kind && item.kind !== 'service') || item.pricing !== 'paid') return null;
  if (item.price_type && item.price_type !== 'fixed') return null;
  const percent = Math.min(100, item.deposit_percent ?? 0);
  const price = readCatalogPrice(item)?.cents;
  if (percent <= 0 || typeof price !== 'number' || price <= 0) return null;
  return Math.max(1, Math.round((price * percent) / 100));
}

export function serviceAdvancePayment(item: CatalogItem) {
  if ((item.kind && item.kind !== 'service') || item.pricing !== 'paid' || !item.deposit_percent)
    return;
  if (item.price_type && item.price_type !== 'fixed') return;
  const depositCents = serviceDepositCents(item);
  const formatted =
    depositCents !== null
      ? ` (${formatCatalogPrice({ price_cents: depositCents, currency: item.currency ?? 'BRL' })})`
      : '';
  return [
    item.deposit_percent >= 100
      ? `Pagamento antecipado${formatted}.`
      : `Sinal de ${item.deposit_percent}% do preço para reservar${formatted}.`,
    Array.isArray(item.payment_methods) && item.payment_methods.length
      ? 'Formas de pagamento: ' + item.payment_methods.join(', ') + '.'
      : '',
    typeof item.payment_instructions === 'string'
      ? withoutActionTags(redactSecrets(item.payment_instructions))
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function serviceIds(rule?: AttendanceDefinition | null) {
  const meeting = ruleMeeting(rule);
  if (meeting) return [meeting.service_id];
  return bookingSteps(rule)?.service_ids;
}

export function catalogSelection(rule?: AttendanceDefinition | null) {
  return serviceIds(rule) ?? productSteps(rule)?.products.map((item) => item.id);
}

export function itemBelongsToRule(rule: AttendanceDefinition | null | undefined, id: string) {
  const selection = catalogSelection(rule);
  return Boolean(selection?.includes(id));
}

export function selectedCatalogItems(
  items: readonly CatalogItem[],
  rule?: AttendanceDefinition | null,
): StoredCatalogItem[] | undefined {
  const ids = catalogSelection(rule);
  if (!ids) return;
  const list = catalogItems(items);
  const selected = ids.map((id) => list.find((item): item is StoredCatalogItem => item?.id === id));
  const isProduct = Boolean(productSteps(rule));
  return selected.filter((item): item is StoredCatalogItem =>
    Boolean(
      item &&
        item.checked !== false &&
        !catalogPending(item).length &&
        (isProduct
          ? item.kind === 'physical' || item.kind === 'digital'
          : !item.kind || item.kind === 'service'),
    ),
  );
}

export function allRuleServicesFree(
  items: readonly CatalogItem[],
  rule?: AttendanceDefinition | null,
) {
  if (!bookingSteps(rule)) return false;
  const selected = selectedCatalogItems(items, rule);
  return Boolean(selected?.length && selected.every((item) => item.pricing === 'free'));
}

export function catalogReady(
  items: readonly CatalogItem[],
  rule: AttendanceDefinition,
  professionals?: ProfessionalRecord[],
) {
  const selected = selectedCatalogItems(items, rule);
  if (!selected) return true;
  if (
    !selected.length ||
    selected.length !== catalogSelection(rule)?.length ||
    new Set(selected.map((item) => catalogName(item.name))).size !== selected.length
  )
    return false;
  if (!serviceIds(rule) || !professionals) return true;
  const meeting = ruleMeeting(rule);
  if (meeting) {
    return meeting.professional_ids.every((id) => {
      const professional = professionals.find((pro) => pro.id === id && pro.active === 1);
      return Boolean(
        professional && professionalOffers(professionalScope(professional), meeting.service_id),
      );
    });
  }
  const scopes = professionals
    .filter((professional) => professional.active === 1)
    .map((professional) => professionalScope(professional));
  return selected.every((item) => scopes.some((scope) => professionalOffers(scope, item.id)));
}

export function catalogCheckoutReply(
  text: string,
  items: readonly CatalogItem[],
  rule?: AttendanceDefinition | null,
  options?: {
    allowCatalogActions?: boolean;
    extraAllowedUrls?: Iterable<string>;
  },
) {
  const links = text.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"'`]+/gi) ?? [];
  if (!links.length) return text;
  const sales = productSteps(rule) ? rule : undefined;
  const allowed = new Set<string>();
  if (sales) {
    for (const item of selectedCatalogItems(items, sales) ?? []) {
      const url = item.no_checkout_url !== true ? ruleWebUrl(item.checkout_url) : undefined;
      if (url) allowed.add(url);
    }
  }
  if (options?.allowCatalogActions) {
    for (const item of catalogProducts(items)) {
      if (
        item.checked !== false &&
        item.no_checkout_url !== true &&
        catalogPending(item).length === 0
      ) {
        const url = ruleWebUrl(item.checkout_url);
        if (url) allowed.add(url);
      }
    }
  }
  if (options?.extraAllowedUrls) {
    for (const raw of options.extraAllowedUrls) {
      const url = ruleWebUrl(raw);
      if (url) allowed.add(url);
    }
  }
  const supportPhoneRaw =
    rule?.behavior?.unfilled_fallback === 'contato_suporte'
      ? rule.behavior.handoff_phone?.replace(/\D+/g, '') || ''
      : '';
  const supportWaPrefix = supportPhoneRaw
    ? `https://wa.me/${supportPhoneRaw.startsWith('55') && supportPhoneRaw.length >= 12 ? supportPhoneRaw : '55' + supportPhoneRaw}`
    : '';

  const registered = new Set(
    catalogItems(items)
      .map((item) => ruleWebUrl(item.checkout_url))
      .filter(Boolean),
  );
  const unknown = links.some((url) => {
    const bare = ruleWebUrl(url);
    const trimmed = ruleWebUrl(url.replace(/[.,!?;:)\]}]+$/, ''));
    if (supportWaPrefix && [bare, trimmed].some((value) => value?.startsWith(supportWaPrefix)))
      return false;
    return (
      ![bare, trimmed].some((value) => value && allowed.has(value)) &&
      (Boolean(sales) || registered.has(bare) || registered.has(trimmed))
    );
  });
  if (!unknown) return text;
  return allowed.size
    ? 'Não consegui enviar o link de pagamento. Qual produto você quer comprar?'
    : 'Não consegui confirmar como funciona o pagamento. Qual produto você quer comprar?';
}
