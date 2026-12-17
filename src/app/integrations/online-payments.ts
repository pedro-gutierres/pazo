// Pagamento online pelo Mercado Pago: a porta que as ferramentas da IA usam para mandar um link,
// o tratamento do aviso de pagamento (relido no serviço e conferido) e o vencimento dos links.
// O adaptador só fala com o serviço; quem grava é `payments` e o dono do assunto.
import { resolveBaseDomain } from '../../account';
import { sendBusinessNotice } from '../../channels';
import { getContactById } from '../../contacts';
import {
  configuredOAuthAdapter,
  connectionsForExternalAccount,
  createMercadoPagoLink,
  createMercadoPagoPix,
  findIntegrationConnection,
  getIntegrationConnection,
  getMercadoPagoPayment,
  type IntegrationConnectionRow,
  type IntegrationEventHandler,
  type IntegrationRuntime,
  integrationAccessToken,
  integrationErrorCode,
  integrationRuntime,
  type MercadoPagoCategory,
  type MercadoPagoOrderDetails,
  type MercadoPagoSettingsInput,
  MP_PIX_MINUTES,
  mercadoPagoOAuthAdapter,
  mercadoPagoStatementDescriptor,
  touchIntegrationConnection,
} from '../../integrations';
import {
  attachProviderLink,
  attachProviderPix,
  createPendingCharge,
  expireDueProviderCharges,
  openSubjectCharge,
  type PaymentLinkInput,
  type ProviderChargeRow,
  providerChargeById,
  settleProviderCharge,
} from '../../payments';
import { AppError } from '../../shared/errors';
import { logError, logWarn } from '../../shared/log';
import {
  type OnlinePaymentLink,
  type OnlinePaymentPix,
  type OnlinePaymentPixRequest,
  type OnlinePaymentPort,
  type OnlinePaymentRequest,
  type OnlinePaymentSubject,
  paymentValidityLabel,
} from '../../shared/online-payment-contract';
import { formatBrlCents } from '../../shared/orders-contract';
import type { Env, Tenant } from '../../shared/types';
import { settleChargeSubject } from './payments-settlement';
import { getTenantById } from '../workspace/tenant-repo';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';

/** Ajustes do cartão do Mercado Pago em Configurações: parcelas do checkout (Orçamentos e Agenda). */
export type MercadoPagoSettings = MercadoPagoSettingsInput;

export const MP_DEFAULT_SETTINGS: MercadoPagoSettings = { max_installments: 1 };
const DEPOSIT_MINUTES = 24 * 60;
/** Um link ou Pix reaproveitado precisa valer pelo menos isso para o cliente ainda conseguir pagar. */
const REUSE_MARGIN_MS = 5 * 60_000;

export function readMercadoPagoSettings(json: string | null | undefined): MercadoPagoSettings {
  let raw: Partial<MercadoPagoSettings> = {};
  try {
    raw = JSON.parse(json || '{}') as Partial<MercadoPagoSettings>;
  } catch {
    raw = {};
  }
  const installments = Number(raw.max_installments);
  return {
    max_installments:
      Number.isInteger(installments) && installments >= 1 && installments <= 12
        ? installments
        : MP_DEFAULT_SETTINGS.max_installments,
  };
}

/** O pedido vale o tempo do Pix (30 min); sinal e orçamento valem 24 h. */
function validityMinutes(subject: OnlinePaymentSubject) {
  return subject === 'order' ? MP_PIX_MINUTES : DEPOSIT_MINUTES;
}

async function connectedMercadoPago(env: Env, tenantId: string) {
  if (!configuredOAuthAdapter(env, 'mercadopago')) return null;
  const connection = await findIntegrationConnection(env.DB, tenantId, 'mercadopago', null);
  return connection?.status === 'connected' ? connection : null;
}

function reusablePix(
  charge: ProviderChargeRow,
  input: OnlinePaymentRequest,
  now: number,
): OnlinePaymentPix | null {
  if (charge.provider_kind !== 'pix' || !charge.provider_code || !charge.expires_at) return null;
  if (charge.amount_cents !== input.amountCents) return null;
  const expiresAt = Date.parse(charge.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt - now < REUSE_MARGIN_MS) return null;
  return {
    code: charge.provider_code,
    amountCents: input.amountCents,
    expiresAt: charge.expires_at,
    validFor: paymentValidityLabel(MP_PIX_MINUTES),
  };
}

function reusableLink(
  charge: ProviderChargeRow,
  input: OnlinePaymentRequest,
  now: number,
  minutes: number,
): OnlinePaymentLink | null {
  if (
    charge.provider_kind !== 'link' ||
    !charge.provider_url ||
    !charge.expires_at ||
    charge.amount_cents !== input.amountCents
  )
    return null;
  const expiresAt = Date.parse(charge.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt - now < REUSE_MARGIN_MS) return null;
  return {
    url: charge.provider_url,
    amountCents: input.amountCents,
    expiresAt: charge.expires_at,
    validFor: paymentValidityLabel(minutes),
  };
}

/** Categoria do item no Mercado Pago: pedido é mercadoria; orçamento e horário, serviço. */
export function mercadoPagoCategory(subjectType: OnlinePaymentSubject): MercadoPagoCategory {
  return subjectType === 'order' ? 'others' : 'services';
}

/** `AAAA-MM-DD HH:MM:SS` do D1 (UTC) em ISO-8601; `null` se não der para ler. */
function isoFromDb(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(`${value.trim().replace(' ', 'T')}Z`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** Itens, categoria, cadastro do comprador e plataforma: o que ajuda o Mercado Pago a aprovar. */
async function orderDetails(
  runtime: IntegrationRuntime,
  tenantId: string,
  input: OnlinePaymentRequest,
): Promise<MercadoPagoOrderDetails> {
  const contact = input.contactId
    ? await getContactById(runtime.db, tenantId, input.contactId)
    : null;
  return {
    items: input.items ?? [],
    categoryId: mercadoPagoCategory(input.subjectType),
    registeredAt: isoFromDb(contact?.created_at),
    platformId: runtime.env.MP_PLATFORM_ID?.trim() || null,
  };
}

/** Páginas do Pazo para onde o comprador volta depois de pagar pelo link. */
function paymentReturnUrls(runtime: IntegrationRuntime) {
  const base = `https://${resolveBaseDomain(runtime.env)}/pagamento`;
  return {
    success: `${base}/concluido`,
    failure: `${base}/nao-concluido`,
    pending: `${base}/pendente`,
  };
}

/** Cria (ou reaproveita) a cobrança do assunto e o link no Mercado Pago. */
export async function requestMercadoPagoLink(
  runtime: IntegrationRuntime,
  connection: IntegrationConnectionRow,
  input: OnlinePaymentRequest,
): Promise<OnlinePaymentLink | null> {
  const tenantId = connection.tenant_id;
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) return null;
  const settings = readMercadoPagoSettings(connection.settings_json);
  const minutes = validityMinutes(input.subjectType);
  const now = runtime.now();
  try {
    const open = await openSubjectCharge(runtime.db, tenantId, input.subjectType, input.subjectId);
    // Comprovante mandado e esperando conferência: não abre outro pagamento por cima.
    if (open?.status === 'informed') return null;
    if (open) {
      const reuse = reusableLink(open, input, now, minutes);
      if (reuse) return reuse;
    }
    const chargeId =
      open?.id ??
      (await createPendingCharge(runtime.db, {
        tenantId,
        contactId: input.contactId,
        conversationId: input.conversationId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        subjectName: input.subjectName,
        amountCents: input.amountCents,
      }));
    const token = await integrationAccessToken(runtime, mercadoPagoOAuthAdapter, connection);
    const expiresAt = now + minutes * 60_000;
    const tenant = await getTenantById(runtime.db, tenantId);
    const link = await createMercadoPagoLink(runtime, token, {
      chargeId,
      title: input.subjectName,
      amountCents: input.amountCents,
      expiresAt,
      maxInstallments: settings.max_installments,
      details: await orderDetails(runtime, tenantId, input),
      statementDescriptor: tenant ? mercadoPagoStatementDescriptor(tenant.name) : null,
      returnUrls: paymentReturnUrls(runtime),
    });
    const expiresIso = new Date(expiresAt).toISOString();
    const attached = await attachProviderLink(runtime.db, {
      tenantId,
      chargeId,
      provider: 'mercadopago',
      providerRef: link.orderId,
      url: link.url,
      amountCents: input.amountCents,
      expiresAt: expiresIso,
    });
    if (!attached) return null;
    await touchIntegrationConnection(runtime.db, tenantId, connection.id, now);
    return {
      url: link.url,
      amountCents: input.amountCents,
      expiresAt: expiresIso,
      validFor: paymentValidityLabel(minutes),
    };
  } catch (error) {
    logWarn('ONLINE_PAYMENT_LINK_FAILED', {
      tenant_id: tenantId,
      details: {
        provider: 'mercadopago',
        subject_type: input.subjectType,
        code: integrationErrorCode(error),
      },
    });
    return null;
  }
}

/** Cria (ou reaproveita) a cobrança do pedido e o Pix direto no Mercado Pago. */
export async function requestMercadoPagoPix(
  runtime: IntegrationRuntime,
  connection: IntegrationConnectionRow,
  input: OnlinePaymentPixRequest,
): Promise<OnlinePaymentPix | null> {
  const tenantId = connection.tenant_id;
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) return null;
  const now = runtime.now();
  try {
    const open = await openSubjectCharge(runtime.db, tenantId, input.subjectType, input.subjectId);
    if (open?.status === 'informed') return null;
    if (open) {
      const reuse = reusablePix(open, input, now);
      if (reuse) return reuse;
    }
    const chargeId =
      open?.id ??
      (await createPendingCharge(runtime.db, {
        tenantId,
        contactId: input.contactId,
        conversationId: input.conversationId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        subjectName: input.subjectName,
        amountCents: input.amountCents,
      }));
    const token = await integrationAccessToken(runtime, mercadoPagoOAuthAdapter, connection);
    const expiresAt = now + MP_PIX_MINUTES * 60_000;
    const pix = await createMercadoPagoPix(runtime, token, {
      chargeId,
      title: input.subjectName,
      amountCents: input.amountCents,
      payerEmail: input.payerEmail,
      payerName: input.payerName ?? null,
      expiresAt,
      details: await orderDetails(runtime, tenantId, input),
    });
    const expiresIso = new Date(expiresAt).toISOString();
    const attached = await attachProviderPix(runtime.db, {
      tenantId,
      chargeId,
      provider: 'mercadopago',
      providerRef: pix.orderId,
      code: pix.code,
      amountCents: input.amountCents,
      expiresAt: expiresIso,
    });
    if (!attached) return null;
    await touchIntegrationConnection(runtime.db, tenantId, connection.id, now);
    return {
      code: pix.code,
      amountCents: input.amountCents,
      expiresAt: expiresIso,
      validFor: paymentValidityLabel(MP_PIX_MINUTES),
    };
  } catch (error) {
    logWarn('ONLINE_PAYMENT_PIX_FAILED', {
      tenant_id: tenantId,
      details: {
        provider: 'mercadopago',
        subject_type: input.subjectType,
        code: integrationErrorCode(error),
      },
    });
    return null;
  }
}

/** A porta da produção: só existe com o Mercado Pago configurado e ligado ao negócio. */
export async function resolveOnlinePayment(
  env: Env,
  tenant: Pick<Tenant, 'id'>,
): Promise<OnlinePaymentPort | undefined> {
  const connection = await connectedMercadoPago(env, tenant.id);
  if (!connection) return undefined;
  const runtime = integrationRuntime(env);
  return {
    validityMinutes,
    requestLink: (input) => requestMercadoPagoLink(runtime, connection, input),
    requestPix: (input) => requestMercadoPagoPix(runtime, connection, input),
  };
}

export const SIMULATED_PAYMENT_URL = 'https://www.mercadopago.com.br/exemplo-de-link-de-pagamento';
/** Copia e cola de exemplo do simulador (não paga nada). */
export const SIMULATED_PIX_CODE =
  '00020126360014br.gov.bcb.pix0114exemplo-do-pazo5204000053039865802BR5913PAZO SIMULADO6009SAO PAULO62070503***6304ABCD';

/** No simulador o link é de mentira: nada é criado no Mercado Pago nem gravado. */
export async function simulatedOnlinePayment(
  env: Env,
  tenant: Pick<Tenant, 'id'>,
): Promise<OnlinePaymentPort | undefined> {
  const connection = await connectedMercadoPago(env, tenant.id);
  if (!connection) return undefined;
  return {
    validityMinutes,
    requestLink: async (input) => {
      const minutes = validityMinutes(input.subjectType);
      return {
        url: SIMULATED_PAYMENT_URL,
        amountCents: input.amountCents,
        expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
        validFor: paymentValidityLabel(minutes),
      };
    },
    requestPix: async (input) => ({
      code: SIMULATED_PIX_CODE,
      amountCents: input.amountCents,
      expiresAt: new Date(Date.now() + MP_PIX_MINUTES * 60_000).toISOString(),
      validFor: paymentValidityLabel(MP_PIX_MINUTES),
    }),
  };
}

function paidNotice(charge: ProviderChargeRow, cents: number) {
  const value = formatBrlCents(cents);
  if (charge.subject_type === 'order')
    return `Pagamento de ${value} recebido ✅ ${charge.subject_name} confirmado e já foi para o preparo.`;
  if (charge.subject_type === 'appointment')
    return `Pagamento de ${value} recebido ✅ Seu horário está garantido.`;
  return `Pagamento de ${value} recebido ✅ Obrigado!`;
}

export function expiredNotice(charge: ProviderChargeRow) {
  if (charge.subject_type === 'order' && charge.provider_kind === 'pix')
    return `O Pix venceu e o ${charge.subject_name.toLowerCase()} foi cancelado. Se ainda quiser, é só me chamar que eu monto de novo.`;
  if (charge.subject_type === 'order')
    return `O link de pagamento venceu e o ${charge.subject_name.toLowerCase()} foi cancelado. Se ainda quiser, é só me chamar que eu monto de novo.`;
  if (charge.subject_type === 'appointment')
    return 'O link de pagamento venceu e o horário foi liberado. Se ainda quiser, é só me chamar que eu vejo outro horário.';
  return 'O link do sinal venceu. Quando quiser fechar, é só me chamar que eu mando outro.';
}

/** Avisa o cliente na conversa; fora da janela de 24 h o aviso não sai (e tudo bem). */
async function noticeCustomer(env: Env, charge: ProviderChargeRow, text: string) {
  if (!charge.conversation_id) return;
  try {
    await sendBusinessNotice(env, charge.tenant_id, charge.conversation_id, text);
  } catch (error) {
    logError('ONLINE_PAYMENT_NOTICE_FAILED', {
      tenant_id: charge.tenant_id,
      error,
    });
  }
}

/**
 * A mesma conta de vendedor pode estar ligada a mais de um negócio, e o aviso chega pela conta,
 * não pelo negócio. Lê a order com a ligação do aviso e, se ela for recusada (acesso vencido ou
 * de outra aplicação), tenta as outras ligações ativas da mesma conta.
 */
async function readOrderFromAnyLink(
  env: Env,
  runtime: IntegrationRuntime,
  first: IntegrationConnectionRow,
  orderId: string,
) {
  const others = await connectionsForExternalAccount(
    env.DB,
    'mercadopago',
    first.external_account_id ?? '',
  );
  let failure: unknown = null;
  for (const link of [first, ...others.filter((other) => other.id !== first.id)]) {
    try {
      const token = await integrationAccessToken(runtime, mercadoPagoOAuthAdapter, link);
      return await getMercadoPagoPayment(runtime, token, orderId);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/**
 * Aviso de order do Mercado Pago. O aviso nunca é tomado como verdade: a order é relida com o
 * token do vendedor e só confirma quando a cobrança é deste vendedor, o valor pago bate, a moeda
 * é real e a order está paga. Qualquer divergência encerra sem confirmar nada.
 */
export function mercadoPagoOrderHandler(env: Env): IntegrationEventHandler {
  return async (event) => {
    if (!event.tenant_id || !event.connection_id || !event.resource_id)
      return { status: 'ignored', code: 'NO_CONNECTION' };
    const connection = await getIntegrationConnection(env.DB, event.tenant_id, event.connection_id);
    if (connection?.status !== 'connected') return { status: 'ignored', code: 'NO_CONNECTION' };
    const runtime = integrationRuntime(env);
    const payment = await readOrderFromAnyLink(env, runtime, connection, event.resource_id);
    if (payment.state === 'pending' || payment.state === 'refused') return { status: 'done' };
    const charge = payment.chargeRef ? await providerChargeById(env.DB, payment.chargeRef) : null;
    if (!charge) return { status: 'ignored', code: 'CHARGE_NOT_FOUND' };
    const owner = await findIntegrationConnection(env.DB, charge.tenant_id, 'mercadopago', null);
    const log = {
      tenant_id: charge.tenant_id,
      details: { charge_id: charge.id },
    };
    if (
      owner?.status !== 'connected' ||
      owner.external_account_id !== connection.external_account_id ||
      (payment.collectorId !== null && payment.collectorId !== connection.external_account_id)
    ) {
      logWarn('ONLINE_PAYMENT_OTHER_ACCOUNT', log);
      return { status: 'ignored', code: 'CHARGE_OTHER_ACCOUNT' };
    }
    if (payment.state === 'reversed') {
      logWarn('ONLINE_PAYMENT_REVERSED', log);
      return { status: 'ignored', code: 'PAYMENT_REVERSED' };
    }
    if (
      payment.currency !== 'BRL' ||
      payment.amountCents === null ||
      payment.amountCents !== charge.amount_cents
    ) {
      logWarn('ONLINE_PAYMENT_AMOUNT_MISMATCH', log);
      return { status: 'ignored', code: 'AMOUNT_MISMATCH' };
    }
    if (charge.status === 'confirmed') return { status: 'done' };
    if (charge.status === 'expired' || charge.status === 'discarded') {
      logError('ONLINE_PAYMENT_AFTER_CLOSE', log);
      return { status: 'ignored', code: 'CHARGE_CLOSED' };
    }
    const settled = await settleProviderCharge(env.DB, charge, {
      paymentRef: `mp:${payment.paymentRef}`,
      amountCents: payment.amountCents,
    });
    if (!settled) return { status: 'done' };
    await settleChargeSubject(
      env.DB,
      charge.tenant_id,
      charge.subject_type,
      charge.subject_id,
      'paid',
    );
    await touchIntegrationConnection(env.DB, charge.tenant_id, owner.id, runtime.now());
    await noticeCustomer(env, charge, paidNotice(charge, payment.amountCents));
    return { status: 'done' };
  };
}

/** Cron de minuto: links vencidos (com folga de 2 minutos) cancelam o que esperava pagamento. */
export async function expireOnlinePayments(env: Env, now = Date.now()) {
  const expired = await expireDueProviderCharges(env.DB, new Date(now - 2 * 60_000).toISOString());
  for (const charge of expired) {
    const changed = await settleChargeSubject(
      env.DB,
      charge.tenant_id,
      charge.subject_type,
      charge.subject_id,
      'expired',
    );
    if (changed || charge.subject_type === 'quote')
      await noticeCustomer(env, charge, expiredNotice(charge));
  }
  return { expired: expired.length };
}

/**
 * Botão "Mandar link" do painel: cria (ou reaproveita) o link do pedido ou do sinal e manda na
 * conversa. Fora da janela de 24 h a mensagem não sai; o link volta para o dono mandar.
 */
export async function sendPaymentLink(
  env: Env,
  tenantId: string,
  input: PaymentLinkInput,
): Promise<{ url: string; sent: boolean }> {
  const connection = await connectedMercadoPago(env, tenantId);
  if (!connection)
    throw new AppError(
      409,
      'INTEGRATION_NOT_CONNECTED',
      'Conecte o Mercado Pago em Configurações.',
    );
  const operations = input.subject_type === 'order' ? ordersOperations : quotesOperations;
  const subject = await operations.paymentSubject(env.DB, tenantId, input.subject_id);
  if (!subject)
    throw new AppError(409, 'NOTHING_TO_CHARGE', 'Esse já está pago ou não tem valor para cobrar.');
  const link = await requestMercadoPagoLink(integrationRuntime(env), connection, {
    subjectType: input.subject_type,
    subjectId: input.subject_id,
    ...subject,
  });
  if (!link)
    throw new AppError(502, 'PAYMENT_LINK_FAILED', 'O Mercado Pago não respondeu. Tente de novo.');
  if (!subject.conversationId) return { url: link.url, sent: false };
  const text = `Para pagar ${subject.subjectName.toLowerCase()} (${formatBrlCents(link.amountCents)}), use este link. Vale ${link.validFor} e aceita Pix e cartão: ${link.url}`;
  const result = await sendBusinessNotice(env, tenantId, subject.conversationId, text);
  return { url: link.url, sent: result.sent };
}
