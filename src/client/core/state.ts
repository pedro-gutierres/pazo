import { batch, type ReadonlySignal, signal } from '@preact/signals';

import type { ClientBusinessConfig, ClientConversationSummary } from '../types';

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

// Conversa aberta em Conversas e marcadores do polling.
export const conversations = signal<ClientConversationSummary[]>([]);
export const activeConversationId = signal<string | null>(null);
export const activePhone = signal<string | null>(null);
export const activeAiPaused = signal(false);
/** Maior id de mensagem já visto em qualquer conversa do canal. */
export const highestKnownMsgId = signal(0);
/** Maior id de mensagem já exibido na conversa aberta. */
export const highestActiveMsgId = signal(0);

/** Configuração do negócio aberto; `null` até a primeira carga. */
export const currentConfig = signal<ClientBusinessConfig | null>(null);

// ESTADO GLOBAL
export const coreState = {
  appointments: [],
  professionals: [],
  currentUser: null,
};

// Explicit bridge while the remaining dashboard pages migrate to modules.
window.pazoState = {
  get conversations() {
    return conversations.value;
  },
  set conversations(v) {
    conversations.value = v;
  },
  get activePhone() {
    return activePhone.value;
  },
  set activePhone(v) {
    activePhone.value = v;
  },
  get activeConversationId() {
    return activeConversationId.value;
  },
  set activeConversationId(v) {
    activeConversationId.value = v;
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
    return activeAiPaused.value;
  },
  set activeAiPaused(v) {
    activeAiPaused.value = v;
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
    return currentConfig.value;
  },
  set currentConfig(v) {
    currentConfig.value = v;
  },
  get currentUser() {
    return coreState.currentUser;
  },
  set currentUser(v) {
    coreState.currentUser = v;
  },
  get highestKnownMsgId() {
    return highestKnownMsgId.value;
  },
  set highestKnownMsgId(v) {
    highestKnownMsgId.value = v;
  },
  get highestActiveMsgId() {
    return highestActiveMsgId.value;
  },
  set highestActiveMsgId(v) {
    highestActiveMsgId.value = v;
  },
};

// Otimização de polling
