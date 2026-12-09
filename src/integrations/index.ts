// Fronteira pública das integrações com serviços de fora (ADR 0004). Os adaptadores só falam
// com o serviço; quem decide e grava é o domínio dono do dado, ligado por `src/app/`.
export {
  CONNECTION_STATUSES,
  INTEGRATION_CONNECT_RESULTS,
  INTEGRATION_PROVIDERS,
  OAUTH_INTEGRATION_PROVIDERS,
  integrationConnectBody,
  integrationDisconnectBody,
  isIntegrationProvider,
  isOAuthIntegrationProvider,
  mercadoPagoNoticeBody,
  mercadoPagoSettingsBody,
  providerAllowsPerson,
} from './integrations-contract';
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
  connectionsForExternalAccount,
  findIntegrationConnection,
  getIntegrationConnection,
  listIntegrationConnections,
  saveIntegrationSettings,
  touchIntegrationConnection,
} from './integration-connections-repo';
export type { IntegrationConnectionRow } from './integration-connections-repo';
export {
  disconnectIntegrationConnection,
  integrationAccessToken,
  IntegrationReconnectError,
  TOKEN_RENEW_MARGIN_MS,
} from './integration-connections';
export { hmacSha256Hex, verifyHmacSha256Hex } from './integration-crypto';
export { integrationFetch, IntegrationHttpError } from './integration-http';
export type {
  FetchLike,
  IntegrationHttpRuntime,
  IntegrationRequest,
  IntegrationResponse,
} from './integration-http';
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
export type { OAuthCallbackOutcome } from './integration-oauth';
export {
  deleteTenantOAuthStatesStatement,
  purgeExpiredOAuthStates,
} from './integration-oauth-states-repo';
export { integrationRuntime, OAuthConnectRefused } from './integration-provider';
export type {
  IntegrationEnv,
  IntegrationRuntime,
  OAuthAccount,
  OAuthProviderAdapter,
  OAuthRefreshResult,
  OAuthTokens,
} from './integration-provider';
export { configuredOAuthAdapter } from './integration-providers';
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
  IntegrationEventHandler,
  IntegrationJobHandler,
  IntegrationWorkOutcome,
} from './integration-work';
export type { IntegrationEventRow } from './integration-events-repo';
export type { IntegrationJobRow } from './integration-jobs-repo';
export { purgeFinishedIntegrationEvents } from './integration-events-repo';
export { purgeFinishedIntegrationJobs } from './integration-jobs-repo';
export { mercadoPagoOAuthAdapter } from './mercadopago-oauth';
export {
  createMercadoPagoLink,
  createMercadoPagoPix,
  getMercadoPagoPayment,
  MP_PIX_MINUTES,
  type MercadoPagoLink,
  type MercadoPagoLinkInput,
  type MercadoPagoPix,
  type MercadoPagoPixInput,
  type MercadoPagoPayment,
  type MercadoPagoPaymentState,
} from './mercadopago-payments';
export {
  MP_SIGNATURE_MAX_AGE_MS,
  parseMercadoPagoNotice,
  verifyMercadoPagoSignature,
  type MercadoPagoNotice,
} from './mercadopago-webhook';
export {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_CALENDAR_SCOPES,
  googleCalendarOAuthAdapter,
} from './google-calendar-oauth';
export {
  deleteGoogleEvent,
  googleEventId,
  listGoogleBusy,
  upsertGoogleEvent,
  type GoogleBusyItem,
  type GoogleEventInput,
} from './google-calendar-api';
export {
  calendarEventConnections,
  deleteCalendarEvent,
  findCalendarEvent,
  saveCalendarEvent,
  type CalendarEventRow,
} from './integration-calendar-events-repo';
