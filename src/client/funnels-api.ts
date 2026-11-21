import type { FunnelConfirmation, FunnelDetail, ListedFunnel } from '../funnel-contract';
import { channelNames } from '../dashboard-navigation';

export function funnelWorkspace() {
  return window.__PAZO_CONTEXT__?.workspaceSlug || window.currentUser?.tenantId || '';
}

const path = '/api/funnels';
const headers = (workspace: string) => ({ 'content-type': 'application/json', 'X-Workspace-Slug': workspace });

export const funnelsApi = {
  async list(workspace: string): Promise<ListedFunnel[]> {
    const response = await fetch(path, { headers: headers(workspace) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar os funis.');
    return result.funnels;
  },
  async get(workspace: string, id: string): Promise<FunnelDetail> {
    const response = await fetch(path + '/' + encodeURIComponent(id), { headers: headers(workspace) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o funil.');
    return result.funnel;
  },
  write(workspace: string, id: string | undefined, method: string, body: unknown) {
    return fetch(id ? path + '/' + encodeURIComponent(id) : path, {
      method, headers: headers(workspace), body: JSON.stringify(body),
    });
  },
  async professionals(workspace: string): Promise<{ id: number; name: string }[]> {
    const response = await fetch('/api/professionals?active_only=1', { headers: headers(workspace) });
    const result = await response.json();
    if (!response.ok) throw new Error('Habilite a Agenda nas Configurações do negócio para selecionar um profissional.');
    return result.professionals;
  },
};

export function confirmFunnelAction(title: string, message: string, action: string): Promise<boolean> {
  const dialog = document.getElementById('funnelConfirmDialog') as HTMLDialogElement;
  if (!dialog?.showModal) return Promise.resolve(window.confirm(message));
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('p').textContent = message;
  dialog.querySelector('[value="confirm"]').textContent = action;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}

export function confirmFunnelImpact(result: FunnelConfirmation) {
  const lines = result.impact.map(({ channel, pauses }) => channelNames[channel] + (pauses
    ? ' · A IA será pausada até você resolver as pendências e reativar o atendimento.'
    : ' · As próximas respostas usarão o funil atualizado.'));
  return confirmFunnelAction('Revisar mudança no atendimento', lines.join('\n'), 'Aplicar mudança');
}
