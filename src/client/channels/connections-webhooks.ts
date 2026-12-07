import { signal } from '@preact/signals';
import type { TrackingWebhookEvent } from '../../crm/tracking-contract';
import { apiFetch } from '../core/fetch';
import type { HookAction } from '../tracking/tracking-lists';
import { confirmAction } from '../ui/confirmation-ui';

export interface ConnectionWebhook {
  id: string;
  name: string;
  url: string;
  events: TrackingWebhookEvent[];
  active: boolean;
  has_secret: boolean;
}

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
  webhooks: ConnectionWebhook[];
  editor: WebhookEditorState | null;
}

const hooksPath = '/api/workspace/webhooks';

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

async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await apiFetch(path, {
    method,
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
  return data as T;
}

export async function loadConnectionWebhooks() {
  patch({ busy: true, status: '' });
  try {
    const data = await api<{ webhooks: ConnectionWebhook[] }>(hooksPath);
    patch({ loaded: true, busy: false, webhooks: data.webhooks ?? [], status: '' });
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
    const payload: Record<string, unknown> = {
      name: editor.name.trim(),
      url: editor.url.trim(),
      events: editor.events,
      active: editor.active,
    };
    if (editor.secret.trim()) payload.secret = editor.secret.trim();
    if (editor.id) {
      await api(`${hooksPath}/${encodeURIComponent(editor.id)}`, 'PATCH', payload);
    } else {
      await api(hooksPath, 'POST', payload);
    }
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
      const result = await api<{
        success: boolean;
        delivery?: { response_excerpt?: string | null; error_code?: string | null };
      }>(`${hooksPath}/${encodeURIComponent(id)}/test`, 'POST');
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
      await api(`${hooksPath}/${encodeURIComponent(id)}`, 'PATCH', {
        name: hook.name,
        url: hook.url,
        events: hook.events,
        active: !hook.active,
      });
    } else {
      await api(`${hooksPath}/${encodeURIComponent(id)}`, 'DELETE');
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
