/* eslint-disable @typescript-eslint/no-explicit-any */

declare global {
  var currentAccess: ReturnType<typeof import('../onboarding').publicWorkspaceAccess> | null;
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
    pazoData?: Record<string, any>;
    pazoUI?: any;
    __PAZO_CONTEXT__?: {
      workspaceSlug?: string;
      userSlug?: string;
    };
    FB?: any;
    fbAsyncInit?: () => void;
    Paddle?: any;
    showToast?: (message: string, type?: string) => void;
    escapeHtml?: (str: string | null | undefined) => string;
    updateChatComposer?: () => void;
    openChannelChat?: (channel: import('../channels').SupportedChannel, conversationId?: string) => Promise<void>;
    loadFunnelChannels?: (channel?: import('../channels').SupportedChannel, selection?: string, reload?: boolean) => Promise<void>;
    hasPendingFunnel?: (channel: import('../channels').SupportedChannel) => boolean;
    refreshFunnelOptions?: (funnels: import('../funnel-contract').ListedFunnel[]) => void;
    loadFunnelsView?: (options?: { funnelId?: string; createFunnel?: boolean; returnChannel?: import('../channels').SupportedChannel }) => void | Promise<void>;
    loadInstagramStatus?: () => Promise<void>;
    selectNavigationTab?: (tab: string, ...rest: any[]) => void | Promise<void>;
    currentUser?: any;
    currentConfig?: any;
    currentTenant?: any;
    currentWorkspaces?: any[];
    currentWorkspace?: any;
    activeConversationId?: string | null;
    activeChannel?: import('../channels').SupportedChannel;
    readonly channelRevision?: number;
    activePhone?: string | null;
    selectedAgendaProfId?: string;
    conversations?: any[];
    appointments?: any[];
    professionals?: any[];
    loadClinicConfig?: () => Promise<void>;
    updateTrainingValidationHighlights?: () => void;
    loadClinicSettingsView?: () => Promise<void>;
    loadWorkspaceSettingsView?: () => Promise<void>;
    loadTrackingView?: () => Promise<void>;
    loadOverviewView?: () => Promise<void>;
    loadReportsView?: () => Promise<void>;
    loadCrmView?: () => Promise<void>;
    loadFollowupView?: () => Promise<void>;
    openCrmChat?: (id:string, channel?: import('../channels').SupportedChannel) => Promise<void>;
    syncChatTrackingView?: () => void;
    initSupportView?: () => void;
    attendanceSimulationProgress?: (channel: import('../channels').SupportedChannel) => 'pending' | 'tested' | 'skipped';
    prepareAttendanceSimulation?: (example: string) => void;
    skipAttendanceSimulation?: () => void;
    refreshAttendanceJourney?: () => void;
    correctAttendanceSimulationSetup?: () => void;
    closeAttendanceReview?: () => void;
    openAttendanceSimulation?: (channel: import('../channels').SupportedChannel) => Promise<void>;
    syncAttendanceSimulation?: (channel: import('../channels').SupportedChannel, ready: boolean, manage: boolean, workspace: string, revisions?: Partial<Record<import('../channels').SupportedChannel, string>>) => void;
    pauseAttendanceSimulation?: () => void;
    loadAppointments?: () => Promise<void>;
    loadProfessionals?: () => Promise<void>;
    loadOnboarding?: (opts?: any) => Promise<boolean>;
    loadBilling?: (opts?: any) => Promise<void>;
    [key: string]: any;
  }

  const workspaceDisplayName: (name?: string | null) => string;
  const formatWorkspaceDate: (dateStr?: string | null) => string;
  const loadAccountWorkspaces: () => Promise<void>;
  const loadAccountInvites: () => Promise<void>;
  const loadClinicProfile: () => Promise<void>;
  const openModal: (id: string) => void;
  const closeModal: (id: string) => void;
  const formatDate: (dateStr?: string | null) => string;
  const getMissingListFromConfig: (cfg?: any) => string[];
  const isCrucialTrainingComplete: (channel?: import('../channels').SupportedChannel) => boolean;
  const goToTrainingAndHighlightMissing: () => void;
  const formatAudioSeconds: (secs: any) => string;
  const updateAiStatusUI: () => void;
  const renderConversationList: () => void;
  const selectChat: (phone: string) => void;
  const loadConversations: (arg?: any) => Promise<void>;
  const loadClinicConfig: () => Promise<void>;
  const saveOffersConfig: () => Promise<void>;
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
