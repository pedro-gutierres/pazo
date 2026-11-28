import { redactSecrets, withoutActionTags } from '../attendance/text';
import { durationMinutes } from '../shared/dates';
import { formatCatalogPrice, readCatalogPrice } from './price';
import { ruleMeeting, meetingAllowsProfessional, type RuleDefinition } from '../rules/contract';
import { ruleWebUrl } from '../rules/validation';
import type {
  BotConfig,
  BusinessServiceMode,
  BusinessTeamStructure,
  ProcedureItem,
  ProfessionalRecord,
} from '../shared/types';

export type ProfessionalScope = { mode: 'all' | 'only'; ids: string[] };
export type CatalogItem = ProcedureItem & { id: string };
export type CatalogEntry = CatalogItem & {
  eligible: boolean;
  pending: string[];
  professional_ids: number[];
};
export type CatalogDirectory = {
  items: CatalogEntry[];
  professionals: { id: number; name: string; all_services: boolean }[];
  agenda: boolean;
  team_structure?: BusinessTeamStructure;
  service_mode?: BusinessServiceMode;
};

export const catalogMigrationMessage =
  'O cadastro está temporariamente indisponível enquanto o banco do catálogo é atualizado.';

export function catalogMigrationPending(error: unknown) {
  return [error, error instanceof Error ? error.cause : undefined].some((cause) =>
    /(?:no such column:|no column named)\s+(?:\w+\.)?catalog_scope_json\b/i.test(String(cause)),
  );
}

export const catalogName = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

export function normalizeCatalogText(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function catalogItems(config: BotConfig): ProcedureItem[] {
  return Array.isArray(config.procedure_items) ? config.procedure_items : [];
}

export function catalogServices(config: BotConfig): CatalogItem[] {
  return catalogItems(config).filter((item): item is CatalogItem =>
    Boolean(item?.id && (!item.kind || item.kind === 'service')),
  );
}

export function catalogProducts(config: BotConfig): CatalogItem[] {
  return catalogItems(config).filter((item): item is CatalogItem =>
    Boolean(item?.id && (item.kind === 'physical' || item.kind === 'digital')),
  );
}

export function bookableCatalogServices(config?: BotConfig | null) {
  return config
    ? catalogServices(config).filter(
        (item) =>
          item.checked !== false && item.name?.trim() && durationMinutes(item.duration) !== null,
      )
    : [];
}

export function catalogBookingService(config: BotConfig, id: string) {
  return bookableCatalogServices(config).find(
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
  const [date, time] = at.split(' ');
  return date.split('-').reverse().join('/') + ' às ' + time;
}

export function professionalOffersService(
  professional: ProfessionalRecord,
  config: BotConfig | null | undefined,
  serviceId: string,
) {
  return Boolean(
    config &&
      professionalOffers(professionalScope(professional, catalogServices(config)), serviceId),
  );
}

export function professionalScope(
  professional: ProfessionalRecord,
  services: CatalogItem[],
): ProfessionalScope {
  if (professional.catalog_scope_json) {
    return JSON.parse(professional.catalog_scope_json) as ProfessionalScope;
  }
  let names: string[] = [];
  try {
    const raw: unknown = JSON.parse(professional.procedures_json || '[]');
    if (Array.isArray(raw))
      names = raw.filter(
        (name): name is string => typeof name === 'string' && Boolean(name.trim()),
      );
  } catch {}
  return names.length
    ? {
        mode: 'only',
        ids: services
          .filter((service) =>
            names.some((name) => catalogName(name) === catalogName(service.name)),
          )
          .map((service) => service.id),
      }
    : { mode: 'all', ids: [] };
}

export function professionalOffers(scope: ProfessionalScope, serviceId: string) {
  return scope.mode === 'all' ? !scope.ids.includes(serviceId) : scope.ids.includes(serviceId);
}

export function catalogPending(item: ProcedureItem): string[] {
  if (item.kind && item.kind !== 'service') return catalogProductPending(item);
  const missing: string[] = [];
  if (durationMinutes(item.duration) === null) missing.push('Duração');
  if (item.modality !== 'presencial' && item.modality !== 'online' && item.modality !== 'ambos')
    missing.push('Modalidade');
  if (!item.pricing) missing.push('Condição de pagamento');
  if (item.pricing === 'paid' && (typeof item.price !== 'string' || !item.price.trim()))
    missing.push('Preço');
  return missing;
}

export function productFulfillmentLabel(kind: ProcedureItem['kind']) {
  return kind === 'digital' ? 'Como o cliente recebe o acesso' : 'Entrega ou retirada';
}

export const productPaymentInstructionsLabel = 'Como funciona o pagamento desse produto';
export const productPaymentInstructionsLimit = 1000;
export const servicePaymentMethods = [
  'Pix',
  'Boleto',
  'Transferência bancária',
  'Dinheiro',
  'Cartão de débito',
  'Cartão de crédito à vista',
  'Cartão de crédito parcelado',
  'Outro',
] as const;
export const servicePaymentInstructionsLimit = 1000;

export function serviceAdvancePayment(item: ProcedureItem) {
  if (
    (item.kind && item.kind !== 'service') ||
    item.pricing !== 'paid' ||
    item.advance_payment !== true
  )
    return;
  return [
    'Pagamento antecipado.',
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

export function catalogProductPending(item: Partial<ProcedureItem>): string[] {
  const missing: string[] = [];
  const hasText = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
  if (!hasText(item.name)) missing.push('Nome');
  if (item.kind !== 'physical' && item.kind !== 'digital') missing.push('Tipo');
  if (!hasText(item.note)) missing.push('Descrição');
  if (!readCatalogPrice(item)) missing.push('Preço');
  if (item.no_checkout_url === true) {
    if (!hasText(item.payment_instructions)) missing.push(productPaymentInstructionsLabel);
  } else if (!ruleWebUrl(item.checkout_url)) missing.push('Link de pagamento');
  if (!hasText(item.fulfillment)) missing.push(productFulfillmentLabel(item.kind));
  return missing;
}

export function serviceIds(rule?: RuleDefinition | null) {
  const meeting = ruleMeeting(rule);
  if (meeting) return [meeting.service_id];
  return rule?.objective_type === 'schedule_service' ? rule.steps.service_ids : undefined;
}

export function catalogSelection(rule?: RuleDefinition | null) {
  return (
    serviceIds(rule) ??
    (rule?.objective_type === 'sell_link' ? rule.steps.products.map((item) => item.id) : undefined)
  );
}

export function itemBelongsToRule(rule: RuleDefinition | null | undefined, id: string) {
  const selection = catalogSelection(rule);
  return Boolean(selection?.includes(id));
}

export function selectedCatalogItems(
  config: BotConfig,
  rule?: RuleDefinition | null,
): CatalogItem[] | undefined {
  const ids = catalogSelection(rule);
  if (!ids) return;
  const items = catalogItems(config);
  const selected = ids.map((id) => items.find((item): item is CatalogItem => item?.id === id));
  const isProduct = rule?.objective_type === 'sell_link';
  return selected.filter((item): item is CatalogItem =>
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

export function allRuleServicesFree(config: BotConfig, rule?: RuleDefinition | null) {
  if (rule?.objective_type !== 'schedule_service') return false;
  const selected = selectedCatalogItems(config, rule);
  return Boolean(selected?.length && selected.every((item) => item.pricing === 'free'));
}

export function catalogReady(
  config: BotConfig,
  rule: RuleDefinition,
  professionals?: ProfessionalRecord[],
) {
  const selected = selectedCatalogItems(config, rule);
  if (!selected) return true;
  if (
    !selected.length ||
    selected.length !== catalogSelection(rule)?.length ||
    new Set(selected.map((item) => catalogName(item.name))).size !== selected.length
  )
    return false;
  if (!serviceIds(rule) || !professionals) return true;
  const services = catalogServices(config);
  const meeting = ruleMeeting(rule);
  if (meeting) {
    return meeting.professional_ids.every((id) => {
      const professional = professionals.find((pro) => pro.id === id && pro.active === 1);
      return Boolean(
        professional &&
          professionalOffers(professionalScope(professional, services), meeting.service_id),
      );
    });
  }
  const scopes = professionals
    .filter((professional) => professional.active === 1)
    .map((professional) => professionalScope(professional, services));
  return selected.every((item) => scopes.some((scope) => professionalOffers(scope, item.id)));
}

export function catalogCheckoutReply(
  text: string,
  config: BotConfig,
  rule?: RuleDefinition | null,
  options?: { allowCatalogActions?: boolean; extraAllowedUrls?: Iterable<string> },
) {
  const links = text.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"'`]+/gi) ?? [];
  if (!links.length) return text;
  const sales = rule?.objective_type === 'sell_link' ? rule : undefined;
  const allowed = new Set<string>();
  if (sales) {
    for (const item of selectedCatalogItems(config, sales) ?? []) {
      const url = item.no_checkout_url !== true ? ruleWebUrl(item.checkout_url) : undefined;
      if (url) allowed.add(url);
    }
  }
  if (options?.allowCatalogActions) {
    for (const item of catalogProducts(config)) {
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
      ? rule.behavior.handoff_phone?.replace(/\D+/g, '') ||
        config.emergency_contact?.replace(/\D+/g, '') ||
        ''
      : '';
  const supportWaPrefix = supportPhoneRaw
    ? `https://wa.me/${supportPhoneRaw.startsWith('55') && supportPhoneRaw.length >= 12 ? supportPhoneRaw : '55' + supportPhoneRaw}`
    : '';

  const registered = new Set(
    catalogItems(config)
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
