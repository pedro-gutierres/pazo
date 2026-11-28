/* eslint-disable @typescript-eslint/no-explicit-any */

declare global {
  var currentAccess: ReturnType<
    typeof import('../account/onboarding').publicWorkspaceAccess
  > | null;
  const loadOnboarding: (options?: { background?: boolean }) => Promise<boolean>;
  const loadAgendaBlocks: () => Promise<void>;
  const applyCommercialLocks: () => void;

  interface HTMLElement {
    value?: any;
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
    hidden?: boolean;
    options?: any;
    elements?: any;
    files?: any;
    min?: any;
    style?: any;
    append?: (...nodes: any[]) => void;
  }

  interface Element {
    currentTime?: number;
    duration?: number;
    value?: any;
    checked?: boolean;
    disabled?: boolean;
    dataset?: any;
    focus?: (options?: any) => void;
    open?: boolean;
    hidden?: boolean;
    style?: any;
    append?: (...nodes: any[]) => void;
  }

  interface EventTarget {
    closest?: (selector: string) => any;
    matches?: (selector: string) => boolean;
    classList?: any;
    nextElementSibling?: any;
    value?: any;
  }

  interface Response {
    json(): Promise<any>;
  }

  interface Window {
    pazoState?: Record<string, any>;
    pazoData?: Record<string, any> & {
      escapeHtml: (value: unknown) => string;
      ruleObjectiveSummary?: (
        key: import('../rules/contract').AttendanceObjective,
        teamStructure?: import('../shared/types').BusinessTeamStructure | null,
      ) => string;
      workspaceSettingsMissing?: (
        cfg: import('../shared/types').BotConfig | null | undefined,
        modules?: { health?: boolean },
      ) => string[];
    };
    pazoUI?: any;
    __PAZO_CONTEXT__?: {
      workspaceSlug?: string;
      userSlug?: string;
      userName?: string;
      portal?: import('../shared/types').PortalContextSummary;
    };
    FB?: any;
    fbAsyncInit?: () => void;
    Stripe?: any;
    showToast?: (message: string, type?: string) => void;
    escapeHtml?: (value: unknown) => string;
    updateChatComposer?: () => void;
    openChannelChat?: (
      channel: import('../channels/channels').SupportedChannel,
      conversationId?: string,
    ) => Promise<void>;
    loadRuleChannels?: () => Promise<void>;
    hasPendingRule?: (channel: import('../channels/channels').SupportedChannel) => boolean;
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
      returnChannel?: import('../channels/channels').SupportedChannel;
    }) => void | Promise<void>;
    loadInstagramStatus?: () => Promise<void>;
    selectNavigationTab?: (tab: string, ...rest: any[]) => void | Promise<void>;
    currentUser?: any;
    currentConfig?: any;
    currentTenant?: any;
    currentWorkspaces?: any[];
    currentWorkspace?: any;
    activeConversationId?: string | null;
    activeChannel?: import('../channels/channels').SupportedChannel;
    readonly channelRevision?: number;
    activePhone?: string | null;
    conversations?: any[];
    appointments?: any[];
    professionals?: any[];
    loadClinicConfig?: () => Promise<void>;
    updateTrainingValidationHighlights?: () => void;
    loadClinicSettingsView?: () => Promise<void>;
    loadWorkspaceSettingsView?: () => Promise<void>;
    loadTrackingView?: () => Promise<void>;
    loadOverviewView?: () => Promise<void>;
    loadTeamView?: () => Promise<void>;
    closeTeamEditMemberModal?: () => void;
    loadCrmView?: () => Promise<void>;
    loadFollowupView?: () => Promise<void>;
    openCrmChat?: (
      id: string,
      channel?: import('../channels/channels').SupportedChannel,
    ) => Promise<void>;
    syncChatTrackingView?: () => void;
    leaveAttendancePage?: () => void;
    refreshAttendanceControls?: () => void;
    selectAttendanceChannel?: (channel: import('../channels/channels').SupportedChannel) => void;
    refreshAttendanceSimulation?: () => void;
    pauseAttendanceSimulation?: () => void;
    loadAppointments?: () => Promise<void>;
    loadProfessionals?: () => Promise<void>;
    openProfessionalsModal?: (options: {
      opener: HTMLElement;
      onCreated?: (professionalId: number) => Promise<void>;
      professionalId?: number;
    }) => void;
    closeProfessionalsModal?: (restoreFocus?: boolean) => void;
    loadOnboarding?: (opts?: any) => Promise<boolean>;
    loadBilling?: (opts?: any) => Promise<void>;
    isSoloWorkspace?: () => boolean;
    workspaceTeamStructure?: () => import('../shared/types').BusinessTeamStructure | null;
    syncSettingsWarningBadge?: () => void;
    syncAdaptiveTeamCopy?: () => void;
    [key: string]: any;
  }

  const workspaceDisplayName: (name?: string | null) => string;
  const escapeHtml: (value: unknown) => string;
  const formatWorkspaceDate: (dateStr?: string | null) => string;
  const openModal: (id: string) => void;
  const closeModal: (id: string) => void;
  const formatDate: (dateStr?: string | null) => string;
  const getMissingListFromConfig: (cfg?: any) => string[];
  const isCrucialTrainingComplete: (
    channel?: import('../channels/channels').SupportedChannel,
  ) => boolean;
  const goToTrainingAndHighlightMissing: () => void;
  const formatAudioSeconds: (secs: any) => string;
  const updateAiStatusUI: () => void;
  const renderConversationList: () => void;
  const selectChat: (phone: string) => void;
  const loadConversations: (arg?: any) => Promise<void>;
  const loadClinicConfig: () => Promise<void>;
  const saveAttendanceBaseConfig: () => Promise<void>;
  const updateTrainingValidationHighlights: () => void;
  const loadClinicSettingsView: () => Promise<void>;
  const loadWorkspaceSettingsView: () => Promise<void>;
  const updateCrucialTrainingLockUI: () => void;
  const loadActiveMessages: () => Promise<void>;

  let currentTenant: any;
  let currentWorkspaces: any[];
  let currentWorkspace: any;
  let clinicWhatsappState: any;
  let FB: any;
}

export {};
