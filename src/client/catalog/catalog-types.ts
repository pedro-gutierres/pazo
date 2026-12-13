import {
  catalogItemPage,
  type OfferForm,
  type OfferPage,
  type OfferPageVocabulary,
  type PresetId,
} from '../../shared/business-presets';
import { durationMinutes } from '../../shared/dates';
import {
  resolveNichePack,
  unadoptedSuggestedOffers,
  type SuggestedOffer,
} from '../../shared/niche-packs';
import { defaultServiceModality } from '../../account/business-profile-contract';
import {
  formatOfferPrice,
  readCatalogPrice,
  type CatalogEntry,
} from '../../catalog/catalog-contract';

export type { OfferForm, OfferPage, OfferPageVocabulary };

export type CatalogPrefillOffer = {
  suggestionKey: string;
  name: string;
  category?: string;
  duration?: string;
  returnAfterDays?: number;
};

export type CatalogSuggestion = SuggestedOffer & { key: string };

export type CatalogLoadOptions = {
  createCatalogItem?: boolean;
  prefillOffer?: CatalogPrefillOffer;
  returnToRule?: boolean;
  servicePricing?: 'paid' | 'free';
  itemId?: string;
  returnTo?: string;
};

export function buildCatalogEditorValues(
  item: CatalogEntry | undefined,
  form: OfferForm,
  offeringsData: Parameters<typeof defaultServiceModality>[0],
  servicePricing?: 'paid' | 'free',
  prefill?: CatalogPrefillOffer,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [field, value] of Object.entries(item ?? {}))
    if (typeof value === 'string' || field === 'return_after_days')
      values[field] = field === 'duration' ? String(durationMinutes(value) ?? '') : String(value);
  const savedPrice = item && readCatalogPrice(item);
  values.price = savedPrice?.amount.replace('.', ',') ?? '';
  values.currency = savedPrice?.currency ?? item?.currency ?? 'BRL';
  if (form === 'product' && item && !item.pricing && savedPrice) values.pricing = 'paid';
  if (form === 'service' && !item) {
    if (servicePricing) values.pricing = servicePricing;
    const modality = defaultServiceModality(offeringsData);
    if (modality) values.modality = modality;
  }
  if (!item && prefill) {
    values.name = prefill.name;
    if (prefill.category) values.category = prefill.category;
    if (prefill.duration) values.duration = String(durationMinutes(prefill.duration) ?? '');
    if (prefill.returnAfterDays) values.return_after_days = String(prefill.returnAfterDays);
    // Preço nunca inventado automaticamente.
    values.price = '';
    if (form === 'service' && !values.pricing) values.pricing = 'paid';
  }
  return values;
}

export function buildCatalogSuggestions(
  preset: PresetId | null | undefined,
  nicheTemplate: string | null | undefined,
  items: readonly CatalogEntry[],
): CatalogSuggestion[] {
  if (!preset) return [];
  const pack = resolveNichePack(preset, nicheTemplate ?? null);
  return unadoptedSuggestedOffers(pack, items);
}

export const FALLBACK_VOCABULARY: Record<OfferPage, OfferPageVocabulary> = {
  services: { label: 'Serviços', singular: 'serviço', plural: 'serviços' },
  products: { label: 'Produtos', singular: 'produto', plural: 'produtos' },
  menu: { label: 'Cardápio', singular: 'item', plural: 'itens' },
};

export const FALLBACK_FORMS: Record<OfferPage, OfferForm> = {
  services: 'service',
  products: 'product',
  menu: 'order_item',
};

export function buildCatalogRows(
  items: readonly CatalogEntry[],
  preset: PresetId | null | undefined,
  page: OfferPage,
  form: OfferForm,
): CatalogRow[] {
  return items
    .filter((item) => catalogItemPage(preset, item) === page)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((item) => {
      const price = formatOfferPrice(item) ?? '—';
      const details: [string, string] =
        form === 'service'
          ? [item.duration ?? '—', price]
          : form === 'order_item'
            ? [item.price_type === 'by_option' ? 'Pelas opções' : price, item.category ?? '—']
            : form === 'quote_service'
              ? [price, String(item.questions?.length ?? 0)]
              : [price, item.kind === 'digital' ? 'Digital' : 'Físico'];
      return {
        id: item.id,
        name: item.name,
        category: form === 'order_item' ? undefined : (item.category ?? undefined),
        details,
        usage: item.pending.length ? 'pending' : item.eligible ? 'ready' : 'out',
      };
    });
}
export type CatalogUsage = 'ready' | 'pending' | 'out';
export type CatalogRow = {
  id: string;
  name: string;
  category?: string;
  details: [string, string];
  usage: CatalogUsage;
};

export type ImportedOptionGroup = {
  name: string;
  min_select: number;
  max_select: number;
  allow_half_and_half: boolean;
  pricing_rule: 'sum' | 'max' | 'average';
  options: Array<{ name: string; price_cents: number }>;
};

export type CatalogPhotoDraft = {
  name: string;
  description: string;
  category: string;
  price_cents: number | null;
  duration_minutes: number | null;
  option_groups?: ImportedOptionGroup[];
  selected: boolean;
};

export type CatalogPhotoImportState = {
  loading: boolean;
  saving: boolean;
  error: string;
  drafts: CatalogPhotoDraft[];
};

export type CatalogEditorState = {
  /** Muda a cada abertura: o formulário recomeça com os valores do item. */
  session: number;
  /** Formulário da página: cada página de oferta tem os campos dela. */
  kind: OfferForm;
  itemId?: string;
  suggestionKey?: string;
  title: string;
  /** Página onde a venda fecha pelo link: o produto não pode ficar sem link. */
  requiresCheckoutLink?: boolean;
  /** Item de pedido: preço fixo ou pelo que o cliente escolher nas opções. */
  priceType?: 'fixed' | 'by_option';
  /** Serviço sob orçamento: perguntas que a IA faz antes de passar o caso ao dono. */
  questions?: string[];
  /** Valores iniciais dos campos, por `name`. */
  values: Record<string, string>;
  paymentMethods: string[];
  productType: 'physical' | 'digital';
  /** Produto físico com entrega diferente da que está em Configurações. */
  customDelivery: boolean;
  noCheckout: boolean;
  pricing: string;
  /** Sinal cobrado antes, em % do preço (0 = sem sinal). */
  deposit: number;
  /** `null` quando o negócio atende sozinho e não escolhe profissionais. */
  professionals: { id: number; name: string; checked: boolean }[] | null;
  agenda: boolean;
  pricingHelp: string;
  error: string;
  writing: boolean;
};

export type CatalogScreenState = {
  form: OfferForm;
  /** Palavras da página (Serviços, Produtos, Cardápio, Imóveis…). */
  vocabulary: OfferPageVocabulary;
  /** Página onde a venda fecha pelo link. */
  requiresCheckoutLink?: boolean;
  status: string;
  rows: CatalogRow[];
  suggestions?: CatalogSuggestion[];
  returnVisible: boolean;
  removing?: string;
  editor?: CatalogEditorState;
  photoImport?: CatalogPhotoImportState;
  /** Só Agenda: convite discreto para passar a vender produtos. */
  growProducts?: boolean;
};

export type CatalogScreenRefs = {
  form: HTMLFormElement | null;
  editorHeading: HTMLHeadingElement | null;
  error: HTMLParagraphElement | null;
  saveButton: HTMLButtonElement | null;
  create: HTMLButtonElement | null;
  rowButtons: Map<string, HTMLButtonElement>;
  professionalInputs: Map<number, HTMLInputElement>;
};

export type CatalogScreenActions = {
  onCreate: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string, button: HTMLButtonElement) => void;
  onReturn: () => void;
  onCancel: () => void;
  onSubmit: () => void;
  onDirty: () => void;
  onProductType: (type: 'physical' | 'digital') => void;
  onCustomDelivery: (checked: boolean) => void;
  onNoCheckout: (checked: boolean) => void;
  onPricing: (pricing: string) => void;
  onDeposit: (percent: number) => void;
  onPriceType: (priceType: 'fixed' | 'by_option') => void;
  onCreateProfessional: (opener: HTMLButtonElement) => void;
  onImportPhoto?: (file: File) => void;
  onTogglePhotoDraft?: (index: number, selected: boolean) => void;
  onConfirmPhotoImport?: () => void;
  onCancelPhotoImport?: () => void;
  onGrowProducts?: () => void;
  onAdoptSuggestion?: (offer: CatalogSuggestion) => void;
};

export const productHelp = {
  name: 'Use o nome pelo qual os clientes reconhecem o produto, de forma curta e clara.',
  description:
    'Descreva o que está incluído e os detalhes que ajudam o cliente a decidir. Prefira frases curtas e diretas.',
  physical:
    'A forma de entrega, a área, o prazo e o frete definidos em Configurações valem para todos os produtos físicos. Marque esta opção só se este produto for diferente: por exemplo, só retirada, prazo maior ou frete próprio.',
  digital:
    'Informe por onde e em quanto tempo o cliente recebe o acesso após a compra. Por exemplo, por e-mail após a confirmação do pagamento ou em uma plataforma. Inclua os passos que o cliente precisa seguir para acessar o produto.',
};

export const serviceHelp = {
  name: 'Use o nome pelo qual os clientes procuram o serviço, de forma curta e clara.',
  description:
    'Explique o que acontece no atendimento, para quem é indicado e o que está incluído. Prefira frases curtas e diretas.',
  pricing(teamStructure?: string | null) {
    if (teamStructure === 'solo') {
      return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu trabalho, em um atendimento presencial ou online. Durante esse atendimento, você pode apresentar um serviço pago adequado às necessidades do cliente.';
    }
    if (teamStructure === 'team') {
      return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu negócio, em um atendimento presencial ou online. Durante esse atendimento, sua equipe pode apresentar um serviço pago adequado às necessidades do cliente.';
    }
    return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu negócio, em um atendimento presencial ou online. Durante esse atendimento, você ou sua equipe podem apresentar um serviço pago adequado às necessidades do cliente.';
  },
};

export const quoteServiceHelp = {
  name: 'Use o nome pelo qual os clientes pedem esse serviço, de forma curta e clara.',
  description:
    'Conte o que entra no serviço e como você costuma trabalhar. A IA usa isso para tirar dúvidas, sem falar de preço.',
  priceType:
    'Sob orçamento: a IA nunca fala de valor e espera você responder. A partir de: a IA pode dizer o valor inicial, deixando claro que o final vem no orçamento.',
  questions:
    'A IA faz essas perguntas na conversa, uma ou duas por vez, e junta as respostas e as fotos no orçamento.',
};

export const orderItemHelp = {
  name: 'Use o nome que o cliente vê no seu cardápio ou na sua vitrine.',
  description:
    'Conte o que vem no item: ingredientes, tamanho ou os detalhes que ajudam o cliente a escolher.',
  priceType:
    'Quando o preço muda com o tamanho ou o sabor, escolha "Pelas opções" e cadastre as opções logo depois de salvar.',
};

export function serviceTerms(values: FormData, selectedProfessionals: number[]) {
  const depositPercent = Number(values.get('deposit_percent') ?? 0) || 0;
  return {
    kind: 'service',
    professional_ids: selectedProfessionals,
    deposit_percent: depositPercent,
    return_after_days: Number(values.get('return_after_days')) || null,
    ...(depositPercent > 0
      ? {
          payment_methods: values
            .getAll('payment_methods')
            .filter((entry): entry is string => typeof entry === 'string'),
        }
      : {}),
  };
}
