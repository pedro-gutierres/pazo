import { decryptEncryptedTenantTokenForEnv } from '../account/auth';
import type { Env, Tenant } from '../shared/types';
import { isWhatsAppAccountError } from '../channels/whatsapp/whatsapp';
import { whatsappRecipient } from '../channels/whatsapp/whatsapp-address';
import type { TemplateVariable } from './followup-contract';

export type MessageRequest = (url: string, init: RequestInit) => Promise<Response>;
type MetaComponent = {
  type?: string;
  format?: string;
  text?: string;
  buttons?: { type?: string; url?: string }[];
};
type MetaTemplate = {
  name: string;
  language: string;
  status: string;
  category?: string;
  parameter_format?: string;
  components?: MetaComponent[];
};
type Slot = Pick<TemplateVariable, 'component' | 'position'>;
export type FollowupTemplate = {
  name: string;
  language: string;
  category?: string;
  slots: Slot[];
  compatible: boolean;
  preview: string;
  text: Partial<Record<Slot['component'], string>>;
};

export class FollowupProviderError extends Error {
  constructor(
    readonly code: string,
    readonly disposition: 'terminal' | 'retry' | 'uncertain',
    message = code,
    readonly metaCode?: number,
    readonly metaStatus?: number,
  ) {
    super(message);
  }
}

export async function connectedFollowupToken(
  tenant: Pick<Tenant, 'access_token_enc' | 'waba_id' | 'phone_number_id'>,
  env: Env,
) {
  const token =
    tenant.waba_id && /^\d+$/.test(tenant.phone_number_id)
      ? await decryptEncryptedTenantTokenForEnv(tenant.access_token_enc, env)
      : null;
  if (!token)
    throw new FollowupProviderError(
      'whatsapp_not_connected',
      'terminal',
      'Conecte uma conta do WhatsApp com acesso aos modelos aprovados.',
    );
  return token;
}

function graph(env: Env, path: string) {
  return 'https://graph.facebook.com/' + (env.GRAPH_VERSION || 'v26.0') + '/' + path;
}

function describeTemplate(template: MetaTemplate): FollowupTemplate {
  const slots: Slot[] = [];
  let compatible =
    template.category !== 'AUTHENTICATION' &&
    template.parameter_format !== 'NAMED' &&
    Boolean(template.components?.some((component) => component.type === 'BODY'));
  const text: FollowupTemplate['text'] = {};
  const seen = new Set<string>();
  for (const component of template.components ?? []) {
    const type = component.type;
    if (type === 'FOOTER') {
      if (component.text?.includes('{{')) compatible = false;
      continue;
    }
    if (type === 'BUTTONS') {
      if (
        !component.buttons?.every(
          (button) =>
            ['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(button.type ?? '') &&
            !button.url?.includes('{{'),
        )
      )
        compatible = false;
      continue;
    }
    if (
      (type !== 'HEADER' && type !== 'BODY') ||
      (type === 'HEADER' && component.format !== 'TEXT') ||
      typeof component.text !== 'string' ||
      seen.has(type)
    ) {
      compatible = false;
      continue;
    }
    seen.add(type);
    const part = type === 'HEADER' ? 'header' : 'body';
    text[part] = component.text;
    const placeholders = [
      ...new Set([...component.text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]))),
    ].sort((a, b) => a - b);
    if (
      component.text.replace(/\{\{\d+\}\}/g, '').includes('{{') ||
      placeholders.some((slot, index) => slot !== index + 1)
    )
      compatible = false;
    for (const position of placeholders) slots.push({ component: part, position });
  }
  return {
    name: template.name,
    language: template.language,
    category: template.category,
    slots,
    compatible,
    text,
    preview: [text.header, text.body].filter(Boolean).join('\n'),
  };
}

export async function listMetaTemplates(
  env: Env,
  wabaId: string,
  token: string,
  request: MessageRequest = fetch,
  name?: string,
) {
  const approved: FollowupTemplate[] = [];
  const deadline = AbortSignal.timeout(8000);
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const url = new URL(graph(env, encodeURIComponent(wabaId) + '/message_templates'));
    url.searchParams.set('fields', 'name,status,language,category,components,parameter_format');
    url.searchParams.set('limit', '100');
    if (name) url.searchParams.set('name', name);
    if (after) url.searchParams.set('after', after);
    let response: Response;
    try {
      response = await request(url.href, {
        headers: { authorization: 'Bearer ' + token },
        signal: deadline,
        redirect: 'error',
      });
    } catch {
      throw new FollowupProviderError(
        'template_lookup_unavailable',
        'retry',
        'A consulta de modelos aprovados da Meta está indisponível.',
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FollowupProviderError(
        'template_lookup_rejected',
        response.status === 429 || response.status >= 500 ? 'retry' : 'terminal',
        'A Meta não autorizou a consulta de modelos aprovados ou está indisponível.',
      );
    }
    const data = (await response.json().catch(() => null)) as {
      data?: MetaTemplate[];
      paging?: { next?: string; cursors?: { after?: string } };
    } | null;
    if (!Array.isArray(data?.data))
      throw new FollowupProviderError(
        'template_lookup_invalid',
        'retry',
        'Resposta inválida da Meta.',
      );
    approved.push(
      ...data.data
        .filter(
          (item) =>
            item.status === 'APPROVED' &&
            typeof item.name === 'string' &&
            typeof item.language === 'string',
        )
        .map(describeTemplate),
    );
    after = data.paging?.next ? data.paging?.cursors?.after : undefined;
    if (after && seen.has(after))
      throw new FollowupProviderError(
        'template_lookup_invalid',
        'retry',
        'Paginação inválida da Meta.',
      );
    if (after) seen.add(after);
  } while (after);
  return approved;
}

export function templateMatches(
  template: FollowupTemplate | undefined,
  mapping: TemplateVariable[],
) {
  if (!template?.compatible || template.slots.length !== mapping.length) return false;
  return template.slots.every(
    (slot) =>
      mapping.filter(
        (value) => value.component === slot.component && value.position === slot.position,
      ).length === 1,
  );
}

export function renderTemplate(
  template: FollowupTemplate,
  mapping: TemplateVariable[],
  contact: string | null,
  business: string,
) {
  const components = (['header', 'body'] as const).flatMap((type) => {
    const parameters = mapping
      .filter((item) => item.component === type)
      .sort((a, b) => a.position - b.position)
      .map((item) => {
        const value =
          item.source === 'contact_name'
            ? contact
            : item.source === 'business_name'
              ? business
              : item.fallback;
        return {
          type: 'text' as const,
          text: (value?.trim() || item.fallback).replace(/\s+/g, ' ').slice(0, 150),
        };
      });
    return parameters.length ? [{ type, parameters }] : [];
  });
  const preview = (['header', 'body'] as const)
    .flatMap((type) => {
      const text = template.text[type];
      if (!text) return [];
      const parameters = components.find((component) => component.type === type)?.parameters ?? [];
      return [
        text.replace(
          /\{\{(\d+)\}\}/g,
          (whole, slot) => parameters[Number(slot) - 1]?.text ?? whole,
        ),
      ];
    })
    .join('\n');
  return {
    payload: {
      type: 'template',
      template: { name: template.name, language: { code: template.language }, components },
    },
    body: preview || template.name,
  };
}

export async function sendFollowupMessage(
  env: Env,
  phoneNumberId: string,
  token: string,
  to: string,
  payload: object,
) {
  let response: Response;
  try {
    response = await fetch(graph(env, encodeURIComponent(phoneNumberId) + '/messages'), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...whatsappRecipient(to),
        ...payload,
      }),
    });
  } catch {
    throw new FollowupProviderError('delivery_uncertain', 'uncertain', undefined, undefined, 503);
  }
  const data = (await response.json().catch(() => null)) as {
    messages?: { id?: string }[];
    error?: { code?: number; is_transient?: boolean };
  } | null;
  if (response.ok && typeof data?.messages?.[0]?.id === 'string' && data.messages[0].id)
    return data.messages[0].id;
  const code = data?.error?.code;
  if (isWhatsAppAccountError(code, response.status))
    throw new FollowupProviderError(
      code ? 'meta_' + code : 'meta_auth',
      'terminal',
      undefined,
      code,
      response.status,
    );
  if ([131047, 132000, 132001, 131026].includes(code ?? 0))
    throw new FollowupProviderError('meta_' + code, 'terminal');
  if (
    response.status === 429 ||
    (Number.isInteger(code) && data?.error?.is_transient === true && !response.ok)
  ) {
    throw new FollowupProviderError(
      code ? 'meta_' + code : 'meta_rate_limit',
      'retry',
      undefined,
      code,
      response.status,
    );
  }
  if (!response.ok && response.status >= 400 && response.status < 500 && response.status !== 408) {
    throw new FollowupProviderError(
      code ? 'meta_' + code : 'meta_http_' + response.status,
      'terminal',
    );
  }
  throw new FollowupProviderError(
    'delivery_uncertain',
    'uncertain',
    undefined,
    code,
    response.status,
  );
}
