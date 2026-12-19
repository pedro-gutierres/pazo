import type { WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import {
  type SetupChannelChoice,
  workspaceSetupRoutes,
} from '../../app/workspace/workspace-setup-contract';
import { instagramSettingsActions, instagramSettingsState } from '../channels/instagram-connect';
import { whatsappSettingsActions, whatsappSettingsState } from '../channels/whatsapp-connect';
import { callApi } from '../core/api-client';
import { showToast } from '../core/feedback';
import type { HomeSetupActions, SetupState } from './home-setup';
import {
  newDraft,
  nextPlace,
  type SetupDraft,
  type SetupPlace,
  savedDraft,
  setupContext,
  stepInput,
} from './setup-draft';

// Estado dos primeiros passos: o rascunho de quem responde, o passo aberto e o que ficou para depois.

type Flow = { home: WorkspaceHome; at: SetupPlace; draft: SetupDraft; skipped: string[] };

let flow: Flow | null = null;
let saving = false;
let error = '';
let redraw: () => void = () => undefined;
let onHome: (home: WorkspaceHome) => void = () => undefined;

/** Quem desenha e quem guarda o Início. */
export function connectSetup(draw: () => void, receive: (home: WorkspaceHome) => void) {
  redraw = draw;
  onHome = receive;
}

/** Recomeça do ponto em que o negócio está; o próximo Início carregado abre o passo certo. */
export function resetSetup() {
  flow = null;
  saving = false;
  error = '';
}

/** O estado para a tela; `null` quando o negócio já passou dos primeiros passos. */
export function setupState(home: WorkspaceHome | null): SetupState | null {
  if (!home?.setup) return null;
  if (!flow) {
    const context = setupContext(home);
    flow = { home, at: nextPlace(context, []), draft: newDraft(context), skipped: [] };
  }
  // Uma atualização em segundo plano traz o que já foi gravado, sem mexer no que se digita.
  flow.home = home;
  return {
    at: flow.at,
    draft: flow.draft,
    saving,
    error,
    channels: {
      whatsapp: whatsappSettingsState.value,
      instagram: instagramSettingsState.value,
    },
  };
}

async function send(call: () => Promise<WorkspaceHome>): Promise<boolean> {
  if (saving) return false;
  const current = flow;
  saving = true;
  error = '';
  redraw();
  try {
    const home = await call();
    // O dono pode ter trocado de negócio enquanto gravava.
    if (flow !== current) return false;
    onHome(home);
    return true;
  } catch (cause) {
    if (flow === current)
      error = cause instanceof Error ? cause.message : 'Não consegui guardar. Tente de novo.';
    return false;
  } finally {
    if (flow === current) saving = false;
    redraw();
  }
}

function go(at: SetupPlace) {
  if (!flow || saving) return;
  flow.at = at;
  error = '';
  redraw();
}

async function choose(choice: SetupChannelChoice) {
  if (!flow?.home.setup || flow.home.setup.channels.choice === choice) return;
  // A escolha aparece na hora; gravar agora guarda a resposta antes de ir ao login da Meta.
  const { setup } = flow.home;
  onHome({
    ...flow.home,
    setup: { ...setup, channels: { ...setup.channels, choice } },
  });
  await send(() => callApi(workspaceSetupRoutes.save, { body: { kind: 'channels', choice } }));
}

export const setupActions: HomeSetupActions = {
  onChoice: (choice) => void choose(choice),
  onConnectWhatsApp: () => whatsappSettingsActions.onConnect(),
  onConnectInstagram: (login) => instagramSettingsActions.onConnect(login, { returnTo: 'inicio' }),
  onGo: go,
  onDraft: (change) => {
    if (!flow) return;
    flow.draft = { ...flow.draft, ...change };
    error = '';
    redraw();
  },
  onSave: async () => {
    if (!flow) return false;
    const context = setupContext(flow.home);
    const step = context.steps.find((entry) => entry.id === flow!.at);
    if (!step) return false;
    const body = stepInput(step, flow.draft, context);
    if (!body) return true;
    const saved = await send(() => callApi(workspaceSetupRoutes.save, { body }));
    if (saved && flow) {
      // Volta com os itens já cadastrados: abrir o passo de novo muda os mesmos.
      const stored = savedDraft(step.kind, setupContext(flow.home));
      flow.draft = { ...flow.draft, ...stored };
    }
    return saved;
  },
  onNext: () => {
    if (!flow) return;
    const { at } = flow;
    flow.skipped = flow.skipped.filter((id) => id !== at);
    go(nextPlace(setupContext(flow.home), flow.skipped, at));
  },
  onSkip: () => {
    if (!flow) return;
    const { at } = flow;
    flow.skipped = [...flow.skipped.filter((id) => id !== at), at];
    const next = nextPlace(setupContext(flow.home), flow.skipped, at);
    if (next === at) showToast('A IA precisa desta resposta para atender.', 'amber');
    go(next);
  },
  onStart: () => {
    void send(() => callApi(workspaceSetupRoutes.start)).then((started) => {
      if (started) showToast('A IA está atendendo.', 'emerald');
    });
  },
};
