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

const connectedNotices: Record<OAuthIntegrationProvider, string> = {
  mercadopago: 'Mercado Pago conectado. A partir de agora a IA manda o link de pagamento sozinha.',
  google_calendar: 'Google Agenda conectado. Os horários marcados aqui vão para lá.',
};

const resultNotices: Record<string, string> = {
  canceled: 'Você cancelou a conexão. Pode tentar de novo quando quiser.',
  failed: 'Não deu para conectar. Tente de novo em alguns minutos.',
  missing_permission: 'Deixe marcada a opção da agenda para conectar.',
};

const providerTexts: Record<
  OAuthIntegrationProvider,
  { open: string; disconnectTitle: string; disconnectMessage: string; disconnected: string }
> = {
  mercadopago: {
    open: 'Não deu para abrir o Mercado Pago agora. Tente de novo.',
    disconnectTitle: 'Desconectar o Mercado Pago?',
    disconnectMessage: 'A IA volta a mandar a chave Pix e o dono confere o comprovante.',
    disconnected: 'Mercado Pago desconectado.',
  },
  google_calendar: {
    open: 'Não deu para abrir o Google agora. Tente de novo.',
    disconnectTitle: 'Desconectar o Google Agenda?',
    disconnectMessage: 'Os horários já marcados continuam no seu Google.',
    disconnected: 'Google Agenda desconectado.',
  },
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
export function takeLoginResult(): string {
  const url = new URL(window.location.href);
  const result = url.searchParams.get('integration_result');
  const provider = url.searchParams.get('integration');
  if (!result || (provider !== 'mercadopago' && provider !== 'google_calendar')) return '';
  url.searchParams.delete('integration');
  url.searchParams.delete('integration_result');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  if (result === 'connected') return connectedNotices[provider];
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

/**
 * Abre o login do serviço. `personId` liga a agenda de uma pessoa (nulo: a do negócio);
 * `returnHash` é a tela para onde o login volta.
 */
export async function connectIntegration(
  provider: OAuthIntegrationProvider,
  personId?: number | null,
  returnHash = '#conexoes',
) {
  if (integrationsState.value.busy) return;
  patch({ busy: provider, notice: '' });
  try {
    const returnTo = window.location.pathname + window.location.search + returnHash;
    const data = await apiJson<{ url: string }>(
      `/api/integrations/${provider}/connect`,
      {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          return_to: returnTo,
          ...(personId === undefined ? {} : { person_id: personId }),
        }),
      },
      providerTexts[provider].open,
    );
    window.location.assign(data.url);
  } catch (error) {
    patch({ busy: null, notice: error instanceof Error ? error.message : '' });
  }
}

export async function disconnectIntegration(
  provider: OAuthIntegrationProvider,
  opener: HTMLButtonElement,
  personId?: number | null,
  after?: () => Promise<void> | void,
) {
  const texts = providerTexts[provider];
  await runConfirmedAction(
    {
      title: texts.disconnectTitle,
      message: texts.disconnectMessage,
      action: 'Desconectar',
      danger: true,
      opener,
    },
    async () => {
      patch({ busy: provider });
      try {
        await apiJson(
          `/api/integrations/${provider}/disconnect`,
          {
            method: 'POST',
            headers: jsonHeaders,
            body: JSON.stringify(personId === undefined ? {} : { person_id: personId }),
          },
          'Não deu para desconectar agora. Tente de novo.',
        );
        patch({ notice: texts.disconnected });
        await loadIntegrations();
        await after?.();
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
  onConnect: (provider: OAuthIntegrationProvider, personId?: number | null) =>
    void connectIntegration(provider, personId),
  onDisconnect: (
    provider: OAuthIntegrationProvider,
    opener: HTMLButtonElement,
    personId?: number | null,
  ) => void disconnectIntegration(provider, opener, personId),
  onSettings: (settings: MercadoPagoSettingsInput) => void saveSettings(settings),
};
export type IntegrationsActions = typeof integrationsActions;
