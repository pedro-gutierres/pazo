import { signal } from '@preact/signals';
import type {
  MercadoPagoSettingsInput,
  OAuthIntegrationProvider,
  WorkspaceIntegration,
} from '../../integrations/integrations-contract';
import { apiJson } from '../core/fetch';
import { runConfirmedAction } from '../ui/confirmation-ui';

const jsonHeaders = { 'content-type': 'application/json' };

export interface IntegrationsState {
  loaded: boolean;
  integrations: WorkspaceIntegration[];
  notice: string;
  busy: OAuthIntegrationProvider | null;
}

const resultNotices: Record<string, string> = {
  connected: 'Mercado Pago conectado. A partir de agora a IA manda o link de pagamento sozinha.',
  canceled: 'Você cancelou a conexão. Pode tentar de novo quando quiser.',
  failed: 'Não deu para conectar. Tente de novo em alguns minutos.',
};

export const integrationsState = signal<IntegrationsState>({
  loaded: false,
  integrations: [],
  notice: '',
  busy: null,
});

function patch(next: Partial<IntegrationsState>) {
  integrationsState.value = { ...integrationsState.value, ...next };
}

/** Lê o resultado do login que volta na URL e limpa a URL. */
function takeLoginResult(): string {
  const url = new URL(window.location.href);
  const result = url.searchParams.get('integration_result');
  if (!result || url.searchParams.get('integration') !== 'mercadopago') return '';
  url.searchParams.delete('integration');
  url.searchParams.delete('integration_result');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return resultNotices[result] ?? resultNotices.failed!;
}

export async function loadIntegrations() {
  const notice = takeLoginResult();
  try {
    const data = await apiJson<{ integrations: WorkspaceIntegration[] }>('/api/integrations');
    patch({
      loaded: true,
      integrations: data.integrations,
      ...(notice ? { notice } : {}),
    });
  } catch {
    patch({ loaded: true, integrations: [], notice: notice || '' });
  }
}

async function connect(provider: OAuthIntegrationProvider) {
  if (integrationsState.value.busy) return;
  patch({ busy: provider, notice: '' });
  try {
    const returnTo = window.location.pathname + window.location.search + '#conexoes';
    const data = await apiJson<{ url: string }>(
      `/api/integrations/${provider}/connect`,
      {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ return_to: returnTo }),
      },
      'Não deu para abrir o Mercado Pago agora. Tente de novo.',
    );
    window.location.assign(data.url);
  } catch (error) {
    patch({ busy: null, notice: error instanceof Error ? error.message : '' });
  }
}

async function disconnect(provider: OAuthIntegrationProvider, opener: HTMLButtonElement) {
  await runConfirmedAction(
    {
      title: 'Desconectar o Mercado Pago?',
      message: 'A IA volta a mandar a chave Pix e o dono confere o comprovante.',
      action: 'Desconectar',
      danger: true,
      opener,
    },
    async () => {
      patch({ busy: provider });
      try {
        await apiJson(
          `/api/integrations/${provider}/disconnect`,
          { method: 'POST', headers: jsonHeaders, body: '{}' },
          'Não deu para desconectar agora. Tente de novo.',
        );
        patch({ notice: 'Mercado Pago desconectado.' });
        await loadIntegrations();
      } catch (error) {
        patch({ notice: error instanceof Error ? error.message : '' });
      } finally {
        patch({ busy: null });
      }
    },
  );
}

async function saveSettings(settings: MercadoPagoSettingsInput) {
  const before = integrationsState.value.integrations;
  patch({
    integrations: before.map((item) =>
      item.provider === 'mercadopago' ? { ...item, settings } : item,
    ),
  });
  try {
    await apiJson(
      '/api/integrations/mercadopago/settings',
      { method: 'POST', headers: jsonHeaders, body: JSON.stringify(settings) },
      'Não deu para guardar agora. Tente de novo.',
    );
  } catch (error) {
    patch({
      integrations: before,
      notice: error instanceof Error ? error.message : '',
    });
  }
}

export const integrationsActions = {
  onConnect: (provider: OAuthIntegrationProvider) => void connect(provider),
  onDisconnect: (provider: OAuthIntegrationProvider, opener: HTMLButtonElement) =>
    void disconnect(provider, opener),
  onSettings: (settings: MercadoPagoSettingsInput) => void saveSettings(settings),
};
export type IntegrationsActions = typeof integrationsActions;
