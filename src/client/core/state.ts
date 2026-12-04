import { batch, type ReadonlySignal, signal } from '@preact/signals';

export type ChatChannel = import('../../channels/core/channels').SupportedChannel;

/** Canal aberto em Conversas. Troque só por `setActiveChannel`, que avança `channelRevision`. */
const channel = signal<ChatChannel>('whatsapp');
export const activeChannel: ReadonlySignal<ChatChannel> = channel;
const revision = signal(0);
/** Muda a cada troca de canal: respostas pedidas antes da troca são descartadas. */
export const channelRevision: ReadonlySignal<number> = revision;

export function setActiveChannel(next: ChatChannel) {
  if (next === channel.value) return;
  batch(() => {
    revision.value++;
    channel.value = next;
  });
}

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
    return activeChannel.value;
  },
  set activeChannel(v: ChatChannel) {
    setActiveChannel(v);
  },
  get channelRevision() {
    return channelRevision.value;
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
