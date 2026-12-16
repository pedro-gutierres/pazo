import { signal } from '@preact/signals';

export type PendingEditEntry = {
  /** Chave única desta ficha/edição enquanto montada. */
  id: string;
  /** Aba ou tela onde a edição mora (ex.: 'workspace-settings', 'servicos'). */
  screenKey: string;
  /** Nome legível da seção para o diálogo de confirmação. */
  sectionLabel: string;
  /** Identificador do negócio capturado ao abrir a edição. */
  workspaceSlug: string;
  /** Nome do negócio exibido na pergunta de saída. */
  workspaceName?: () => string | undefined;
  /** Indica se há mudanças não salvas. */
  isDirty: () => boolean;
  /** Indica se há gravação em curso (aguarda terminar antes de sair). */
  isSaving?: () => boolean;
  /** Indica se a pessoa tem permissão para salvar e se o rascunho é válido para “Salvar e sair”. */
  canSave?: () => boolean;
  /** Salva o rascunho; devolve true apenas quando salvo sem erro/conflito. */
  save: () => Promise<boolean>;
  /** Descarta alterações locais em memória. */
  discard: () => void;
  /** Se true, sair da aba também pede confirmação; se false, só ao trocar de negócio/conta/recarregar. */
  guardTabChange?: boolean;
};

export type PendingEditPrompt = {
  title: string;
  sectionLabel: string;
  canSave: boolean;
  saving: boolean;
  error: string;
  resolve: (choice: 'stay' | 'discard' | 'save') => void;
};

const entries: PendingEditEntry[] = [];
let resolutionInFlight: Promise<boolean> | null = null;
let beforeUnloadBound = false;

export const pendingEditPrompt = signal<PendingEditPrompt | null>(null);

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasPendingEdits()) return;
  event.preventDefault();
  event.returnValue = '';
}

function syncBeforeUnload() {
  if (typeof window === 'undefined') return;
  const active = entries.length > 0;
  if (active && !beforeUnloadBound) {
    window.addEventListener('beforeunload', handleBeforeUnload);
    beforeUnloadBound = true;
  } else if (!active && beforeUnloadBound) {
    window.removeEventListener('beforeunload', handleBeforeUnload);
    beforeUnloadBound = false;
  }
}

/** Registra uma edição aberta; devolve a função para remover ao desmontar. */
export function registerPendingEdit(entry: PendingEditEntry): () => void {
  const index = entries.findIndex((item) => item.id === entry.id);
  if (index >= 0) entries[index] = entry;
  else entries.push(entry);
  syncBeforeUnload();
  return () => {
    const idx = entries.findIndex((item) => item.id === entry.id);
    if (idx >= 0) entries.splice(idx, 1);
    syncBeforeUnload();
  };
}

/** De onde a pessoa está saindo; sem dizer, vale qualquer edição aberta. */
type LeavingScope = {
  leavingWorkspace?: boolean;
  /** Troca de aba pelo painel: só as edições que pedem confirmação (`guardTabChange`). */
  leavingTab?: string | string[];
  /** Voltar do navegador: recarrega estas telas e perderia qualquer edição aberta nelas. */
  reloadingTabs?: string[];
};

/** Lista entradas sujas na ordem em que foram abertas, filtradas pelo escopo da saída. */
export function dirtyPendingEdits(scope?: LeavingScope): PendingEditEntry[] {
  return entries.filter((entry) => {
    if (!entry.isDirty() && !entry.isSaving?.()) return false;
    if (scope?.leavingWorkspace) return true;
    if (scope?.reloadingTabs) return scope.reloadingTabs.includes(entry.screenKey);
    if (scope?.leavingTab) {
      return entry.guardTabChange === true && [scope.leavingTab].flat().includes(entry.screenKey);
    }
    return true;
  });
}

export function hasPendingEdits(scope?: LeavingScope): boolean {
  return dirtyPendingEdits(scope).length > 0;
}

/** Limpa todos os registros (usado ao encerrar a sessão ou revogar acesso). */
export function clearAllPendingEdits() {
  entries.length = 0;
  pendingEditPrompt.value = null;
  syncBeforeUnload();
}

/** Quem sai no meio de uma gravação espera ela terminar: só então se sabe se ainda há o que perder. */
async function savingFinished(entry: PendingEditEntry) {
  while (entry.isSaving?.() && entries.includes(entry))
    await new Promise((resolve) => setTimeout(resolve, 100));
}

function askUserForEntry(entry: PendingEditEntry): Promise<'stay' | 'discard' | 'save'> {
  return new Promise((resolve) => {
    const businessName = entry.workspaceName?.()?.trim();
    const title = businessName
      ? `Sair de ${businessName} sem salvar?`
      : 'Sair sem salvar as alterações?';
    pendingEditPrompt.value = {
      title,
      sectionLabel: entry.sectionLabel,
      canSave: entry.canSave ? entry.canSave() : true,
      saving: false,
      error: '',
      resolve,
    };
  });
}

/**
 * Resolve edições pendentes uma a uma na ordem de abertura antes de trocar de negócio,
 * ir para a conta ou abandonar uma ficha que seria destruída.
 * Devolve true apenas quando todas forem salvas ou descartadas sem falha.
 */
export async function confirmPendingEdits(scope?: LeavingScope): Promise<boolean> {
  if (resolutionInFlight) return resolutionInFlight;
  const dirtyList = dirtyPendingEdits(scope);
  if (dirtyList.length === 0) return true;

  resolutionInFlight = (async () => {
    try {
      for (const entry of dirtyList) {
        // Reconfere pois uma ação anterior pode já ter limpo esta entrada.
        if (entry.isSaving?.()) await savingFinished(entry);
        if (!entry.isDirty()) continue;
        const choice = await askUserForEntry(entry);
        if (choice === 'stay') {
          pendingEditPrompt.value = null;
          return false;
        }
        if (choice === 'discard') {
          entry.discard();
          pendingEditPrompt.value = null;
          continue;
        }
        if (choice === 'save') {
          if (pendingEditPrompt.value) {
            pendingEditPrompt.value = { ...pendingEditPrompt.value, saving: true, error: '' };
          }
          const saved = await entry.save();
          pendingEditPrompt.value = null;
          if (!saved || entry.isDirty()) return false;
        }
      }
      return true;
    } finally {
      pendingEditPrompt.value = null;
      resolutionInFlight = null;
    }
  })();

  return resolutionInFlight;
}
