import { dashboardMounts } from '../dashboard/mounts';
import { agendaBlockRoutes, type AgendaBlock } from '../../agenda/agenda-contract';
import { callApi } from '../core/api-client';
import { effect } from '@preact/signals';
import { h } from 'preact';
import { mountScreen } from '../components';
import { showToast } from '../core/feedback';
import { currentAccess, currentUser, professionals } from '../core/state';
import { isSoloWorkspace } from '../core/workspace-permissions';
import { today } from '../ui/ui';
import {
  type BlockDraft,
  type BlocksActions,
  BlocksSection,
  EVERYONE,
  blockPeriod,
  emptyBlockDraft,
  updateBlockDraft,
} from './blocks-section';

// Horários bloqueados da Agenda: o estado mora aqui e a seção é desenhada só a partir dele.
let blocks: AgendaBlock[] | null = null;
let draft: BlockDraft = { ...emptyBlockDraft };
let open = true;
let request = 0;

function activeProfessionals() {
  return professionals.value
    .filter((professional) => professional.active)
    .map((professional) => ({ id: professional.id, name: professional.name }));
}

/** Mantém o profissional escolhido se ainda estiver ativo; senão, o primeiro da lista. */
function pickProfessional(list: { id: number }[]) {
  if (draft.professionalId === EVERYONE && list.length > 1) return;
  if (list.some((professional) => String(professional.id) === draft.professionalId)) return;
  const first = list[0];
  draft = { ...draft, professionalId: first ? String(first.id) : '' };
}

function locked() {
  const access = currentAccess.value;
  return !access?.modules?.agenda || currentUser.value?.canManageWorkspace !== true;
}

const actions: BlocksActions = {
  onOpen() {
    open = true;
    draft = {
      ...draft,
      date: draft.date || today(),
      start: draft.start || '09:00',
      end: draft.end || '10:00',
    };
    renderAgendaBlocks();
    dashboardMounts.agendaBlocksSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onToggle(next) {
    open = next;
    renderAgendaBlocks();
  },
  onDraft(patch) {
    draft = updateBlockDraft(draft, patch);
    renderAgendaBlocks();
  },
  onSave: () => void saveAgendaBlock(),
  onRemove: (block) => void removeAgendaBlock(block),
};

/** Redesenha a seção com o acesso atual (chamada também quando o plano ou a permissão mudam). */
export function renderAgendaBlocks() {
  const root = dashboardMounts.agendaBlocksSection;
  if (!root) return;
  const list = activeProfessionals();
  pickProfessional(list);
  mountScreen(
    root,
    h(BlocksSection, {
      state: {
        professionals: list,
        blocks,
        solo: isSoloWorkspace(),
        locked: locked(),
        canRemove: Boolean(
          currentAccess.value?.can_prepare && currentUser.value?.canManageWorkspace,
        ),
        open,
        draft,
      },
      actions,
    }),
  );
}

export async function loadAgendaBlocks() {
  if (!dashboardMounts.agendaBlocksSection) return;
  const current = ++request;
  renderAgendaBlocks();
  const loaded = await callApi(agendaBlockRoutes.list).catch(() => null);
  if (!loaded || current !== request) return;
  blocks = loaded.blocks;
  renderAgendaBlocks();
}

async function removeAgendaBlock(block: AgendaBlock) {
  try {
    await callApi(agendaBlockRoutes.remove, {
      body: { id: block.id },
      fallbackError: 'Não foi possível remover o bloqueio.',
    });
    await loadAgendaBlocks();
  } catch (error) {
    showToast(
      error instanceof Error ? error.message : 'Não foi possível remover o bloqueio.',
      'rose',
    );
  }
}

async function saveAgendaBlock() {
  const period = blockPeriod(draft);
  if (!period.valid) return;
  try {
    await callApi(agendaBlockRoutes.create, {
      body: {
        ...(draft.professionalId === EVERYONE
          ? { everyone: true }
          : { professionalId: Number(draft.professionalId) }),
        startsAt: period.startsAt,
        endsAt: period.endsAt,
      },
      fallbackError: 'Não foi possível salvar o bloqueio.',
    });
    open = false;
    await loadAgendaBlocks();
    showToast('Horário bloqueado.', 'emerald');
  } catch (error) {
    showToast(
      error instanceof Error ? error.message : 'Não foi possível salvar o bloqueio.',
      'rose',
    );
  }
}

// Redesenha quando o acesso, a conta ou os profissionais mudam (e já desenha ao carregar).
if (typeof document !== 'undefined')
  effect(() => {
    void currentAccess.value;
    void currentUser.value;
    void professionals.value;
    renderAgendaBlocks();
  });
