interface PazoDataApi {
  readonly chat: typeof import('./chat-api').chatApi;
  readonly config: typeof import('./config-api').configApi;
  readonly catalogServices: typeof import('../catalog/catalog').catalogServices;
  readonly professionalOffers: typeof import('../catalog/catalog').professionalOffers;
  readonly professionalScope: typeof import('../catalog/catalog').professionalScope;
  readonly ruleObjectiveSummary: typeof import('../rules/contract').ruleObjectiveSummary;
  readonly workspaceSettingsMissing: typeof import('../shared/business-rules').workspaceSettingsMissing;
  readonly escapeHtml: typeof import('../shared/http').escapeHtml;
  readonly navigation: {
    readonly canonicalDashboardTab: typeof import('../shared/dashboard-navigation').canonicalDashboardTab;
    readonly accountOverviewPath: typeof import('../shared/dashboard-navigation').accountOverviewPath;
    readonly channelNames: typeof import('../shared/dashboard-navigation').channelNames;
    readonly connectionTab: typeof import('../shared/dashboard-navigation').connectionTab;
    readonly conversationTab: typeof import('../shared/dashboard-navigation').conversationTab;
    readonly isRetiredParameterTab: typeof import('../shared/dashboard-navigation').isRetiredParameterTab;
  };
}

interface PazoUIApi {
  refresh: () => void;
  close: (restoreFocus?: boolean) => void;
  today: () => string;
  confirmAction: typeof import('./confirmation-ui').confirmAction;
  runConfirmedAction: typeof import('./confirmation-ui').runConfirmedAction;
  validateField: typeof import('./form-ui').validateField;
  validateForm: typeof import('./form-ui').validateForm;
  showFieldErrors: typeof import('./form-ui').showFieldErrors;
  formError: typeof import('./form-ui').formError;
}

interface FacebookLoginResponse {
  authResponse?: {
    code?: string;
    accessToken?: string;
  };
  status?: string;
}

interface FacebookSdk {
  init: (params: {
    appId: string;
    autoLogAppEvents?: boolean;
    xfbml?: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: FacebookLoginResponse) => void,
    options?: Record<string, unknown>,
  ) => void;
}

interface StripeElementHandle {
  mount: (target: string | HTMLElement) => void;
  unmount?: () => void;
  destroy?: () => void;
}

interface StripeCheckoutSdk {
  createPaymentElement: () => StripeElementHandle;
  loadActions: () => Promise<{
    type?: string;
    error?: { message?: string };
    actions?: {
      confirm: (options?: {
        redirect?: string;
      }) => Promise<{ type?: string; error?: { message?: string } }>;
    };
  }>;
}

interface StripeElementsInstance {
  create: (type: 'payment', options?: Record<string, unknown>) => StripeElementHandle;
}

interface StripeJsInstance {
  initCheckoutElementsSdk: (options: {
    clientSecret: string;
    elementsOptions?: Record<string, unknown>;
  }) => Promise<StripeCheckoutSdk>;
  elements: (options: {
    clientSecret: string;
    appearance?: Record<string, unknown>;
    locale?: string;
  }) => StripeElementsInstance;
  confirmSetup: (options: {
    elements: StripeElementsInstance;
    redirect?: string;
    confirmParams?: { return_url: string };
  }) => Promise<{ error?: { message?: string }; setupIntent?: { id?: string } }>;
}

type StripeJsFactory = (publishableKey: string) => StripeJsInstance;

declare global {
  // Stubs mínimos apenas para imports `import type` de módulos compartilhados em src/shared/
  // sem poluir o escopo DOM do browser com @cloudflare/workers-types (HTMLRewriter.Element, etc.).
  interface D1Database {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T = unknown>(colName?: string): Promise<T | null>;
        all<T = unknown>(): Promise<{ results: T[] }>;
        run(): Promise<{ success: boolean; meta: { changes: number; last_row_id?: number } }>;
      };
      first<T = unknown>(colName?: string): Promise<T | null>;
      all<T = unknown>(): Promise<{ results: T[] }>;
      run(): Promise<{ success: boolean; meta: { changes: number; last_row_id?: number } }>;
    };
    batch<T = unknown>(
      statements: unknown[],
    ): Promise<Array<{ results: T[]; meta: { changes: number; last_row_id?: number } }>>;
  }
  interface KVNamespace {}
  interface Queue<Body = unknown> {
    send(body: Body): Promise<void>;
  }
  interface R2Bucket {}
  interface Ai {}
  interface Fetcher {}

  var currentAccess: ReturnType<
    typeof import('../account/onboarding').publicWorkspaceAccess
  > | null;
  const loadOnboarding: (options?: { background?: boolean }) => Promise<boolean>;
  const loadBilling: (options?: { signal?: AbortSignal }) => Promise<void>;
  const loadAgendaBlocks: () => Promise<void>;
  const applyCommercialLocks: () => void;

  interface HTMLElement {
    value?: string;
    disabled?: boolean;
    checked?: boolean;
    href?: string;
    readOnly?: boolean;
    required?: boolean;
    placeholder?: string;
    reportValidity?: () => boolean;
    pause?: () => void;
    play?: () => Promise<void>;
    paused?: boolean;
    src?: string;
    open?: boolean;
    options?: HTMLOptionsCollection;
    elements?: HTMLFormControlsCollection;
    files?: FileList | null;
    min?: string;
  }

  interface Element {
    currentTime?: number;
    duration?: number;
    value?: string;
    checked?: boolean;
    disabled?: boolean;
    dataset?: DOMStringMap;
    focus?: (options?: FocusOptions) => void;
    open?: boolean;
    hidden?: boolean | 'until-found';
    style?: CSSStyleDeclaration;
  }

  interface EventTarget {
    closest?: <E extends Element = Element>(selector: string) => E | null;
    matches?: (selector: string) => boolean;
    classList?: DOMTokenList;
    nextElementSibling?: Element | null;
  }

  interface Window {
    pazoState?: import('./types').ClientDashboardState;
    pazoData?: PazoDataApi;
    pazoUI?: PazoUIApi;
    __PAZO_CONTEXT__?: {
      workspaceSlug?: string;
      userSlug?: string;
      userName?: string;
      portal?: import('../shared/types').PortalContextSummary;
    };
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
    Stripe?: StripeJsFactory;
    togglePublicTheme?: () => void;
    happyDOM?: unknown;
    showToast?: (message: string, type?: string) => void;
    syncWorkspaceGatingUI?: () => void;
    escapeHtml?: (value: unknown) => string;
    updateChatComposer?: () => void;
    openChannelChat?: (
      channel: import('../channels/core/channels').SupportedChannel,
      conversationId?: string,
    ) => Promise<void>;
    loadRuleChannels?: () => Promise<void>;
    hasPendingRule?: (channel: import('../channels/core/channels').SupportedChannel) => boolean;
    refreshSimulationRules?: (rules: import('../rules/contract').ListedRule[]) => void;
    refreshRuleOptions?: (rules: import('../rules/contract').ListedRule[]) => void;
    loadCatalogView?: (
      kind: 'service' | 'product',
      options?: {
        createCatalogItem?: boolean;
        returnToRule?: boolean;
        servicePricing?: 'paid' | 'free';
      },
    ) => Promise<void>;
    loadRulesView?: (options?: {
      ruleId?: string;
      createRule?: boolean;
      resumeCatalog?: boolean;
      returnChannel?: import('../channels/core/channels').SupportedChannel;
    }) => void | Promise<void>;
    loadInstagramStatus?: () => Promise<void>;
    selectNavigationTab?: (tab: string, ...rest: unknown[]) => void | Promise<void>;
    currentUser?: import('./types').ClientCurrentUser & {
      slug?: string;
      [key: string]: unknown;
    };
    currentConfig?: import('../shared/types').BotConfig & {
      name?: string;
      [key: string]: unknown;
    };
    currentTenant?: import('./types').ClientAccountInfo['tenant'] | null;
    currentWorkspaces?: import('../shared/types').WorkspaceSummary[];
    currentWorkspace?: import('../shared/types').WorkspaceSummary | null;
    activeConversationId?: string | null;
    activeChannel?: import('../channels/core/channels').SupportedChannel;
    readonly channelRevision?: number;
    activePhone?: string | null;
    conversations?: import('./types').ClientConversationSummary[];
    appointments?: import('./types').ClientAppointment[];
    professionals?: import('../shared/types').ProfessionalRecord[];
    loadBusinessConfig?: () => Promise<void>;
    updateTrainingValidationHighlights?: () => void;
    loadBusinessSettingsView?: () => Promise<void>;
    loadWorkspaceSettingsView?: () => Promise<void>;
    loadTrackingView?: () => Promise<void>;
    loadOverviewView?: () => Promise<void>;
    loadTeamView?: () => Promise<void>;
    closeTeamEditMemberModal?: () => void;
    loadCrmView?: () => Promise<void>;
    loadFollowupView?: () => Promise<void>;
    openCrmChat?: (
      id: string,
      channel?: import('../channels/core/channels').SupportedChannel,
    ) => Promise<void>;
    syncChatTrackingView?: () => void;
    leaveAttendancePage?: () => void;
    refreshAttendanceControls?: () => void;
    selectAttendanceChannel?: (
      channel: import('../channels/core/channels').SupportedChannel,
    ) => void;
    setAttendanceSimulationDraft?: (
      draft?: import('../rules/contract').RuleDefinition & { name: string },
      onError?: (fields: Record<string, string>) => void,
    ) => void;
    refreshAttendanceSimulation?: () => void;
    pauseAttendanceSimulation?: () => void;
    loadAppointments?: () => Promise<void>;
    loadProfessionals?: () => Promise<void>;
    loadSidebarWorkspaces?: () => Promise<void>;
    openProfessionalsModal?: (options: {
      opener: HTMLElement;
      onCreated?: (professionalId: number) => Promise<void>;
      professionalId?: number;
    }) => void;
    closeProfessionalsModal?: (restoreFocus?: boolean) => void;
    loadOnboarding?: (opts?: { background?: boolean }) => Promise<boolean>;
    renderOnboarding?: () => void;
    loadBilling?: (opts?: { signal?: AbortSignal }) => Promise<void>;
    refreshAppointmentServiceOptions?: () => void;
    setBusinessWorkspaceMeta?: (meta: {
      health?: boolean;
      modules?: Record<string, boolean>;
      workspaceLoaded?: boolean;
      activeProfessionalsCount?: number;
    }) => void;
    isSoloWorkspace?: () => boolean;
    workspaceTeamStructure?: () => import('../shared/types').BusinessTeamStructure | null;
    syncSettingsWarningBadge?: () => void;
    syncAdaptiveTeamCopy?: () => void;
    goToTrainingAndHighlightMissing?: () => void;
    [key: string]: unknown;
  }

  const workspaceDisplayName: (name?: string | null) => string;
  const escapeHtml: (value: unknown) => string;
  const formatWorkspaceDate: (dateStr?: string | null) => string;
  const openModal: (id: string) => void;
  const closeModal: (id: string) => void;
  const formatDate: (dateStr?: string | null) => string;
  const getMissingListFromConfig: (
    cfg?: import('../shared/types').BotConfig | null,
    agenda?: boolean,
  ) => string[];
  const isCrucialTrainingComplete: (
    channel?: import('../channels/core/channels').SupportedChannel,
  ) => boolean;
  const goToTrainingAndHighlightMissing: () => void;
  const formatAudioSeconds: (secs: number | string | null | undefined) => string;
  const updateAiStatusUI: () => void;
  const renderConversationList: () => void;
  const selectChat: (phone: string) => void;
  const loadConversations: (isAutoRefresh?: boolean) => Promise<void>;
  const loadBusinessConfig: () => Promise<void>;
  const saveAttendanceBaseConfig: () => Promise<void>;
  const updateTrainingValidationHighlights: () => void;
  const loadBusinessSettingsView: () => Promise<void>;
  const loadWorkspaceSettingsView: () => Promise<void>;
  const updateCrucialTrainingLockUI: () => void;
  const loadActiveMessages: () => Promise<void>;
  const showToast: (message: string, type?: string) => void;
  const selectNavigationTab: (tab: string, ...rest: unknown[]) => void | Promise<void>;
  const parseIsoDate: (iso?: string | null) => Date | null;
  const syncServerTime: (serverIso?: string | null) => void;
  const startPolling: () => void;
  const getWhatsAppDateDividerLabel: (date: Date) => string;
  const getBrasiliaDateKey: (date: Date) => string;
  const getNowBrasilia: () => Date;
  const formatMessageTime: (iso?: string | null) => string;
  const formatConversationItemTime: (iso?: string | null) => string;
  const loadSidebarWorkspaces: () => Promise<void>;
  const loadProfessionals: () => Promise<void>;
  const loadAppointments: () => Promise<void>;
  const renderCalendar: () => void;
  const renderAppointmentsTable: () => void;
  const populateAppointmentProfessionalSelects: (preferredId?: string) => void;
  const populateDetailProfessionalSelect: (serviceId: string, selectedId: number | null) => void;
  const openAppointmentModal: (
    defaultProc?: string,
    defaultDate?: string,
    defaultTime?: string,
    conversationId?: string,
    channel?: 'instagram',
  ) => void;
  const getProfessionalBadgeHtml: (
    profId: number | string | null | undefined,
    profName?: string | null,
  ) => import('./html').TrustedHtml | null;
  const getAgendaServices: () => Array<{
    id: string;
    name: string;
    duration: string;
    professionalIds: number[];
  }>;
  const parseProfWorkingDays: (raw: unknown) => number[];
  const PROF_WEEKDAY_SHORT: string[];

  let currentUser:
    | (import('./types').ClientCurrentUser & {
        slug?: string;
        [key: string]: unknown;
      })
    | null;
  let professionals: import('../shared/types').ProfessionalRecord[];
  let appointments: Array<
    import('./types').ClientAppointment & {
      scheduled_at?: string;
      procedure?: string;
      service_id?: string;
      duration?: string;
      contact_wa_id?: string;
      confirmed_by?: string;
      created_by_name?: string;
      origin_conversation_id?: string;
      origin_channel?: string;
      [key: string]: unknown;
    }
  >;
  let currentTenant: import('./types').ClientAccountInfo['tenant'] | null;
  let currentWorkspaces: import('../shared/types').WorkspaceSummary[];
  let currentWorkspace: import('../shared/types').WorkspaceSummary | null;
  let whatsappConnectionState: import('../shared/types').WhatsAppConnectionStatus | null;
  let FB: FacebookSdk | undefined;
}

export type {
  FacebookLoginResponse,
  FacebookSdk,
  PazoDataApi,
  PazoUIApi,
  StripeCheckoutSdk,
  StripeElementHandle,
  StripeElementsInstance,
  StripeJsFactory,
  StripeJsInstance,
};
