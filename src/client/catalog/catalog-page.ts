import { businessVerticals } from '../../shared/business-presets';
import { dashboardMounts } from '../dashboard/mounts';
import { currentAccess, currentCatalog, workspaceTeamStructure } from '../core/state';
import {
  isVerticalId,
  resolveVerticalVocabulary,
  verticalCatalogSections,
} from '../../shared/vertical-contract';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { selectNavigationTab } from '../core/router';
import { close as closeControls } from '../ui/ui';
import { agendaHooks } from '../core/agenda-hooks';
import { registerScreen } from '../core/screens';
import { h } from 'preact';
import {
  defaultProductKind,
  defaultServiceModality,
} from '../../account/business-profile-contract';
import { catalogApi, type CatalogData } from './catalog-api';
import { runCatalogPhotoImport, runConfirmCatalogPhotoImport } from './catalog-photo-flow';
import {
  catalogProductPending,
  formatOfferPrice,
  readCatalogPrice,
  type CatalogEntry,
} from '../../catalog/catalog-contract';
import { durationMinutes } from '../../shared/dates';
import { confirmRuleAction, ruleWorkspace } from '../rules/rules-api';
import type { CatalogItem } from '../../shared/types';
import { mountScreen } from '../components';
import {
  CatalogScreen,
  type CatalogEditorState,
  type CatalogRow,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  type CatalogScreenState,
  type CatalogSection,
  serviceHelp,
} from './catalog-screen';

type CatalogLoadOptions = {
  createCatalogItem?: boolean;
  returnToRule?: boolean;
  servicePricing?: 'paid' | 'free';
};

const root = dashboardMounts.catalogRoot;
const refs: CatalogScreenRefs = {
  form: null,
  editorHeading: null,
  error: null,
  saveButton: null,
  createService: null,
  createProduct: null,
  rowButtons: new Map(),
  professionalInputs: new Map(),
};

let kind: CatalogSection = 'product';
let data: CatalogData | undefined;
let current: CatalogEntry | undefined;
let scope = '';
let revision = 0;
let session = 0;
let dirty = false;
let writing = false;
let returnToRule = false;
const view: CatalogScreenState = { section: 'product', status: '', rows: [], returnVisible: false };

function draw() {
  if (!root) return;
  const access = currentAccess.value;
  const vertical = access?.vertical && isVerticalId(access.vertical) ? access.vertical : undefined;
  const vocab = vertical ? resolveVerticalVocabulary(vertical, access?.niche_template) : undefined;
  const baseSections = vertical ? [...verticalCatalogSections(vertical)] : undefined;
  if (baseSections && access) {
    for (const addon of businessVerticals(access).slice(1)) {
      for (const sec of verticalCatalogSections(addon)) {
        if (!baseSections.includes(sec)) baseSections.push(sec);
      }
    }
  }
  const availableSections = baseSections
    ? baseSections.includes(kind)
      ? baseSections
      : [...baseSections, kind]
    : undefined;
  const nicheLabel =
    vocab &&
    ((kind === 'service' && vertical === 'agenda') ||
      (kind === 'product' && (vertical === 'store' || vertical === 'orders')) ||
      vertical === 'consultive')
      ? vocab.catalogLabel
      : undefined;
  mountScreen(
    root,
    h(CatalogScreen, {
      state: { ...view, section: kind, availableSections, nicheLabel },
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

function storeCatalog(result: CatalogData) {
  data = result;
  const items = result.items.map(({ eligible, pending, professional_ids, ...item }) => item);
  currentCatalog.value = items;
}

const isService = (item: CatalogEntry) => !item.kind || item.kind === 'service';

function rows(): CatalogRow[] {
  const service = kind === 'service';
  return (data?.items ?? [])
    .filter((item) => isService(item) === service)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((item) => {
      const price = formatOfferPrice(item) ?? '—';
      const type = item.kind === 'digital' ? 'Digital' : 'Físico';
      return {
        id: item.id,
        name: item.name,
        category: item.category ?? undefined,
        details: service ? [item.duration ?? '—', price] : [price, type],
        usage: item.pending.length ? 'pending' : item.eligible ? 'ready' : 'out',
      };
    });
}

function renderDirectory() {
  view.rows = rows();
  view.status = view.rows.length
    ? ''
    : kind === 'service'
      ? 'Nenhum serviço cadastrado ainda. Cadastre o que você atende: a IA só agenda e informa preços do que estiver aqui.'
      : 'Nenhum produto cadastrado ainda. Cadastre o que você vende ou entrega de graça, por link ou com instruções.';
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
    document.body.dataset.view === 'catalogo/servicos' &&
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

function editorValues(item: CatalogEntry | undefined, servicePricing?: 'paid' | 'free') {
  const values: Record<string, string> = {};
  for (const [field, value] of Object.entries(item ?? {}))
    if (typeof value === 'string')
      values[field] = field === 'duration' ? String(durationMinutes(value) ?? '') : value;
  const savedPrice = item && readCatalogPrice(item);
  values.price = savedPrice?.amount.replace('.', ',') ?? '';
  values.currency = savedPrice?.currency ?? item?.currency ?? 'BRL';
  // Produto cadastrado antes da condição de pagamento: quem tem preço é pago.
  if (kind === 'product' && item && !item.pricing && savedPrice) values.pricing = 'paid';
  if (kind === 'service' && !item) {
    if (servicePricing) values.pricing = servicePricing;
    const modality = defaultServiceModality(data);
    if (modality) values.modality = modality;
  }
  return values;
}

function openEditor(item?: CatalogEntry, servicePricing?: 'paid' | 'free') {
  if (!data) return;
  current = item;
  const values = editorValues(item, servicePricing);
  const access = currentAccess.value;
  const ordersOptionsEnabled =
    kind === 'product' && Boolean(access && businessVerticals(access).includes('orders'));
  const editor: CatalogEditorState = {
    session: ++session,
    kind,
    itemId: item?.id,
    ordersOptionsEnabled,
    title: item?.name ?? (kind === 'service' ? 'Cadastrar serviço' : 'Cadastrar produto'),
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
    advance: item?.advance_payment === true,
    professionals: professionalList(item ? new Set(item.professional_ids) : undefined),
    agenda: Boolean(data.agenda),
    pricingHelp: serviceHelp.pricing(data.team_structure ?? workspaceTeamStructure()),
    error: '',
    writing: false,
  };
  view.editor = editor;
  dirty = false;
  draw();
  refs.editorHeading?.focus();
}

function leaveEditor() {
  if (returnToRule && scope === ruleWorkspace()) {
    selectNavigationTab('atendimento', { resumeCatalog: true });
    return;
  }
  const id = current?.id;
  view.editor = undefined;
  dirty = false;
  renderDirectory();
  (
    (id ? refs.rowButtons.get(id) : undefined) ??
    (kind === 'service' ? refs.createService : refs.createProduct)
  )?.focus();
}

function remove(id: string, button: HTMLButtonElement) {
  if (writing || !data) return;
  const item = data.items.find((entry) => entry.id === id);
  if (!item) return;
  const service = isService(item);
  const label = service ? 'serviço' : 'produto';
  const route = service ? 'catalogo/servicos' : 'catalogo/produtos';
  const version = revision;
  const workspace = scope;
  const catalogVersion = data.revision;
  void (async () => {
    if (
      !(await confirmRuleAction(
        `Excluir ${label}?`,
        `O ${label} “${item.name}” será excluído do catálogo.`,
        `Excluir ${label}`,
        button,
      ))
    )
      return;
    if (
      writing ||
      version !== revision ||
      workspace !== ruleWorkspace() ||
      document.body.dataset.view !== route
    )
      return;
    writing = true;
    view.removing = id;
    draw();
    try {
      const result = await catalogApi.remove(workspace, item.id, catalogVersion);
      if (version !== revision || workspace !== ruleWorkspace()) return;
      storeCatalog(result);
      renderDirectory();
      if (document.body.dataset.view === route) {
        const firstId = view.rows[0]?.id;
        (
          (firstId ? refs.rowButtons.get(firstId) : undefined) ??
          (service ? refs.createService : refs.createProduct)
        )?.focus();
      }
      showToast(service ? 'Serviço excluído.' : 'Produto excluído.');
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
  const body = Object.fromEntries<FormDataEntryValue | boolean>(values);
  if (values.has('no_checkout_url')) body.no_checkout_url = true;
  const advancePayment = values.get('advance_payment') === 'yes';
  delete body.advance_payment;
  delete body.payment_methods;
  delete body.professional;
  const version = revision;
  const workspace = scope;
  const itemId = current?.id;
  const service = kind === 'service';
  const setWriting = (value: boolean) => {
    writing = value;
    editor.writing = value;
    draw();
  };
  setWriting(true);
  showError();
  try {
    const pending = service ? [] : catalogProductPending(body as Partial<CatalogItem>);
    if (pending.length) {
      const confirmed = await confirmRuleAction(
        'Informações incompletas',
        'O produto ficará indisponível no atendimento até que você complete o cadastro.\n\n' +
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
        document.body.dataset.view !== 'catalogo/produtos'
      )
        return;
    }
    const selectedProfessionals =
      data.team_structure === 'solo'
        ? data.professionals.map((pro) => pro.id)
        : values.getAll('professional').map(Number);
    const result = await catalogApi.save(workspace, itemId, {
      ...body,
      revision: data.revision,
      ...(service
        ? {
            kind: 'service',
            professional_ids: selectedProfessionals,
            advance_payment: advancePayment,
            ...(advancePayment
              ? {
                  payment_methods: values
                    .getAll('payment_methods')
                    .filter((entry): entry is string => typeof entry === 'string'),
                }
              : {}),
          }
        : {}),
      ...(pending.length ? { confirm_incomplete: true } : {}),
    });
    if (version !== revision || scope !== ruleWorkspace()) return;
    storeCatalog(result);
    current = result.item;
    const savedMessage = service ? 'Serviço salvo.' : 'Produto salvo.';
    if (service && current?.pending.length) {
      showToast(savedMessage + ' Complete o cadastro para oferecê-lo no atendimento.', 'amber');
    } else {
      showToast(savedMessage);
    }
    void loadOnboarding();
    if (document.body.dataset.view?.startsWith('catalogo/')) leaveEditor();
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
  onAdvance: (advance) => {
    if (!view.editor) return;
    view.editor.advance = advance;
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
};

const photoContext = {
  getKind: () => kind,
  getScope: () => scope,
  getData: () => data,
  isWriting: () => writing,
  view,
  storeCatalog,
  renderDirectory,
  draw,
};

async function loadCatalogView(section: CatalogSection, options: CatalogLoadOptions = {}) {
  if (!root) return;
  const nextScope = ruleWorkspace();
  const version = ++revision;
  kind = section;
  scope = nextScope;
  returnToRule = Boolean(options.returnToRule);
  current = undefined;
  data = undefined;
  view.editor = undefined;
  view.photoImport = undefined;
  view.returnVisible = false;
  view.rows = [];
  setStatus('Carregando catálogo…');
  try {
    const result = await catalogApi.list(nextScope);
    if (
      version !== revision ||
      nextScope !== ruleWorkspace() ||
      !document.body.dataset.view?.startsWith('catalogo/')
    )
      return;
    storeCatalog(result);
    if (options.createCatalogItem) openEditor(undefined, options.servicePricing);
    else renderDirectory();
  } catch (err) {
    if (version === revision) {
      view.returnVisible = returnToRule;
      setStatus((err as Error).message);
    }
  }
}

registerScreen('catalogo/produtos', (options) =>
  loadCatalogView('product', (options as CatalogLoadOptions | undefined) ?? {}),
);
registerScreen('catalogo/servicos', (options) =>
  loadCatalogView('service', (options as CatalogLoadOptions | undefined) ?? {}),
);

draw();
