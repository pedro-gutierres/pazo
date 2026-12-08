import type { OfferForm, OfferPageVocabulary } from '../../shared/business-presets';

export type { OfferForm, OfferPageVocabulary };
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
  title: string;
  /** Página onde a venda fecha pelo link: o produto não pode ficar sem link. */
  requiresCheckoutLink?: boolean;
  /** Item de pedido: preço fixo ou pelo que o cliente escolher nas opções. */
  priceType?: 'fixed' | 'by_option';
  /** Valores iniciais dos campos, por `name`. */
  values: Record<string, string>;
  paymentMethods: string[];
  productType: 'physical' | 'digital';
  /** Produto físico com entrega diferente da que está em Configurações. */
  customDelivery: boolean;
  noCheckout: boolean;
  pricing: string;
  advance: boolean;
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
  returnVisible: boolean;
  removing?: string;
  editor?: CatalogEditorState;
  photoImport?: CatalogPhotoImportState;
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
  onAdvance: (advance: boolean) => void;
  onPriceType: (priceType: 'fixed' | 'by_option') => void;
  onCreateProfessional: (opener: HTMLButtonElement) => void;
  onImportPhoto?: (file: File) => void;
  onTogglePhotoDraft?: (index: number, selected: boolean) => void;
  onConfirmPhotoImport?: () => void;
  onCancelPhotoImport?: () => void;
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

export const orderItemHelp = {
  name: 'Use o nome que o cliente vê no seu cardápio ou na sua vitrine.',
  description:
    'Conte o que vem no item: ingredientes, tamanho ou os detalhes que ajudam o cliente a escolher.',
  priceType:
    'Quando o preço muda com o tamanho ou o sabor, escolha "Pelas opções" e cadastre as opções logo depois de salvar.',
};
