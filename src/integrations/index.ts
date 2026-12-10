// Fronteira pública das integrações com serviços de fora (ADR 0004). Os adaptadores só falam
// com o serviço; quem decide e grava é o domínio dono do dado, ligado por `src/app/`.

export {
  deleteGoogleEvent,
  type GoogleBusyItem,
  type GoogleEventInput,
  googleEventId,
  listGoogleBusy,
  upsertGoogleEvent,
} from './google-calendar-api';
export {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_CALENDAR_SCOPES,
  googleCalendarOAuthAdapter,
} from './google-calendar-oauth';
export {
  type CalendarEventRow,
  calendarEventConnections,
  deleteCalendarEvent,
  findCalendarEvent,
  saveCalendarEvent,
} from './integration-calendar-events-repo';
export {
  disconnectIntegrationConnection,
  IntegrationReconnectError,
  integrationAccessToken,
  TOKEN_RENEW_MARGIN_MS,
} from './integration-connections';
export type { IntegrationConnectionRow } from './integration-connections-repo';
export {
  connectionsForExternalAccount,
  findIntegrationConnection,
  getIntegrationConnection,
  listIntegrationConnections,
  markIntegrationNeedsReconnect,
  saveIntegrationSettings,
  touchIntegrationConnection,
} from './integration-connections-repo';
export { hmacSha256Hex, verifyHmacSha256Hex } from './integration-crypto';
export type { IntegrationEventRow } from './integration-events-repo';
export { purgeFinishedIntegrationEvents } from './integration-events-repo';
export type {
  FetchLike,
  IntegrationHttpRuntime,
  IntegrationRequest,
  IntegrationResponse,
} from './integration-http';
export { IntegrationHttpError, integrationFetch } from './integration-http';
export type { IntegrationJobRow } from './integration-jobs-repo';
export { purgeFinishedIntegrationJobs } from './integration-jobs-repo';
export type { OAuthCallbackOutcome } from './integration-oauth';
export {
  consumeOAuthState,
  createOAuthState,
  findPendingIntegrationOAuth,
  finishIntegrationOAuth,
  integrationCallbackUrl,
  integrationReturnUrl,
  OAUTH_STATE_TTL_MS,
  receiveIntegrationOAuthCallback,
  safeReturnPath,
  startIntegrationOAuth,
} from './integration-oauth';
export {
  deleteTenantOAuthStatesStatement,
  purgeExpiredOAuthStates,
} from './integration-oauth-states-repo';
export type {
  IntegrationEnv,
  IntegrationRuntime,
  OAuthAccount,
  OAuthProviderAdapter,
  OAuthRefreshResult,
  OAuthTokens,
} from './integration-provider';
export { integrationRuntime, OAuthConnectRefused } from './integration-provider';
export { configuredOAuthAdapter } from './integration-providers';
export type {
  IntegrationEventHandler,
  IntegrationJobHandler,
  IntegrationWorkOutcome,
} from './integration-work';
export {
  INTEGRATION_MAX_ATTEMPTS,
  INTEGRATION_RETRY_DELAYS_MS,
  integrationErrorCode,
  processDueIntegrationEvents,
  processDueIntegrationJobs,
  processIntegrationEvent,
  processIntegrationJob,
  recordIntegrationEvent,
  requestIntegrationJob,
} from './integration-work';
export type {
  ConnectionStatus,
  IntegrationConnectInput,
  IntegrationConnectResult,
  IntegrationDisconnectInput,
  IntegrationPerson,
  IntegrationProvider,
  MercadoPagoSettingsInput,
  OAuthIntegrationProvider,
  OAuthStateProvider,
  WorkspaceIntegration,
} from './integrations-contract';
export {
  CONNECTION_STATUSES,
  INTEGRATION_CONNECT_RESULTS,
  INTEGRATION_PROVIDERS,
  integrationConnectBody,
  integrationDisconnectBody,
  isIntegrationProvider,
  isOAuthIntegrationProvider,
  mercadoPagoNoticeBody,
  mercadoPagoSettingsBody,
  OAUTH_INTEGRATION_PROVIDERS,
  providerAllowsPerson,
} from './integrations-contract';
export { mercadoPagoOAuthAdapter } from './mercadopago-oauth';
export {
  createMercadoPagoLink,
  createMercadoPagoPix,
  getMercadoPagoPayment,
  type MercadoPagoCategory,
  type MercadoPagoLink,
  type MercadoPagoLinkInput,
  type MercadoPagoOrderDetails,
  type MercadoPagoPayment,
  type MercadoPagoPaymentState,
  type MercadoPagoPix,
  type MercadoPagoPixInput,
  MP_PIX_MINUTES,
  mercadoPagoStatementDescriptor,
} from './mercadopago-payments';
export {
  type MercadoPagoNotice,
  MP_SIGNATURE_MAX_AGE_MS,
  parseMercadoPagoNotice,
  verifyMercadoPagoSignature,
} from './mercadopago-webhook';
