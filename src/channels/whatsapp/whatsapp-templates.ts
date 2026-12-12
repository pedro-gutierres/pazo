import { logWarn } from '../../shared/log';
import type { Env } from '../../shared/types';
import { whatsappRecipient } from './whatsapp-address';

// Modelos do próprio Pazo, criados no WABA de cada negócio na primeira vez que são precisos.
// Servem para escrever fora da janela de 24h: o "como foi?" do dia seguinte, o aviso de retorno e
// a confirmação de véspera. Todos são de utilidade: citam o atendimento específico e não vendem.

export const PAZO_TEMPLATE_LANGUAGE = 'pt_BR';

export const PAZO_TEMPLATES = {
  pazo_pos_atendimento: {
    body: 'Oi, {{1}}! Como foi o seu atendimento de {{2}}? Se algo não ficou bom, é só responder aqui.',
    examples: ['Marina', 'Limpeza'],
  },
  pazo_retorno: {
    body: 'Oi, {{1}}! Você pediu para avisarmos quando chegasse a hora do retorno de {{2}}. Quer que eu veja um horário?',
    examples: ['Marina', 'Limpeza'],
  },
  pazo_confirmacao_vespera: {
    body: 'Oi, {{1}}! Passando para confirmar seu horário de {{2}} amanhã às {{3}}. Você confirma? Responda SIM para confirmar.',
    examples: ['Marina', 'Limpeza', '14:00'],
  },
} as const;

export type PazoTemplateName = keyof typeof PAZO_TEMPLATES;

type Request = (url: string, init: RequestInit) => Promise<Response>;

function graph(env: Env, path: string) {
  return `https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/${path}`;
}

function cleanParam(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, 120) || '-';
}

/** Texto do modelo como o cliente lê, para guardar na conversa. */
export function pazoTemplateText(name: PazoTemplateName, params: readonly string[]) {
  return PAZO_TEMPLATES[name].body.replace(/\{\{(\d+)\}\}/g, (whole, slot) =>
    cleanParam(params[Number(slot) - 1] ?? whole),
  );
}

/**
 * O modelo está aprovado no WABA do negócio? Se ainda não existe, pede a criação e devolve
 * `false`: a Meta revisa e o envio fica para a próxima rodada.
 */
export async function pazoTemplateReady(
  env: Env,
  wabaId: string,
  token: string,
  name: PazoTemplateName,
  request: Request = fetch,
): Promise<boolean> {
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const url = new URL(graph(env, `${encodeURIComponent(wabaId)}/message_templates`));
    url.searchParams.set('name', name);
    url.searchParams.set('fields', 'name,status,language');
    const found = await request(url.href, {
      headers,
      signal: AbortSignal.timeout(8000),
      redirect: 'manual',
    });
    if (!found.ok) {
      await found.body?.cancel();
      return false;
    }
    const data = (await found.json().catch(() => null)) as {
      data?: { name?: string; status?: string; language?: string }[];
    } | null;
    const template = data?.data?.find(
      (item) => item.name === name && item.language === PAZO_TEMPLATE_LANGUAGE,
    );
    if (template) {
      // Em revisão, espera; recusado ou pausado pela Meta não sai até alguém olhar.
      if (template.status !== 'APPROVED' && template.status !== 'PENDING')
        logWarn('PAZO_TEMPLATE_NOT_APPROVED', {
          channel: 'whatsapp',
          details: { template: name, status: template.status ?? 'unknown' },
        });
      return template.status === 'APPROVED';
    }
    const definition = PAZO_TEMPLATES[name];
    const created = await request(graph(env, `${encodeURIComponent(wabaId)}/message_templates`), {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(8000),
      redirect: 'manual',
      body: JSON.stringify({
        name,
        language: PAZO_TEMPLATE_LANGUAGE,
        category: 'UTILITY',
        components: [
          { type: 'BODY', text: definition.body, example: { body_text: [definition.examples] } },
        ],
      }),
    });
    if (!created.ok) {
      logWarn('PAZO_TEMPLATE_CREATE_REJECTED', {
        channel: 'whatsapp',
        details: { template: name, status: created.status },
      });
    }
    await created.body?.cancel();
    return false;
  } catch (error) {
    logWarn('PAZO_TEMPLATE_LOOKUP_FAILED', {
      channel: 'whatsapp',
      details: { template: name, error: error instanceof Error ? error.message : 'unknown' },
    });
    return false;
  }
}

/** Envia um modelo do Pazo; devolve o id da mensagem ou lança se a Meta recusar. */
export async function sendPazoTemplate(
  env: Env,
  phoneNumberId: string,
  token: string,
  to: string,
  name: PazoTemplateName,
  params: readonly string[],
  request: Request = fetch,
): Promise<string> {
  const response = await request(graph(env, `${encodeURIComponent(phoneNumberId)}/messages`), {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    redirect: 'manual',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...whatsappRecipient(to),
      type: 'template',
      template: {
        name,
        language: { code: PAZO_TEMPLATE_LANGUAGE },
        components: [
          {
            type: 'body',
            parameters: params.map((text) => ({ type: 'text', text: cleanParam(text) })),
          },
        ],
      },
    }),
  });
  const data = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
  } | null;
  const id = data?.messages?.[0]?.id;
  if (!response.ok || !id)
    throw new Error(`WhatsApp recusou o modelo ${name} (${response.status}).`);
  return id;
}
