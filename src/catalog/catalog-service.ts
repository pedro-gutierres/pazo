import { parseWorkspaceModules, tenantConfig } from '../account';
import { listProfessionals } from '../agenda';
import {
  catalogId,
  expectFields,
  RuleInputError,
  ruleConfirmation,
  ruleWebUrl,
  text,
} from '../rules';
import {
  catalogItemPage,
  OFFER_FORM_KINDS,
  offerPageForm,
  presetOfferPage,
  type PresetOfferPage,
} from '../shared/business-presets';
import { durationMinutes } from '../shared/dates';
import { QUOTE_MAX_QUESTIONS, QUOTE_QUESTION_LIMIT } from '../shared/quotes-contract';
import type { BotConfig, CatalogItem, ProfessionalRecord, Tenant } from '../shared/types';
import { catalogName, catalogPending } from './catalog';
import {
  type CatalogDirectory,
  type CatalogEntry,
  type CatalogItemInput,
  catalogPriceAmount,
  isAgendaService,
  formatCentsAsDecimal,
  isCatalogCurrency,
  parseCatalogPriceToCents,
  productPaymentInstructionsLimit,
  professionalOffers,
  professionalScope,
  type StoredCatalogItem,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
} from './catalog-contract';
import {
  type CatalogDetailStatementsBuilder,
  rulesUsingCatalogItem,
  writeCatalog,
} from './catalog-repo';

export interface CatalogListResult extends CatalogDirectory {
  revision: string;
}

export interface SaveCatalogItemParams {
  db: D1Database;
  tenant: Tenant;
  itemId?: string;
  input: CatalogItemInput;
  isUpdate?: boolean;
  buildDetailStatements?: CatalogDetailStatementsBuilder;
  reviewChange?: (
    before: CatalogEntry,
    after: CatalogEntry,
  ) => Promise<{ guard: D1PreparedStatement; pause?: D1PreparedStatement } | undefined>;
  referencingSql?: string;
}

export interface SaveCatalogItemResult {
  directory: CatalogDirectory;
  item: CatalogEntry;
  revision: string;
  created: boolean;
}

export interface DeleteCatalogItemParams {
  db: D1Database;
  tenant: Tenant;
  itemId: string;
  revision?: string;
  referencingSql?: string;
}

export function validatedPrice(
  value: string | undefined,
  selectedCurrency: string | null | undefined,
  before?: CatalogItem,
  required = false,
  centsInput?: number | null,
) {
  const currency = selectedCurrency === undefined ? (before?.currency ?? 'BRL') : selectedCurrency;
  if (!isCatalogCurrency(currency))
    throw new RuleInputError('Selecione BRL, USD ou EUR para a moeda.');
  if (typeof centsInput === 'number' && Number.isSafeInteger(centsInput) && centsInput > 0) {
    return {
      price: formatCentsAsDecimal(centsInput),
      price_cents: centsInput,
      currency,
    };
  }
  const price = catalogPriceAmount(value);
  if ((required || value) && !price)
    throw new RuleInputError('Informe o preço com números e até duas casas decimais.');
  const priceCents = price !== undefined ? parseCatalogPriceToCents(price) : null;
  return {
    ...(priceCents !== null && priceCents > 0
      ? { price: formatCentsAsDecimal(priceCents), price_cents: priceCents }
      : { price: undefined }),
    currency,
  };
}

export function parseItem(
  body: CatalogItemInput,
  id: string,
  before: CatalogItem | undefined,
  page: PresetOfferPage,
): StoredCatalogItem {
  const form = offerPageForm(page);
  // Serviço e item de pedido têm um tipo só; o produto escolhe entre físico e digital.
  const requestedKind = body.kind ?? (form === 'product' ? undefined : OFFER_FORM_KINDS[form][0]);
  const kind = OFFER_FORM_KINDS[form].find((entry) => entry === requestedKind);
  const { pricing, modality } = body;
  if (!kind) throw new RuleInputError('Escolha o tipo do item.');
  expectFields(body, [
    'page',
    'kind',
    'name',
    'note',
    'price',
    'price_cents',
    'price_type',
    'currency',
    'category',
    'checked',
    'revision',
    'impactId',
    'suggestion_key',
    ...(form === 'service'
      ? [
          'duration',
          'pricing',
          'modality',
          'professional_ids',
          'deposit_percent',
          'payment_methods',
          'payment_instructions',
          'return_after_days',
        ]
      : form === 'quote_service'
        ? ['questions']
        : form === 'product'
          ? [
              'pricing',
              'checkout_url',
              'no_checkout_url',
              'payment_instructions',
              'fulfillment',
              'confirm_incomplete',
            ]
          : ['confirm_incomplete']),
  ]);
  const item: StoredCatalogItem = {
    id,
    vertical: page.vertical,
    kind,
    checked: (body.checked ?? before?.checked) !== false,
    name: text(body.name, 120, 'o nome'),
    note: text(body.note, 1000, 'a descrição', true),
    category:
      body.category === undefined
        ? before?.category
        : text(body.category, 120, 'a categoria', true),
    price: text(body.price, 300, 'o preço', true),
    suggestion_key:
      body.suggestion_key === undefined
        ? before?.suggestion_key
        : text(body.suggestion_key, 120, 'a sugestão', true),
  };
  if (form === 'quote_service') {
    // Serviço sob orçamento: o dono dá o preço caso a caso, ou diz um valor inicial.
    const priceType = body.price_type ?? before?.price_type ?? 'quote';
    if (priceType !== 'quote' && priceType !== 'from')
      throw new RuleInputError('Escolha se o preço é sob orçamento ou a partir de um valor.');
    const questions = (body.questions ?? before?.questions ?? [])
      .map((question) => text(question, QUOTE_QUESTION_LIMIT, 'a pergunta', true) ?? '')
      .filter(Boolean);
    if (questions.length > QUOTE_MAX_QUESTIONS)
      throw new RuleInputError(`Use até ${QUOTE_MAX_QUESTIONS} perguntas.`);
    return {
      ...item,
      price_type: priceType,
      questions,
      ...(priceType === 'from'
        ? validatedPrice(item.price, 'BRL', before, true, body.price_cents)
        : { price: undefined, currency: 'BRL' as const }),
    };
  }
  if (form === 'order_item') {
    // Item de pedido: preço fixo ou pelo que o cliente escolher nas opções (tamanho, sabor).
    const priceType = body.price_type ?? before?.price_type ?? 'fixed';
    if (priceType !== 'fixed' && priceType !== 'by_option')
      throw new RuleInputError('Escolha se o preço é fixo ou sai das opções.');
    return {
      ...item,
      pricing: 'paid',
      price_type: priceType,
      ...(priceType === 'by_option'
        ? { price: undefined, currency: 'BRL' as const }
        : validatedPrice(item.price, body.currency, before, false, body.price_cents)),
    };
  }
  if (kind === 'service') {
    const raw = text(body.duration, 40, 'a duração', true);
    const minutes = durationMinutes(raw);
    if (!raw || !/^[0-9]+$/.test(raw) || minutes === null)
      throw new RuleInputError('Informe uma duração de 1 a 720 minutos.');
    if (pricing && pricing !== 'paid' && pricing !== 'free')
      throw new RuleInputError('Escolha uma condição de pagamento válida.');
    if (modality !== 'presencial' && modality !== 'online' && modality !== 'ambos') {
      throw new RuleInputError(
        'Escolha a modalidade do serviço (Presencial, Online ou Presencial e Online).',
      );
    }
    // Sinal: percentual do preço cobrado antes (1–100), só em serviço pago com preço fixo.
    const resolvedPriceType = body.price_type ?? (pricing === 'paid' ? 'fixed' : 'quote');
    const depositPercent =
      pricing === 'paid' && resolvedPriceType === 'fixed'
        ? ((body.deposit_percent === undefined ? before?.deposit_percent : body.deposit_percent) ??
          0)
        : 0;
    if (!Number.isInteger(depositPercent) || depositPercent < 0 || depositPercent > 100)
      throw new RuleInputError('Informe o sinal de 0 a 100% do preço.');
    const advancePayment = depositPercent > 0;
    // Retorno: depois de quantos dias chamar o cliente de novo; vazio = sem retorno.
    const returnAfterDays =
      body.return_after_days === undefined ? before?.return_after_days : body.return_after_days;
    if (returnAfterDays != null && (returnAfterDays < 1 || returnAfterDays > 730))
      throw new RuleInputError('Informe o retorno entre 1 e 730 dias.');
    const methods =
      body.payment_methods ?? (advancePayment ? before?.payment_methods : undefined) ?? [];
    if (
      methods.length > servicePaymentMethods.length ||
      methods.some((method) => !servicePaymentMethods.some((option) => option === method))
    ) {
      throw new RuleInputError('Selecione formas de pagamento válidas para o serviço.');
    }
    return {
      ...item,
      duration: `${minutes} min`,
      pricing: pricing === 'paid' || pricing === 'free' ? pricing : undefined,
      modality,
      ...(returnAfterDays != null ? { return_after_days: returnAfterDays } : {}),
      ...(advancePayment
        ? {
            deposit_percent: depositPercent,
            payment_methods: [...new Set(methods)],
            payment_instructions: text(
              body.payment_instructions === undefined
                ? before?.payment_instructions
                : body.payment_instructions,
              servicePaymentInstructionsLimit,
              'os detalhes do pagamento antecipado',
              true,
            ),
          }
        : {}),
      ...(pricing === 'free'
        ? { price: undefined, price_cents: 0, price_type: body.price_type ?? ('fixed' as const) }
        : {
            ...validatedPrice(
              item.price,
              body.currency,
              before,
              pricing === 'paid',
              body.price_cents,
            ),
            price_type: body.price_type ?? (pricing === 'paid' ? 'fixed' : 'quote'),
          }),
    };
  }
  if (pricing && pricing !== 'paid' && pricing !== 'free')
    throw new RuleInputError('Escolha uma condição de pagamento válida.');
  const free = pricing === 'free';
  const noCheckoutUrl = body.no_checkout_url === true;
  // Onde a venda fecha pelo link, o produto sem link não tem como ser vendido.
  if (noCheckoutUrl && page.requiresCheckoutLink)
    throw new RuleInputError('Informe o link de compra deste produto.');
  const url = noCheckoutUrl ? undefined : text(body.checkout_url, 2048, 'o link', true);
  const checkout_url = ruleWebUrl(url);
  if (url && !checkout_url) throw new RuleInputError('Informe um link HTTP ou HTTPS válido.');
  return {
    ...item,
    pricing: pricing === 'paid' || free ? pricing : undefined,
    ...(free
      ? { price: undefined, price_cents: 0, price_type: body.price_type ?? ('fixed' as const) }
      : {
          ...validatedPrice(item.price, body.currency, before, false, body.price_cents),
          price_type: body.price_type ?? (pricing === 'paid' ? 'fixed' : 'quote'),
        }),
    checkout_url,
    ...(noCheckoutUrl
      ? {
          no_checkout_url: true,
          payment_instructions: text(
            body.payment_instructions,
            productPaymentInstructionsLimit,
            free ? 'como o cliente solicita o produto' : 'as instruções de pagamento',
            true,
          ),
        }
      : {}),
    fulfillment: text(body.fulfillment, 1000, 'as informações de entrega ou acesso', true),
  };
}

export function directory(
  items: CatalogItem[],
  all: ProfessionalRecord[],
  agenda: boolean,
  teamStructure: 'solo' | 'team' = 'team',
  offerings?: BotConfig['offerings'],
): CatalogDirectory {
  const professionals = all.filter((item) => item.active === 1);
  const scopes = professionals.map((item) => ({
    id: item.id,
    name: item.name,
    scope: professionalScope(item),
  }));
  return {
    agenda,
    team_structure: teamStructure,
    ...(offerings?.length ? { offerings } : {}),
    professionals: scopes.map(({ id, name, scope }) => ({
      id,
      name,
      all_services: scope.mode === 'all',
    })),
    items: items.flatMap((item) => {
      if (!item?.id) return [];
      const itemId = item.id;
      const service = isAgendaService(item);
      const professional_ids = service
        ? scopes.filter((pro) => professionalOffers(pro.scope, itemId)).map((pro) => pro.id)
        : [];
      const pending = catalogPending(item);
      if (service && !agenda) pending.push('Agenda');
      if (service && !professional_ids.length)
        pending.push(teamStructure === 'solo' ? 'Configurações do Negócio' : 'Profissionais');
      return [
        {
          ...item,
          id: itemId,
          eligible: item.checked !== false && !pending.length,
          pending,
          professional_ids,
        },
      ];
    }),
  };
}

export const catalogRevision = (items: CatalogItem[], professionals: ProfessionalRecord[]) =>
  ruleConfirmation([items, professionals.map((p) => [p.id, p.active, p.catalog_scope_json])]);

export function removeProfessionalService(
  pro: ProfessionalRecord,
  serviceId: string,
): ProfessionalRecord {
  const scope = professionalScope(pro);
  if (!scope.ids.includes(serviceId)) return pro;
  return {
    ...pro,
    catalog_scope_json: JSON.stringify({
      ...scope,
      ids: scope.ids.filter((id) => id !== serviceId),
    }),
  };
}

async function loadCatalogState(db: D1Database, tenant: Tenant) {
  const config = tenantConfig(tenant);
  const teamStructure: 'solo' | 'team' | undefined =
    config.team_structure === 'solo' || config.team_structure === 'team'
      ? config.team_structure
      : undefined;
  const items = tenant.catalog;
  const agenda = parseWorkspaceModules(tenant).agenda;
  const professionals = await listProfessionals(db, tenant.id);
  return { config, teamStructure, items, agenda, professionals };
}

export async function listCatalog(db: D1Database, tenant: Tenant): Promise<CatalogListResult> {
  const { config, teamStructure, items, agenda, professionals } = await loadCatalogState(
    db,
    tenant,
  );
  return {
    ...directory(items, professionals, agenda, teamStructure, config.offerings),
    revision: await catalogRevision(items, professionals),
  };
}

export async function saveCatalogItem(
  params: SaveCatalogItemParams,
): Promise<SaveCatalogItemResult> {
  const { db, tenant, itemId, input, isUpdate = false } = params;
  const { config, teamStructure, items, agenda, professionals } = await loadCatalogState(
    db,
    tenant,
  );

  const id = itemId !== undefined ? catalogId(itemId) : crypto.randomUUID();
  const before = items.find((entry) => entry.id === id);
  if (isUpdate && !before) throw new RuleInputError('Item não encontrado.', 404);
  if (input.revision !== (await catalogRevision(items, professionals)))
    throw new RuleInputError('O catálogo mudou. Atualize a página antes de salvar.', 409);

  // Cada página de oferta só recebe itens do próprio motor: nada de cardápio numa advocacia.
  const page = presetOfferPage(tenant.preset_id, input.page);
  if (!page) throw new RuleInputError('Esse tipo de item não faz parte deste negócio.');
  if (before && catalogItemPage(tenant.preset_id, before) !== input.page)
    throw new RuleInputError('Este item mora em outra página do catálogo.');
  const item = parseItem(input, id, before, page);
  const service = isAgendaService(item);
  if (
    items.some(
      (other) =>
        other.id !== id &&
        catalogItemPage(tenant.preset_id, other) === input.page &&
        catalogName(other.name) === catalogName(item.name) &&
        (!before || catalogName(before.name) !== catalogName(item.name)),
    )
  ) {
    throw new RuleInputError('Já existe um item com este nome.');
  }

  const activeIds = new Set(professionals.filter((pro) => pro.active === 1).map((pro) => pro.id));
  const professionalIds = input.professional_ids;
  if (professionalIds?.some((proId) => !Number.isSafeInteger(proId) || proId <= 0)) {
    throw new RuleInputError('Selecione apenas profissionais ativos deste negócio.');
  }
  if (professionalIds?.some((proId) => !professionals.some((pro) => pro.id === proId)))
    throw new RuleInputError('Profissional não encontrado.', 404);
  const selected = teamStructure === 'solo' && service ? [...activeIds] : professionalIds;
  if (selected?.some((proId) => !activeIds.has(proId)))
    throw new RuleInputError('Selecione apenas profissionais ativos deste negócio.');

  const scopeUpdates = professionals.flatMap((pro) => {
    if (!service) return [];
    const scope = professionalScope(pro);
    const included = professionalOffers(scope, id);
    const desired =
      Array.isArray(selected) && pro.active === 1 ? selected.includes(pro.id) : included;
    if (desired === included) return [];
    const ids = scope.ids.filter((value) => value !== id);
    if (scope.mode === 'all' ? !desired : desired) ids.push(id);
    return [{ pro, scope: JSON.stringify({ mode: scope.mode, ids }) }];
  });

  const nextItems = before
    ? items.map((other) => (other.id === id ? item : other))
    : [...items, item];
  const nextProfessionals = professionals.map((pro) => {
    const change = scopeUpdates.find((update) => update.pro.id === pro.id);
    return change ? { ...pro, catalog_scope_json: change.scope } : pro;
  });
  const nextDirectory = directory(
    nextItems,
    nextProfessionals,
    agenda,
    teamStructure,
    config.offerings,
  );
  const currentItem = nextDirectory.items.find((entry) => entry.id === id);
  if (!currentItem) throw new RuleInputError('Item não encontrado.', 404);

  if (!service && currentItem.pending.length && input.confirm_incomplete !== true) {
    throw new RuleInputError('Confirme o salvamento do produto com informações incompletas.', 409);
  }
  const referencingSql = params.referencingSql ?? '';
  const invalidates = Boolean(before && !currentItem.eligible);
  if (invalidates) {
    const rules = await rulesUsingCatalogItem(db, tenant.id, id, referencingSql);
    if (rules.length)
      throw new RuleInputError(
        `Substitua ou retire o item destas regras antes de salvar: ${rules.join(', ')}.`,
        409,
      );
  }
  const previousEntry =
    before && params.reviewChange
      ? directory(items, professionals, agenda, teamStructure, config.offerings).items.find(
          (entry) => entry.id === id,
        )
      : undefined;
  const review = previousEntry
    ? await params.reviewChange?.(previousEntry, currentItem)
    : undefined;
  if (
    !(await writeCatalog(
      db,
      tenant,
      { kind: before ? 'update' : 'create', item },
      professionals,
      nextProfessionals,
      invalidates,
      params.buildDetailStatements,
      referencingSql,
      review,
    ))
  ) {
    throw new RuleInputError(
      'O catálogo ou a equipe mudou. Atualize a página antes de salvar.',
      409,
    );
  }
  return {
    directory: nextDirectory,
    item: currentItem,
    revision: await catalogRevision(nextItems, nextProfessionals),
    created: !before,
  };
}

export async function deleteCatalogItem(
  params: DeleteCatalogItemParams,
): Promise<CatalogListResult> {
  const { db, tenant, itemId, revision } = params;
  const { config, teamStructure, items, agenda, professionals } = await loadCatalogState(
    db,
    tenant,
  );

  const id = catalogId(itemId);
  const before = items.find((entry) => entry.id === id);
  if (!before) throw new RuleInputError('Item não encontrado.', 404);
  if (revision !== (await catalogRevision(items, professionals)))
    throw new RuleInputError('O catálogo mudou. Atualize a página antes de salvar.', 409);

  const referencingSql = params.referencingSql ?? '';
  const service = isAgendaService(before);
  const label = !before.kind || before.kind === 'service' ? 'serviço' : 'produto';
  const rules = await rulesUsingCatalogItem(db, tenant.id, id, referencingSql);
  if (rules.length)
    throw new RuleInputError(
      `Retire o ${label} destas regras antes de excluir: ${rules.join(', ')}.`,
      409,
    );

  const remaining = items.filter((entry) => entry.id !== id);
  const nextProfessionals = service
    ? professionals.map((pro) => removeProfessionalService(pro, id))
    : professionals;
  if (
    !(await writeCatalog(
      db,
      tenant,
      { kind: 'delete', itemId: id },
      professionals,
      nextProfessionals,
      true,
      undefined,
      referencingSql,
    ))
  ) {
    throw new RuleInputError(
      'O catálogo, as regras ou a equipe mudaram. Atualize a página antes de excluir.',
      409,
    );
  }
  return {
    ...directory(remaining, nextProfessionals, agenda, teamStructure, config.offerings),
    revision: await catalogRevision(remaining, nextProfessionals),
  };
}
