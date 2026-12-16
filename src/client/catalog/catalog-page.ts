import { saveWithImpact } from '../attendance/attendance-confirmation';
import {
  OFFER_PAGE_TABS,
  OFFER_PAGES,
  offerPageForm,
  offerPageVocabulary,
  presetOfferPage,
  type OfferPage,
} from '../../shared/business-presets';
import { dashboardMounts } from '../dashboard/mounts';
import { canGrowToProducts, growToProducts } from '../business/business-growth';
import { currentAccess, currentCatalog, workspaceTeamStructure } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { selectNavigationTab } from '../core/router';
import { close as closeControls } from '../ui/ui';
import { agendaHooks } from '../core/agenda-hooks';
import { updateAddress } from '../core/dashboard-location';
import { registerScreen } from '../core/screens';
import { h } from 'preact';
import { defaultProductKind } from '../../account/business-profile-contract';
import type { CatalogResponse } from '../../catalog/catalog-contract';
import { catalogApi } from './catalog-api';
import { registerPendingEdit } from '../core/pending-edits';
import { runCatalogPhotoImport, runConfirmCatalogPhotoImport } from './catalog-photo-flow';
import {
  catalogProductPending,
  type CatalogEntry,
  type CatalogItemInput,
} from '../../catalog/catalog-contract';
import { defaultQuoteQuestions } from '../../shared/quotes-contract';
import { confirmRuleAction, ruleWorkspace } from '../rules/rules-api';
import type { CatalogItem } from '../../shared/types';
import { mountScreen } from '../components';
import {
  serviceTerms,
  buildCatalogEditorValues,
  buildCatalogRows,
  buildCatalogSuggestions,
  type CatalogLoadOptions,
  type CatalogPrefillOffer,
  FALLBACK_FORMS,
  FALLBACK_VOCABULARY,
} from './catalog-types';
import {
  CatalogScreen,
  type CatalogEditorState,
  type CatalogRow,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  type CatalogScreenState,
  serviceHelp,
} from './catalog-screen';

const root = dashboardMounts.catalogRoot;
const refs: CatalogScreenRefs = {
  form: null,
  editorHeading: null,
  error: null,
  saveButton: null,
  create: null,
  rowButtons: new Map(),
  professionalInputs: new Map(),
};

let page: OfferPage = 'products';
let data: CatalogResponse | undefined;
let current: CatalogEntry | undefined;
let scope = '';
let revision = 0;
let session = 0;
let dirty = false;
let writing = false;
let returnToRule = false;
let returnTarget: string | undefined;

const view: CatalogScreenState = {
  form: 'product',
  vocabulary: FALLBACK_VOCABULARY.products,
  status: '',
  rows: [],
  returnVisible: false,
};

/** A página aberta no modelo do negócio: formulário, palavras e se fecha pelo link. */
function pageInfo() {
  const access = currentAccess.value;
  const preset = access?.preset_id ?? null;
  const entry = presetOfferPage(preset, page);
  return {
    preset,
    tab: OFFER_PAGE_TABS[page],
    vertical: entry?.vertical,
    form: entry ? offerPageForm(entry) : FALLBACK_FORMS[page],
    vocabulary: preset
      ? offerPageVocabulary(preset, page, access?.niche_template)
      : FALLBACK_VOCABULARY[page],
    requiresCheckoutLink: entry?.requiresCheckoutLink === true,
  };
}

const onPage = () => document.body.dataset.view === OFFER_PAGE_TABS[page];

function draw() {
  if (!root) return;
  const info = pageInfo();
  mountScreen(
    root,
    h(CatalogScreen, {
      state: {
        ...view,
        editor: view.editor ? { ...view.editor } : undefined,
        form: info.form,
        vocabulary: info.vocabulary,
        requiresCheckoutLink: info.requiresCheckoutLink,
        growProducts: page === 'services' && canGrowToProducts(),
      },
      actions,
      refs,
    }),
  );
}

function setStatus(message = '') {
  view.status = message;
  draw();
}

function showError(message = '') {
  if (!view.editor) return;
  view.editor.error = message;
  draw();
  if (message) refs.error?.focus();
}

function storeCatalog(result: CatalogResponse) {
  data = result;
  const items = result.items.map(({ eligible, pending, professional_ids, ...item }) => item);
  currentCatalog.value = items;
}

function rows(): CatalogRow[] {
  const { preset, form } = pageInfo();
  return buildCatalogRows(data?.items ?? [], preset, page, form);
}

function renderDirectory() {
  if (!view.editor && onPage()) updateAddress({ item: undefined });
  view.rows = rows();
  const access = currentAccess.value;
  const primaryPage = page === 'services' || page === 'menu' || access?.preset_id === 'link_sales';
  view.suggestions = primaryPage
    ? buildCatalogSuggestions(access?.preset_id, access?.niche_template, data?.items ?? [])
    : [];
  view.status = view.rows.length
    ? ''
    : 'Nada cadastrado ainda. A IA só oferece o que estiver aqui.';
  draw();
}

/** Profissionais marcados agora no formulário, inclusive mudanças ainda não salvas. */
function checkedProfessionals() {
  const checked = new Set<number>();
  for (const [id, input] of refs.professionalInputs) {
    if (input.isConnected && input.checked) checked.add(id);
  }
  return checked;
}

function professionalList(selected?: Set<number>) {
  if (!data || data.team_structure === 'solo') return null;
  return data.professionals.map((pro) => ({
    id: pro.id,
    name: pro.name,
    checked: selected?.has(pro.id) ?? pro.all_services,
  }));
}

function openProfessionalFromService(opener: HTMLElement) {
  const activeScope = scope;
  const selected = checkedProfessionals();
  const item = current;
  const base = item && JSON.stringify(item);
  const editing = session;
  const stillOpen = () =>
    activeScope === ruleWorkspace() &&
    document.body.dataset.view === OFFER_PAGE_TABS.services &&
    view.editor?.session === editing;
  agendaHooks.openProfessionalsModal({
    opener,
    onCreated: async (professionalId) => {
      try {
        const result = await catalogApi.list(activeScope);
        if (!stillOpen()) return;
        const updated = item && result.items.find((entry) => entry.id === item.id);
        if (
          item &&
          (!updated ||
            base !==
              JSON.stringify({
                ...updated,
                eligible: item.eligible,
                pending: item.pending,
                professional_ids: updated.professional_ids.filter((id) => id !== professionalId),
              }))
        ) {
          showError('O serviço mudou em outra sessão. Reabra o cadastro antes de salvar.');
          return;
        }
        // Relê as marcações: a pessoa pode ter mudado algo com o cadastro aberto.
        const marked = checkedProfessionals();
        for (const id of selected) if (!marked.has(id)) selected.delete(id);
        for (const id of marked) selected.add(id);
        storeCatalog(result);
        selected.add(professionalId);
        view.editor!.professionals = professionalList(selected);
        dirty = true;
        draw();
      } catch {
        if (stillOpen()) {
          showError(
            'O profissional foi cadastrado. Reabra o serviço para atualizar a lista de profissionais.',
          );
        }
      }
    },
  });
}

function openEditor(
  item?: CatalogEntry,
  servicePricing?: 'paid' | 'free',
  prefill?: CatalogPrefillOffer,
) {
  if (!data) return;
  current = item;
  const info = pageInfo();
  const values = buildCatalogEditorValues(item, info.form, data, servicePricing, prefill);
  const editor: CatalogEditorState = {
    session: ++session,
    kind: info.form,
    itemId: item?.id,
    suggestionKey: item?.suggestion_key ?? prefill?.suggestionKey,
    title: item?.name ?? prefill?.name ?? `Cadastrar ${info.vocabulary.singular}`,
    requiresCheckoutLink: info.requiresCheckoutLink,
    priceType: item?.price_type === 'by_option' ? 'by_option' : 'fixed',
    ...(info.form === 'quote_service'
      ? {
          questions: item
            ? (item.questions ?? [])
            : [...defaultQuoteQuestions(currentAccess.value?.niche_template)],
        }
      : {}),
    values,
    paymentMethods: item?.payment_methods ?? [],
    productType: item
      ? item.kind === 'digital'
        ? 'digital'
        : 'physical'
      : defaultProductKind(data),
    customDelivery: item?.kind !== 'digital' && Boolean(item?.fulfillment?.trim()),
    noCheckout: item?.no_checkout_url === true,
    pricing: values.pricing ?? '',
    deposit: item?.deposit_percent ?? 0,
    professionals: professionalList(item ? new Set(item.professional_ids) : undefined),
    agenda: Boolean(data.agenda),
    pricingHelp: serviceHelp.pricing(data.team_structure ?? workspaceTeamStructure()),
    error: '',
    writing: false,
  };
  view.editor = editor;
  updateAddress({ item: item?.id });
  dirty = false;
  draw();
  refs.editorHeading?.focus();
}

function leaveEditor() {
  const id = current?.id;
  view.editor = undefined;
  dirty = false;
  if (returnToRule && scope === ruleWorkspace()) {
    selectNavigationTab('atendimento', { resumeCatalog: true });
    return;
  }
  renderDirectory();
  ((id ? refs.rowButtons.get(id) : undefined) ?? refs.create)?.focus();
}

function remove(id: string, button: HTMLButtonElement) {
  if (writing || !data) return;
  const item = data.items.find((entry) => entry.id === id);
  if (!item) return;
  const label = pageInfo().vocabulary.singular;
  const version = revision;
  const workspace = scope;
  const catalogVersion = data.revision;
  void (async () => {
    if (
      !(await confirmRuleAction(
        `Excluir ${label}?`,
        `“${item.name}” sai da lista e a IA para de oferecer.`,
        'Excluir',
        button,
      ))
    )
      return;
    if (writing || version !== revision || workspace !== ruleWorkspace() || !onPage()) return;
    writing = true;
    view.removing = id;
    draw();
    try {
      const result = await catalogApi.remove(workspace, item.id, catalogVersion);
      if (version !== revision || workspace !== ruleWorkspace()) return;
      storeCatalog(result);
      renderDirectory();
      if (onPage()) {
        const firstId = view.rows[0]?.id;
        ((firstId ? refs.rowButtons.get(firstId) : undefined) ?? refs.create)?.focus();
      }
      showToast(`Tirei “${item.name}” da lista.`);
      void loadOnboarding();
    } catch (err) {
      if (version === revision && workspace === ruleWorkspace()) setStatus((err as Error).message);
    } finally {
      writing = false;
      view.removing = undefined;
      draw();
    }
  })();
}

async function submit() {
  const element = refs.form;
  const editor = view.editor;
  if (!element || !editor || !data || writing || scope !== ruleWorkspace()) return;
  const values = new FormData(element);
  const info = pageInfo();
  const body = Object.fromEntries<FormDataEntryValue | boolean>(values);
  if (values.has('no_checkout_url')) body.no_checkout_url = true;

  delete body.deposit_percent;
  delete body.payment_methods;
  delete body.professional;
  const version = revision;
  const workspace = scope;
  const itemId = current?.id;
  const service = info.form === 'service';
  const quote = info.form === 'quote_service';
  const questions = values
    .getAll('question')
    .filter((entry): entry is string => typeof entry === 'string');
  if (quote) {
    delete body.question;
    if (body.price_type !== 'from') delete body.price;
  }
  const setWriting = (value: boolean) => {
    writing = value;
    editor.writing = value;
    draw();
  };
  setWriting(true);
  showError();
  try {
    const pending =
      service || quote
        ? []
        : catalogProductPending({ ...body, vertical: info.vertical } as Partial<CatalogItem>);
    if (pending.length) {
      const confirmed = await confirmRuleAction(
        'Informações incompletas',
        'A IA só vai oferecer depois que você completar o cadastro.\n\n' +
          'Falta preencher ' +
          pending.map((field) => field.toLocaleLowerCase('pt-BR')).join(', ') +
          '.',
        'Salvar mesmo assim',
        refs.saveButton ?? undefined,
      );
      if (
        !confirmed ||
        version !== revision ||
        workspace !== ruleWorkspace() ||
        view.editor !== editor ||
        !onPage()
      )
        return;
    }
    const selectedProfessionals =
      data.team_structure === 'solo'
        ? data.professionals.map((pro) => pro.id)
        : values.getAll('professional').map(Number);
    const draft: CatalogItemInput = {
      ...body,
      page,
      revision: data.revision,
      ...(editor.suggestionKey ? { suggestion_key: editor.suggestionKey } : {}),
      ...(quote ? { kind: 'service', questions } : {}),
      ...(service ? serviceTerms(values, selectedProfessionals) : {}),
      ...(pending.length ? { confirm_incomplete: true } : {}),
    };
    const result = await saveWithImpact(
      () =>
        version === revision && workspace === ruleWorkspace() && view.editor === editor && onPage(),
      (impactId) => catalogApi.save(workspace, itemId, { ...draft, impactId }),
    );
    if (!result) return;
    if (version !== revision || scope !== ruleWorkspace()) return;
    storeCatalog(result);
    current = result.item;
    const savedMessage = `Salvei “${result.item?.name ?? ''}”.`;
    void loadOnboarding();
    // Item de pedido novo: o cadastro continua aberto para as opções (tamanho, sabor, adicionais).
    if (info.form === 'order_item' && !itemId && result.item && onPage()) {
      showToast(savedMessage + ' Se tiver tamanhos, sabores ou adicionais, cadastre logo abaixo.');
      openEditor(result.item);
      return;
    }
    if (service && current?.pending.length) {
      showToast(savedMessage + ' Complete o cadastro para a IA oferecer.', 'amber');
    } else {
      showToast(savedMessage);
    }
    if (onPage()) {
      const targetReturn = returnTarget;
      returnTarget = undefined;
      writing = false;
      if (targetReturn && !current?.pending.length) {
        leaveEditor();
        selectNavigationTab(targetReturn);
      } else {
        leaveEditor();
      }
    }
  } catch (err) {
    if (version === revision && scope === ruleWorkspace()) showError((err as Error).message);
  } finally {
    writing = false;
    editor.writing = false;
    draw();
  }
}

const actions: CatalogScreenActions = {
  onCreate: () => {
    if (data && !writing && view.status !== 'Carregando catálogo…') openEditor();
  },
  onOpen: (id) => {
    const item = data?.items.find((entry) => entry.id === id);
    if (item && !writing) openEditor(item);
  },
  onDelete: remove,
  onReturn: () => selectNavigationTab('atendimento', { resumeCatalog: true }),
  onGrowProducts: () => void growToProducts(),
  onCancel: async () => {
    if (writing) return;
    if (
      dirty &&
      !(await confirmRuleAction(
        'Descartar alterações?',
        'Os dados editados serão descartados.',
        'Descartar',
      ))
    )
      return;
    leaveEditor();
  },
  onSubmit: () => void submit(),
  onDirty: () => {
    dirty = true;
  },
  onProductType: (type) => {
    if (!view.editor) return;
    // A ajuda aberta descreveria o tipo anterior.
    closeControls();
    view.editor.productType = type;
    draw();
  },
  onCustomDelivery: (checked) => {
    if (!view.editor) return;
    view.editor.customDelivery = checked;
    dirty = true;
    draw();
  },
  onNoCheckout: (checked) => {
    if (!view.editor) return;
    view.editor.noCheckout = checked;
    draw();
  },
  onPricing: (pricing) => {
    if (!view.editor) return;
    view.editor.pricing = pricing;
    draw();
  },
  onDeposit: (percent) => {
    if (!view.editor) return;
    view.editor.deposit = percent;
    draw();
  },
  onPriceType: (priceType) => {
    if (!view.editor) return;
    view.editor.priceType = priceType;
    dirty = true;
    draw();
  },
  onCreateProfessional: openProfessionalFromService,
  onImportPhoto: (file) => void runCatalogPhotoImport(photoContext, file),
  onTogglePhotoDraft: (index, selected) => {
    const draft = view.photoImport?.drafts[index];
    if (!draft) return;
    draft.selected = selected;
    draw();
  },
  onConfirmPhotoImport: () => void runConfirmCatalogPhotoImport(photoContext),
  onCancelPhotoImport: () => {
    view.photoImport = undefined;
    draw();
  },
  onAdoptSuggestion: (offer) => {
    if (!data || writing) return;
    openEditor(undefined, 'paid', {
      suggestionKey: offer.key,
      name: offer.name,
      category: offer.category,
      duration: offer.duration,
      returnAfterDays: offer.return_after_days,
    });
  },
};

const photoContext = {
  getPage: () => page,
  getForm: () => pageInfo().form,
  getNiche: () => currentAccess.value?.niche_template,
  getScope: () => scope,
  getData: () => data,
  isWriting: () => writing,
  view,
  storeCatalog,
  renderDirectory,
  draw,
};

async function loadCatalogView(target: OfferPage, options: CatalogLoadOptions = {}) {
  if (!root) return;
  const nextScope = ruleWorkspace();
  const version = ++revision;
  page = target;
  scope = nextScope;
  returnToRule = Boolean(options.returnToRule);
  returnTarget = options.returnTo;
  current = undefined;
  data = undefined;
  view.editor = undefined;
  view.photoImport = undefined;
  view.returnVisible = false;
  view.rows = [];
  setStatus('Carregando catálogo…');
  try {
    const result = await catalogApi.list(nextScope);
    if (version !== revision || nextScope !== ruleWorkspace() || !onPage()) return;
    storeCatalog(result);
    if (options.itemId) {
      const targetItem = result.items.find((entry) => entry.id === options.itemId);
      if (targetItem) openEditor(targetItem);
      else {
        showToast('Este item não está mais disponível.', 'amber');
        renderDirectory();
      }
    } else if (options.prefillOffer)
      openEditor(undefined, options.servicePricing, options.prefillOffer);
    else if (options.createCatalogItem) openEditor(undefined, options.servicePricing);
    else renderDirectory();
  } catch (err) {
    if (version === revision) {
      view.returnVisible = returnToRule;
      setStatus((err as Error).message);
    }
  }
}

for (const target of OFFER_PAGES) {
  registerScreen(OFFER_PAGE_TABS[target], (options) =>
    loadCatalogView(target, (options as CatalogLoadOptions | undefined) ?? {}),
  );
}
registerPendingEdit({
  id: 'catalog-offer',
  // A mesma ficha serve a Serviços, Produtos e Cardápio: vale a página aberta.
  get screenKey() {
    return OFFER_PAGE_TABS[page];
  },
  sectionLabel: 'Ficha da oferta',
  workspaceSlug: ruleWorkspace(),
  guardTabChange: true,
  isDirty: () => dirty && Boolean(view.editor),
  isSaving: () => writing,
  canSave: () => false,
  save: async () => false,
  discard: () => {
    dirty = false;
    view.editor = undefined;
    draw();
  },
});
draw();
