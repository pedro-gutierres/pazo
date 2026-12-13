import { effect, signal } from '@preact/signals';
import { h } from 'preact';
import { isVerticalId } from '../../shared/vertical-contract';
import { mountScreen } from '../components/mount';
import { registerScreen } from '../core/screens';
import { apiFetch } from '../core/fetch';
import { currentAccess, currentUser } from '../core/state';
import { dashboardMounts } from '../dashboard/mounts';
import type { ManagedConnectionItem } from './connections-list-panel';
import { ConnectionsScreen, type ConnectionDetailChannel } from './connections-screen';
import {
  closeConnectionWebhookEditor,
  connectionsWebhooksState,
  handleConnectionWebhookAction,
  loadConnectionWebhooks,
  openNewConnectionWebhook,
  saveConnectionWebhook,
  updateConnectionWebhookEditor,
} from './connections-webhooks';
import { integrationsActions, integrationsState, loadIntegrations } from './integrations-panel';
import {
  instagramSettingsActions,
  instagramSettingsState,
  loadInstagramStatus,
} from './instagram-connect';
import {
  loadBusinessSettingsView,
  whatsappSettingsActions,
  whatsappSettingsState,
} from './whatsapp-connect';

const activeDetailChannel = signal<ConnectionDetailChannel>(null);
const managedConnections = signal<ManagedConnectionItem[]>([]);
let mounted = false;

async function loadManagedConnections() {
  try {
    const res = await apiFetch('/api/connections');
    if (!res.ok) return;
    const data = (await res.json()) as { connections?: ManagedConnectionItem[] };
    managedConnections.value = Array.isArray(data.connections) ? data.connections : [];
  } catch {
    // Mantém cartões padrão se a lista detalhada não estiver disponível.
  }
}

function ensureMounted() {
  if (mounted) return;
  const root = dashboardMounts.connectionsRoot;
  if (!root) return;
  mounted = true;
  effect(() => {
    const rawVertical = currentAccess.value?.vertical;
    const vertical = rawVertical && isVerticalId(rawVertical) ? rawVertical : 'agenda';
    const canManage = currentUser.value?.canManageWorkspace !== false;
    mountScreen(
      root,
      h(ConnectionsScreen, {
        vertical,
        activeChannel: activeDetailChannel.value,
        whatsapp: whatsappSettingsState.value,
        instagram: instagramSettingsState.value,
        connections: managedConnections.value,
        canManage,
        webhooks: connectionsWebhooksState.value,
        integrations: integrationsState.value,
        integrationActions: integrationsActions,
        onSelectChannel: (channel) => {
          activeDetailChannel.value = channel;
        },
        connectionListActions: {
          onAddWhatsApp: () => whatsappSettingsActions.onConnect({ intent: 'add' }),
          onAddInstagram: (login) => instagramSettingsActions.onConnect(login, { intent: 'add' }),
          onReconnect: (item) => {
            if (item.channel === 'whatsapp') {
              whatsappSettingsActions.onConnect({
                intent: 'reconnect',
                channelAccountId: item.id,
                expectedConnectionVersion: item.connectionVersion,
              });
            } else {
              instagramSettingsActions.onConnect('facebook', {
                intent: 'reconnect',
                channelAccountId: item.id,
                expectedConnectionVersion: item.connectionVersion,
              });
            }
          },
          onDisconnect: (item, opener) => {
            const target = {
              channelAccountId: item.id,
              expectedConnectionVersion: item.connectionVersion,
              label: item.label,
            };
            const done = () => void loadManagedConnections();
            if (item.channel === 'whatsapp') {
              void Promise.resolve(whatsappSettingsActions.onDisconnect(opener, target)).finally(
                done,
              );
            } else {
              void Promise.resolve(instagramSettingsActions.onDisconnect(opener, target)).finally(
                done,
              );
            }
          },
        },
        whatsappActions: whatsappSettingsActions,
        instagramActions: instagramSettingsActions,
        webhookActions: {
          onNew: openNewConnectionWebhook,
          onClose: closeConnectionWebhookEditor,
          onChange: updateConnectionWebhookEditor,
          onSave: () => {
            void saveConnectionWebhook();
          },
          onAction: (action, id, opener) => {
            void handleConnectionWebhookAction(action, id, opener);
          },
        },
      }),
    );
  });
}

export async function openConnectionsPage(focusChannel?: ConnectionDetailChannel) {
  ensureMounted();
  if (focusChannel !== undefined) activeDetailChannel.value = focusChannel;
  await Promise.all([
    loadBusinessSettingsView(),
    loadInstagramStatus(),
    loadManagedConnections(),
    loadConnectionWebhooks(),
    loadIntegrations(),
  ]);
}

registerScreen('conexoes', (options) => {
  const channel =
    options && typeof options === 'object' && 'channel' in options
      ? ((options as { channel?: ConnectionDetailChannel }).channel ?? null)
      : undefined;
  return openConnectionsPage(channel);
});
