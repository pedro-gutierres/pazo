export type ChatChannel = import('../../channels/core/channels').SupportedChannel;

// ESTADO GLOBAL
export const coreState = {
  conversations: [],
  activePhone: null,
  activeConversationId: null,
  activeAiPaused: false,
  appointments: [],
  professionals: [],
  currentConfig: null,
  currentUser: null,
  highestKnownMsgId: 0,
  highestActiveMsgId: 0,
};
export let activeChannel: ChatChannel = 'whatsapp';
export let channelRevision = 0;

// Explicit bridge while the remaining dashboard pages migrate to modules.
window.pazoState = {
  get conversations() {
    return coreState.conversations;
  },
  set conversations(v) {
    coreState.conversations = v;
  },
  get activePhone() {
    return coreState.activePhone;
  },
  set activePhone(v) {
    coreState.activePhone = v;
  },
  get activeConversationId() {
    return coreState.activeConversationId;
  },
  set activeConversationId(v) {
    coreState.activeConversationId = v;
  },
  get activeChannel() {
    return activeChannel;
  },
  set activeChannel(v: ChatChannel) {
    if (v !== activeChannel) channelRevision++;
    activeChannel = v;
  },
  get channelRevision() {
    return channelRevision;
  },
  get activeAiPaused() {
    return coreState.activeAiPaused;
  },
  set activeAiPaused(v) {
    coreState.activeAiPaused = v;
  },
  get appointments() {
    return coreState.appointments;
  },
  set appointments(v) {
    coreState.appointments = v;
  },
  get professionals() {
    return coreState.professionals;
  },
  set professionals(v) {
    coreState.professionals = v;
  },
  get currentConfig() {
    return coreState.currentConfig;
  },
  set currentConfig(v) {
    coreState.currentConfig = v;
  },
  get currentUser() {
    return coreState.currentUser;
  },
  set currentUser(v) {
    coreState.currentUser = v;
  },
  get highestKnownMsgId() {
    return coreState.highestKnownMsgId;
  },
  set highestKnownMsgId(v) {
    coreState.highestKnownMsgId = v;
  },
  get highestActiveMsgId() {
    return coreState.highestActiveMsgId;
  },
  set highestActiveMsgId(v) {
    coreState.highestActiveMsgId = v;
  },
};

// Otimização de polling
