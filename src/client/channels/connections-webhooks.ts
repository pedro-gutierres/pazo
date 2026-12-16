import { signal } from '@preact/signals';
import {
  webhookRoutes,
  type TrackingWebhookEvent,
  type WebhookSummary,
} from '../../crm/tracking-contract';
import { callApi } from '../core/api-client';
import type { HookAction } from '../tracking/tracking-lists';
import { confirmAction } from '../ui/confirmation-ui';

export interface WebhookEditorState {
  id?: string;
  name: string;
  url: string;
  secret: string;
  events: TrackingWebhookEvent[];
  active: boolean;
  hasSecret: boolean;
}

export interface ConnectionsWebhooksState {
  loaded: boolean;
  busy: boolean;
  busyKeys: ReadonlySet<string>;
  status: string;
  webhooks: WebhookSummary[];
  editor: WebhookEditorState | null;
}

const fallbackError = 'Não foi possível concluir a operação.';

export const connectionsWebhooksState = signal<ConnectionsWebhooksState>({
  loaded: false,
  busy: false,
  busyKeys: new Set(),
  status: '',
  webhooks: [],
  editor: null,
});

function patch(next: Partial<ConnectionsWebhooksState>) {
  connectionsWebhooksState.value = { ...connectionsWebhooksState.value, ...next };
}

export async function loadConnectionWebhooks() {
  patch({ busy: true, status: '' });
  try {
    const data = await callApi(webhookRoutes.list, { fallbackError });
    patch({ loaded: true, busy: false, webhooks: data.webhooks, status: '' });
  } catch (error) {
    patch({
      loaded: true,
      busy: false,
      status: error instanceof Error ? error.message : 'Não foi possível carregar os webhooks.',
    });
  }
}

export function openNewConnectionWebhook() {
  patch({
    status: '',
    editor: {
      name: '',
      url: '',
      secret: '',
      events: ['lead.created', 'ai.handoff', 'appointment.created', 'conversion.recorded'],
      active: true,
      hasSecret: false,
    },
  });
}

export function closeConnectionWebhookEditor() {
  patch({ editor: null });
}

export function updateConnectionWebhookEditor(update: Partial<WebhookEditorState>) {
  const current = connectionsWebhooksState.value.editor;
  if (!current) return;
  patch({ editor: { ...current, ...update } });
}

export async function saveConnectionWebhook() {
  const editor = connectionsWebhooksState.value.editor;
  if (!editor) return;
  patch({ busy: true, status: 'Salvando…' });
  try {
    const secret = editor.secret.trim();
    const body = {
      name: editor.name.trim(),
      url: editor.url.trim(),
      events: editor.events,
      active: editor.active,
      ...(secret ? { secret } : {}),
    };
    if (editor.id)
      await callApi(webhookRoutes.update, { params: { id: editor.id }, body, fallbackError });
    else await callApi(webhookRoutes.create, { body, fallbackError });
    patch({ editor: null, status: 'Webhook pronto para uso.' });
    await loadConnectionWebhooks();
  } catch (error) {
    patch({
      busy: false,
      status: error instanceof Error ? error.message : 'Não foi possível salvar o webhook.',
    });
  }
}

export async function handleConnectionWebhookAction(
  action: HookAction,
  id: string,
  opener?: HTMLButtonElement,
) {
  const hook = connectionsWebhooksState.value.webhooks.find((item) => item.id === id);
  if (!hook) return;
  if (action === 'edit') {
    patch({
      status: '',
      editor: {
        id: hook.id,
        name: hook.name,
        url: hook.url,
        secret: '',
        events: [...hook.events],
        active: hook.active,
        hasSecret: hook.has_secret,
      },
    });
    return;
  }
  if (action === 'delete') {
    const ok = await confirmAction({
      title: 'Remover webhook?',
      message: `O Pazo vai parar de avisar “${hook.name}”.`,
      action: 'Remover',
      danger: true,
      opener,
    });
    if (!ok) return;
  }
  const busyKey = action + id;
  const nextBusy = new Set(connectionsWebhooksState.value.busyKeys);
  nextBusy.add(busyKey);
  patch({ busy: true, busyKeys: nextBusy, status: '' });
  try {
    if (action === 'test') {
      const result = await callApi(webhookRoutes.test, { params: { id }, fallbackError });
      const detail = result.delivery?.response_excerpt || result.delivery?.error_code || '';
      const cleared = new Set(connectionsWebhooksState.value.busyKeys);
      cleared.delete(busyKey);
      patch({
        busy: cleared.size > 0,
        busyKeys: cleared,
        status:
          (result.success ? 'Teste enviado.' : 'O teste falhou.') + (detail ? ` ${detail}` : ''),
      });
      return;
    }
    if (action === 'toggle') {
      await callApi(webhookRoutes.update, {
        params: { id },
        body: { name: hook.name, url: hook.url, events: hook.events, active: !hook.active },
        fallbackError,
      });
    } else {
      await callApi(webhookRoutes.remove, { params: { id }, fallbackError });
    }
    const cleared = new Set(connectionsWebhooksState.value.busyKeys);
    cleared.delete(busyKey);
    patch({ busyKeys: cleared });
    await loadConnectionWebhooks();
  } catch (error) {
    const cleared = new Set(connectionsWebhooksState.value.busyKeys);
    cleared.delete(busyKey);
    patch({
      busy: cleared.size > 0,
      busyKeys: cleared,
      status: error instanceof Error ? error.message : 'Não foi possível concluir a operação.',
    });
  }
}
