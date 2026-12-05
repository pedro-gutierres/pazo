import { dashboardMounts } from '../dashboard/mounts';
import { apiFetch } from '../core/fetch';
import { effect } from '@preact/signals';
import { h } from 'preact';
import { mountScreen } from '../components';
import { showToast } from '../core/feedback';
import { currentAccess, currentUser, professionals } from '../core/state';
import { isSoloWorkspace } from '../core/workspace-permissions';
import { today } from '../ui/ui';
import type { AgendaBlock } from './blocks-list';
import {
  type BlockDraft,
  type BlocksActions,
  BlocksSection,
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
  if (list.some((professional) => String(professional.id) === draft.professionalId)) return;
  const first = list[0];
  draft = { ...draft, professionalId: first ? String(first.id) : '' };
}

function locked() {
  const access = currentAccess.value;
  return (
    access !== null && (!access.modules?.agenda || currentUser.value?.canManageWorkspace !== true)
  );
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
  const response = await apiFetch('/api/agenda/blocks');
  if (!response.ok) return;
  const data = await response.json();
  if (current !== request) return;
  blocks = data.blocks;
  renderAgendaBlocks();
}

async function removeAgendaBlock(block: AgendaBlock) {
  try {
    const res = await apiFetch('/api/agenda/blocks', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: block.id }),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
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
    const response = await apiFetch('/api/agenda/blocks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        professionalId: Number(draft.professionalId),
        startsAt: period.startsAt,
        endsAt: period.endsAt,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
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
