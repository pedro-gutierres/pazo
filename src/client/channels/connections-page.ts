import { effect, signal } from '@preact/signals';
import { h } from 'preact';
import { isVerticalId } from '../../shared/vertical-contract';
import { mountScreen } from '../components/mount';
import { registerScreen } from '../core/screens';
import { currentAccess } from '../core/state';
import { dashboardMounts } from '../dashboard/mounts';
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
let mounted = false;

function ensureMounted() {
  if (mounted) return;
  const root = dashboardMounts.connectionsRoot;
  if (!root) return;
  mounted = true;
  effect(() => {
    const rawVertical = currentAccess.value?.vertical;
    const vertical = rawVertical && isVerticalId(rawVertical) ? rawVertical : 'agenda';
    mountScreen(
      root,
      h(ConnectionsScreen, {
        vertical,
        activeChannel: activeDetailChannel.value,
        whatsapp: whatsappSettingsState.value,
        instagram: instagramSettingsState.value,
        webhooks: connectionsWebhooksState.value,
        integrations: integrationsState.value,
        integrationActions: integrationsActions,
        onSelectChannel: (channel) => {
          activeDetailChannel.value = channel;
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
