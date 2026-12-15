// Barrel público — importadores fora de src/channels/ usam este arquivo.
// Arquivos dentro de src/channels/{core,whatsapp,instagram}/ usam caminhos relativos diretos.
export { whatsAppReviewDemo, sendWhatsAppReviewDemo } from './whatsapp/whatsapp-review-demo';

export type { SupportedChannel } from '../shared/types';
export {
  isSupportedChannel,
  channelCapabilities,
  parseRequiredChannel,
  type ChannelCapabilities,
} from './core/channel-registry';

export { accountChannelConfig, validateChannelPatch, validateConfigPatch } from './core/config';
export {
  channelSettingsJsonSql,
  ConfigChangedError,
  getAccountChannelSettings,
  parseChannelSettings,
  patchAccountChannelSettings,
} from './core/channel-settings-repo';

export {
  disconnectWhatsApp,
  findWhatsAppAccountByPhone,
  listConnectedWhatsAppAccounts,
  loadWhatsAppAccount,
  loadWhatsAppAccountById,
  parseWhatsAppAccount,
  whatsappAccountJsonSql,
} from './whatsapp/whatsapp-accounts-repo';

export {
  ensureChannelAccount,
  ensureConversation,
  ensureWhatsAppConversation,
  ensureInstagramConversation,
  conversationForTenant,
  visibleConversationForTenant,
  conversationOnConnectedAccountSql,
  claimChannelInbound,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  channelReplyStates,
  setChannelAiPaused,
  setReturningCustomer,
  channelAccountExternalId,
  saveHumanChannelOutbound,
  lastInstagramInboundMs,
  type ChannelConversation,
  type StoredMedia,
} from './core/channel-conversations-repo';

export {
  resolveInboundConnection,
  loadConnection,
  loadConversationConnection,
  listConnectionSummaries,
  type ResolvedChannelConnection,
  type ConnectionSummary,
} from './core/connection';
export {
  channelAccountIdParam,
  connectionChannelQuery,
  type ManagedConnectionBinding,
} from './core/connection-contract';

export {
  whatsappConversation,
  getMessageMediaForTenant,
  getInstagramAttachmentForTenant,
  saveOutbound,
  outboundMessageStatement,
} from './core/conversations-repo';

export { sendChannelText } from './core/conversations';

export {
  getChannelSyncPayload,
  searchChannelWhatsAppContacts,
  openWhatsAppConversation,
  listConversationsPage,
  getChannelConversationSummary,
  getConversationMessagesPayload,
  getConversationSyncPayload,
  updateConversationCustomerStatus,
  setConversationAiPauseState,
  sendInstagramConversationMedia,
  sendInstagramConversationText,
  sendChannelConversationText,
  type ChannelConversationAccess,
  type ConversationServiceResult,
} from './core/conversations-service';

export {
  openWhatsAppConversationBody,
  customerStatusBody,
  pauseConversationBody,
  sendConversationMessageBody,
} from './core/conversation-contract';
export { channelConfigPatchBody } from './core/channel-config-contract';

export { resumeUnansweredHandoffs } from './core/ai-auto-resume';
export { processJob, DeferredWhatsAppReply } from './core/pipeline';
export {
  consumeDeadLetters,
  isDeadLetterQueue,
  purgeDeadLetters,
  summarizeDeadLetters,
} from './core/dead-letters';
export { processReply } from './core/delivery';
export { ingestInbound } from './core/inbound';

export {
  currentReply,
  replyHistory,
  replySignature,
  getReplyContext,
  type Delivery,
} from './core/reply-context';

export {
  whatsappTransport,
  instagramTransport,
  type ChannelAdapter,
  type ChannelInboundEnvelope,
} from './core/transport';

// WhatsApp
export {
  verifySignature,
  extractJobs,
  sendText,
  sendAudio,
  downloadWhatsAppMedia,
  fetchWhatsAppMedia,
  whatsappGraphPost,
  arrayBufferToBase64,
  WhatsAppSendError,
  isWhatsAppAccountError,
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  inspectMetaWhatsAppToken,
  registerWhatsAppNumber,
  subscribeAppToWaba,
  wabaHasPhoneNumber,
} from './whatsapp/whatsapp';

export {
  whatsappContactPhone,
  whatsappBsuid,
  whatsappRecipient,
} from './whatsapp/whatsapp-address';

export {
  recordWhatsAppHealth,
  recordWhatsAppFailure,
  observeWhatsAppSend,
} from './whatsapp/whatsapp-health';
export { flushOperationalAlerts } from './core/operational-alerts';

export {
  processWhatsAppSyncRequests,
  whatsappSyncStatus,
  receiveWhatsAppCoexistence,
  processWhatsAppImport,
  markWhatsAppImportExhausted,
  purgeWhatsAppSignupData,
  openWhatsAppContact,
  openWhatsAppPhone,
  searchWhatsAppContacts,
} from './whatsapp/whatsapp-coexistence';

export {
  WhatsAppSignupError,
  whatsappSignupEnabled,
  startWhatsAppSignup,
  pendingWhatsAppSignup,
  finishWhatsAppSignup,
  revealWhatsAppPin,
} from './whatsapp/whatsapp-signup';
export {
  registrationPinBody,
  whatsappDisconnectBody,
  whatsappSignupBody,
  whatsappSignupStartBody,
} from './whatsapp/whatsapp-signup-contract';

export type { MeetingOffer, ReplyRun } from './core/channel-reply-runs-repo';
export {
  lastMeetingOffer,
  claimReply,
  beginReplyPart,
  confirmReplyPart,
  finishReply,
  retryReply,
  releaseCanceledReplyUsage,
  replyKey,
  saveReplyDelivery,
  recordReplyOptOut,
} from './core/channel-reply-runs-repo';
export {
  claimMedia,
  completeMedia,
  pendingReplyImages,
  pendingReplyMessages,
  releaseMedia,
  type InboundRow,
} from './core/inbound-messages-repo';
export { recordWhatsAppInbound } from './whatsapp/whatsapp-inbound-repo';
export { recordInstagramInbound } from './instagram/instagram-inbound-repo';

// Instagram
export {
  instagramGraph,
  instagramGraphFailure,
  instagramGraphGet,
  instagramWindowMs,
  instagramId,
  instagramLinkedPage,
  instagramMediaType,
  instagramMediaUrl,
  instagramMediaLimit,
  splitInstagramText,
  extractInstagramJobs,
  sendInstagramText,
  sendInstagramMedia,
  downloadInstagramMedia,
  loadSignedInstagramMedia,
  hexBytes,
  InstagramSendError,
} from './instagram/instagram';
export type { InstagramLinkedPage } from './instagram/instagram';

export type { InstagramAccount } from './instagram/instagram-accounts-repo';
export {
  instagramAccountById,
  instagramAccountForWorkspace,
  listInstagramAccountsForWorkspace,
  connectedInstagramForConversation,
  connectedInstagramByExternalId,
  instagramConnectionMatches,
  saveInstagramConnection,
  invalidateInstagramCredential,
  disconnectWorkspaceInstagram,
} from './instagram/instagram-accounts-repo';

export {
  InstagramManualError,
  sendInstagramFromChat,
} from './instagram/instagram-outbound';

export { instagramEchoDelaySeconds } from './instagram/instagram-echo';
export { instagramUnsentDelaySeconds } from './instagram/instagram-unsent';
export {
  instagramWebhookStatus,
  instagramConversationStatus,
} from './instagram/instagram-inbox';

export {
  consumeInstagramCallbackOAuthState,
  completeInstagramOAuthCallback,
  startInstagramOAuthConnection,
  getInstagramConnectionState,
  disconnectInstagramConnection,
  type StartInstagramOAuthResult,
} from './instagram/instagram-connect-service';

export {
  BUSINESS_NOTICE_WINDOW_MS,
  conversationLastInboundMs,
  sendBusinessNotice,
  type BusinessNoticeResult,
} from './core/business-notice';
export {
  PAZO_TEMPLATES,
  pazoTemplateReady,
  pazoTemplateText,
  sendPazoTemplate,
  type PazoTemplateName,
} from './whatsapp/whatsapp-templates';
