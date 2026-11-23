import { durationMinutes } from './dates';
import { readProductPrice } from './catalog-price';
import type { FunnelDefinition } from './funnel-contract';
import { funnelWebUrl } from './funnel-validation';
import type { BotConfig, ProcedureItem, ProfessionalRecord } from './types';

export type ProfessionalScope = { mode: 'all' | 'only'; ids: string[] };
export type CatalogItem = ProcedureItem & { id: string };
export type CatalogEntry = CatalogItem & { eligible: boolean; pending: string[]; professional_ids: number[] };
export type CatalogDirectory = { items: CatalogEntry[]; professionals: { id: number; name: string; all_services: boolean }[]; agenda: boolean };

export const catalogMigrationMessage = 'O cadastro está temporariamente indisponível enquanto o banco do catálogo é atualizado.';

export function catalogMigrationPending(error: unknown) {
  return [error, error instanceof Error ? error.cause : undefined]
    .some(cause => /(?:no such column:|no column named)\s+(?:\w+\.)?catalog_scope_json\b/i.test(String(cause)));
}

export const catalogName = (name: string) => name.trim().toLocaleLowerCase('pt-BR');

export function catalogItems(config: BotConfig): ProcedureItem[] {
  return Array.isArray(config.procedure_items) ? config.procedure_items : [];
}

export function catalogServices(config: BotConfig): CatalogItem[] {
  return catalogItems(config).filter((item): item is CatalogItem => Boolean(item?.id && (!item.kind || item.kind === 'service')));
}

export function professionalScope(professional: ProfessionalRecord, services: CatalogItem[]): ProfessionalScope {
  if (professional.catalog_scope_json) {
    return JSON.parse(professional.catalog_scope_json) as ProfessionalScope;
  }
  let names: string[] = [];
  try {
    const raw: unknown = JSON.parse(professional.procedures_json || '[]');
    if (Array.isArray(raw)) names = raw.filter((name): name is string => typeof name === 'string' && Boolean(name.trim()));
  } catch {}
  return names.length
    ? { mode: 'only', ids: services.filter(service => names.some(name => catalogName(name) === catalogName(service.name))).map(service => service.id) }
    : { mode: 'all', ids: [] };
}

export function professionalOffers(scope: ProfessionalScope, serviceId: string) {
  return scope.mode === 'all' ? !scope.ids.includes(serviceId) : scope.ids.includes(serviceId);
}

export function catalogPending(item: ProcedureItem): string[] {
  if (item.kind && item.kind !== 'service') return catalogProductPending(item);
  const missing: string[] = [];
  if (durationMinutes(item.duration) === null) missing.push('Duração');
  if (!item.pricing) missing.push('Condição de pagamento');
  if (item.pricing === 'paid' && (typeof item.price !== 'string' || !item.price.trim())) missing.push('Preço');
  return missing;
}

export function productFulfillmentLabel(kind: ProcedureItem['kind']) {
  return kind === 'digital' ? 'Como o cliente recebe o acesso' : 'Entrega ou retirada';
}

export function catalogProductPending(item: Partial<ProcedureItem>): string[] {
  const missing: string[] = [];
  const hasText = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
  if (!hasText(item.name)) missing.push('Nome');
  if (item.kind !== 'physical' && item.kind !== 'digital') missing.push('Tipo');
  if (!hasText(item.note)) missing.push('Descrição');
  if (!readProductPrice(item)) missing.push('Preço');
  if (!funnelWebUrl(item.checkout_url)) missing.push('Link de pagamento');
  if (!hasText(item.fulfillment)) missing.push(productFulfillmentLabel(item.kind));
  return missing;
}

export function serviceIds(funnel?: FunnelDefinition | null) {
  return funnel?.objective_type === 'schedule_paid' || funnel?.objective_type === 'schedule_free'
    ? funnel.steps.service_ids : undefined;
}

export function catalogSelection(funnel?: FunnelDefinition | null) {
  return serviceIds(funnel) ?? (funnel?.objective_type === 'sell_link' ? funnel.steps.products?.map(item => item.id) : undefined);
}

export function selectedCatalogItems(config: BotConfig, funnel?: FunnelDefinition | null): CatalogItem[] | undefined {
  const ids = catalogSelection(funnel);
  if (!ids) return;
  const items = catalogItems(config);
  const selected = ids.map(id => items.find((item): item is CatalogItem => item?.id === id));
  const expectedPrice = funnel?.objective_type === 'schedule_paid' ? 'paid' : 'free';
  const isProduct = funnel?.objective_type === 'sell_link';
  return selected.filter((item): item is CatalogItem => Boolean(item && item.checked !== false && !catalogPending(item).length
    && (isProduct ? item.kind === 'physical' || item.kind === 'digital'
      : (!item.kind || item.kind === 'service') && item.pricing === expectedPrice)));
}

export function catalogReady(config: BotConfig, funnel: FunnelDefinition, professionals?: ProfessionalRecord[]) {
  const selected = selectedCatalogItems(config, funnel);
  if (!selected) return true;
  if (selected.length !== catalogSelection(funnel)?.length || new Set(selected.map(item => catalogName(item.name))).size !== selected.length) return false;
  if (!serviceIds(funnel) || !professionals) return true;
  const services = catalogServices(config);
  const scopes = professionals.filter(professional => professional.active === 1).map(professional => professionalScope(professional, services));
  return selected.every(item => scopes.some(scope => professionalOffers(scope, item.id)));
}

// Adapt catalog selections to the inputs already used by the attendance prompt.
export function attendanceCatalog(config: BotConfig, funnel: FunnelDefinition | null, professionals: ProfessionalRecord[] = []) {
  const selected = selectedCatalogItems(config, funnel);
  if (!selected || !funnel) return { config, funnel, professionals };
  const scopedConfig = { ...config, procedure_items: selected.map(item => ({
    ...item,
    note: [item.note, item.modality === 'presencial' ? 'Atendimento presencial.' : item.modality === 'online' ? 'Atendimento online.' : undefined,
      item.fulfillment].filter(Boolean).join(' '),
  })) };
  if (funnel.objective_type === 'sell_link') {
    const conversion_offers = selected.map(item => ({
      name: item.name, url: item.checkout_url!, guidance: funnel.steps.products?.find(product => product.id === item.id)?.guidance,
    }));
    return { config: scopedConfig, funnel: { ...funnel, steps: { ...funnel.steps, conversion_offers } }, professionals };
  }
  const services = catalogServices(config);
  const scopedProfessionals = professionals.flatMap(professional => {
    const scope = professionalScope(professional, services);
    const names = selected.filter(item => professionalOffers(scope, item.id)).map(item => item.name);
    return names.length ? [{ ...professional, procedures_json: JSON.stringify(names) }] : [];
  });
  if (funnel.objective_type === 'schedule_paid') {
    return { config: scopedConfig, funnel: { ...funnel, steps: { ...funnel.steps,
      price: selected.map(item => item.name + ' — ' + item.price).join(', '),
    } }, professionals: scopedProfessionals };
  }
  return { config: scopedConfig, funnel, professionals: scopedProfessionals };
}

export function catalogCheckoutReply(text: string, config: BotConfig, funnel?: FunnelDefinition | null) {
  if (funnel?.objective_type !== 'sell_link' || !funnel.steps.products) return text;
  const allowed = new Set(selectedCatalogItems(config, funnel)?.map(item => funnelWebUrl(item.checkout_url)).filter(Boolean));
  const links = text.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"'`]+/gi) ?? [];
  const unknown = links.some(url => !allowed.has(funnelWebUrl(url)) && !allowed.has(funnelWebUrl(url.replace(/[.,!?;:)\]}]+$/, ''))));
  return unknown ? 'Não consegui enviar o link de pagamento. Qual produto você quer comprar?' : text;
}
