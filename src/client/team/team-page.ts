import { workspacePath } from '../../shared/dashboard-navigation';
import type { NavigationOptions } from '../core/dashboard-location';
import { dashboardMounts } from '../dashboard/mounts';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { teamRoutes, type TeamDetailsResponse } from '../../account/team-contract';
import { h } from 'preact';
import { mountScreen } from '../components';
import { TeamScreen, type Access, type InviteDraft } from './team-screen';
import type { TeamPerson } from './team-directory';
import type { TeamInviteSummary, TeamMemberSummary } from '../../shared/types';
import { showToast } from '../core/feedback';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { registerScreen } from '../core/screens';
import { registerPendingEdit } from '../core/pending-edits';
import { dashboardContext } from '../core/context';

let teamState: TeamDetailsResponse | null = null;
let slugCheckTimer: ReturnType<typeof setTimeout> | null = null;
let portalName = '';
let portalSlug = '';
let slugStatus = '';
let statusTone: 'neutral' | 'ok' | 'error' = 'neutral';
let lastInvite: { url: string; message: string } | undefined;
let editing: TeamMemberSummary | undefined;
let preselectedWorkspaceId: string | undefined;
let inviteDirty = false;
const busy = { portal: false, invite: false, member: false };

function displaySuffix(baseDomain: string): string {
  const host = typeof location !== 'undefined' ? location.hostname.toLowerCase() : '';
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return `.localhost${location.port ? `:${location.port}` : ''}`;
  }
  return `.${baseDomain || 'pazo.dev'}`;
}

function workspaceLabels(allWorkspaces: boolean, workspaceIds: string[]): string {
  if (allWorkspaces) return 'Todos os negócios';
  const map = new Map((teamState?.workspaces ?? []).map((w) => [w.id, w.name]));
  const names = workspaceIds.map((id) => map.get(id)).filter((n): n is string => Boolean(n));
  if (!names.length) return 'Nenhum negócio ativo';
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

const person = (
  entry: (TeamMemberSummary | TeamInviteSummary) & { expired?: boolean },
): TeamPerson => ({
  id: entry.id,
  name: entry.name,
  email: entry.email,
  role: entry.role,
  workspaces: workspaceLabels(entry.all_workspaces, entry.workspace_ids),
  expired: entry.expired,
});

/** Negócio que trouxe a pessoa até aqui (`?negocio=`). */
function origin() {
  const from = teamState?.workspaces.find((item) => item.id === preselectedWorkspaceId);
  const userSlug = dashboardContext.userSlug;
  if (!from?.slug || !userSlug) return undefined;
  return {
    name: from.name,
    href: workspacePath(userSlug, from.slug),
    teamHref: workspacePath(userSlug, from.slug, 'pessoas'),
  };
}

function draw() {
  const root = dashboardMounts.teamRoot;
  if (!root) return;
  mountScreen(
    root,
    h(TeamScreen, {
      active: Boolean(teamState?.team),
      url: teamState?.portalUrl || '',
      name: portalName,
      slug: portalSlug,
      suffix: displaySuffix(teamState?.baseDomain || 'pazo.dev'),
      status: slugStatus,
      tone: statusTone,
      invite: lastInvite,
      preselectedWorkspaceId,
      origin: origin(),
      editing,
      busy,
      workspaces: teamState?.workspaces ?? [],
      members: (teamState?.members ?? []).map(person),
      invites: (teamState?.invites ?? []).map(person),
      onInviteDirty: (dirty) => {
        inviteDirty = dirty;
      },
      onName: (value) => {
        portalName = value;
        draw();
      },
      onSlug: (value) => {
        portalSlug = value.toLowerCase().replace(/[^a-z0-9-]/g, '');
        scheduleSlugCheck(portalSlug);
      },
      onClose: () => {
        editing = undefined;
        draw();
      },
      onPortal: handleSaveTeamPortal,
      onCopy: copyText,
      onInvite: handleSendTeamInvite,
      onEdit: handleSaveTeamMemberEdit,
      onAction: (action, id) => {
        if (action === 'edit-member') {
          editing = teamState?.members.find((m) => m.id === id);
          draw();
        } else if (action === 'revoke-member') void handleRevokeTeamMember(id);
        else if (action === 'resend-invite') void handleResendTeamInvite(id);
        else void handleCancelTeamInvite(id);
      },
    }),
  );
}

function setSlugStatus(message: string, tone: typeof statusTone = 'neutral') {
  slugStatus = message;
  statusTone = tone;
  draw();
}

async function loadTeamView(options?: unknown) {
  preselectedWorkspaceId = (options as NavigationOptions | undefined)?.businessId;
  try {
    teamState = await callApi(teamRoutes.details, {
      fallbackError: 'Não foi possível abrir Pessoas e acessos.',
    });
    portalName = teamState.team?.name || '';
    portalSlug = teamState.team?.slug || '';
    setSlugStatus('');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (err instanceof ApiError && err.status === 403) {
      showToast('Só quem criou a conta pode convidar pessoas.', 'amber');
      return;
    }
    showToast(
      err instanceof Error ? err.message : 'Não foi possível abrir Pessoas e acessos.',
      'rose',
    );
  }
}

function scheduleSlugCheck(slug: string) {
  if (slugCheckTimer) clearTimeout(slugCheckTimer);
  const clean = slug.trim().toLowerCase();
  if (!clean) {
    setSlugStatus('Escolha um endereço com 3 letras ou mais.', 'neutral');
    return;
  }
  if (teamState?.team && teamState.team.slug === clean) {
    setSlugStatus('');
    return;
  }
  setSlugStatus('Vendo se está livre…', 'neutral');
  slugCheckTimer = setTimeout(async () => {
    try {
      const data = await callApi(teamRoutes.checkSlug, { query: { slug: clean } });
      const currentInput = portalSlug.trim().toLowerCase();
      if (currentInput !== clean) return;
      if (data.available) {
        const suffix = displaySuffix(teamState?.baseDomain || 'pazo.dev');
        setSlugStatus(`Livre: ${data.slug}${suffix}`, 'ok');
      } else {
        setSlugStatus(data.error || 'Este endereço não está livre.', 'error');
      }
    } catch {
      if (portalSlug !== clean) return;
      setSlugStatus('Não deu para ver agora se está livre.', 'neutral');
    }
  }, 260);
}

async function submitTeamPortal(name: string, slug: string, confirmSlugChange: boolean) {
  if (busy.portal) return;
  busy.portal = true;
  draw();
  try {
    await callApi(teamRoutes.savePortal, {
      body: { name, slug, confirmSlugChange },
      fallbackError: 'Não foi possível salvar o endereço.',
    });
    showToast('Endereço atualizado.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Não foi possível salvar o endereço.', 'rose');
  } finally {
    busy.portal = false;
    draw();
  }
}

async function handleSaveTeamPortal() {
  const name = portalName.trim();
  const slug = portalSlug.trim().toLowerCase();
  if (name.length < 2) {
    showToast('Dê um nome com 2 letras ou mais.', 'amber');
    return;
  }
  if (slug.length < 3) {
    showToast('Escolha um endereço com 3 letras ou mais.', 'amber');
    return;
  }

  const slugChanging = Boolean(teamState?.team && teamState.team.slug !== slug);
  if (slugChanging) {
    const suffix = displaySuffix(teamState?.baseDomain || 'pazo.dev');
    await runConfirmedAction(
      {
        title: 'Trocar o endereço da equipe?',
        message: `O endereço antigo (${teamState!.team!.slug}${suffix}) para de funcionar na hora.\nAvise a equipe do novo: ${slug}${suffix}. Convites já enviados precisam ser reenviados.`,
        action: 'Trocar endereço',
        danger: true,
      },
      () => submitTeamPortal(name, slug, true),
    );
    return;
  }

  await submitTeamPortal(name, slug, false);
}

async function copyText(value: string, successMsg: string) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    showToast(successMsg, 'emerald');
  } catch {
    showToast('Copie o link exibido na tela.', 'amber');
  }
}

function showGeneratedInviteBanner(email: string, url: string, emailSent: boolean) {
  lastInvite = {
    url,
    message: emailSent
      ? `Convite enviado por e-mail para ${email}. Se preferir, copie o link:`
      : `Convite criado para ${email}. O e-mail não saiu: copie o link e mande para a pessoa.`,
  };
  draw();
}

async function submitTeamInvite(draft: InviteDraft): Promise<boolean> {
  const name = draft.name.trim();
  const email = draft.email.trim().toLowerCase();
  const { role, all_workspaces: allWorkspaces } = draft;
  const workspaceIds = allWorkspaces ? [] : draft.workspace_ids;
  if (busy.invite) return false;
  busy.invite = true;
  draw();

  try {
    const data = await callApi(teamRoutes.createInvite, {
      body: { name, email, role, all_workspaces: allWorkspaces, workspace_ids: workspaceIds },
      fallbackError: 'Não foi possível enviar o convite.',
    });

    showGeneratedInviteBanner(email, data.inviteUrl, data.emailSent);
    showToast(
      data.emailSent ? 'Convite enviado por e-mail!' : 'Convite criado. Falta mandar o link.',
      'emerald',
    );
    inviteDirty = false;
    await loadTeamView();
    void loadSidebarWorkspaces();
    return true;
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao enviar convite.', 'rose');
    return false;
  } finally {
    busy.invite = false;
    draw();
  }
}

async function handleSendTeamInvite(draft: InviteDraft) {
  const { all_workspaces: allWorkspaces } = draft;
  const workspaceIds = allWorkspaces ? [] : draft.workspace_ids;
  if (!allWorkspaces && workspaceIds.length === 0) {
    showToast('Selecione pelo menos um negócio ou marque "Todos os negócios".', 'amber');
    return false;
  }
  if (allWorkspaces) {
    let sent = false;
    await runConfirmedAction(
      {
        title: 'Liberar todos os seus negócios?',
        message: 'Esta pessoa vai ver todos os negócios de agora e os que você criar depois.',
        action: 'Enviar convite',
        danger: true,
      },
      async () => {
        sent = await submitTeamInvite(draft);
      },
    );
    return sent;
  }
  return submitTeamInvite(draft);
}

async function handleResendTeamInvite(inviteId: string) {
  try {
    const data = await callApi(teamRoutes.resendInvite, {
      params: { inviteId },
      fallbackError: 'Não foi possível reenviar o convite.',
    });
    showGeneratedInviteBanner(data.invite.email, data.inviteUrl, data.emailSent);
    showToast(data.emailSent ? 'Convite reenviado.' : 'Novo link criado. Falta mandar.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao reenviar convite.', 'rose');
  }
}

async function handleCancelTeamInvite(inviteId: string) {
  await runConfirmedAction(
    {
      title: 'Cancelar convite?',
      message: 'O link que você enviou para de funcionar.',
      action: 'Cancelar convite',
      danger: true,
    },
    async () => {
      try {
        await callApi(teamRoutes.cancelInvite, {
          params: { inviteId },
          fallbackError: 'Erro ao cancelar convite.',
        });
        showToast('Convite cancelado.', 'emerald');
        await loadTeamView();
        void loadSidebarWorkspaces();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao cancelar convite.', 'rose');
      }
    },
  );
}

async function submitTeamMemberEdit(memberId: string, access: Access) {
  const { role, all_workspaces: allWorkspaces } = access;
  const workspaceIds = allWorkspaces ? [] : access.workspace_ids;
  if (busy.member) return;
  busy.member = true;
  draw();

  try {
    await callApi(teamRoutes.updateMember, {
      params: { memberId },
      body: { role, all_workspaces: allWorkspaces, workspace_ids: workspaceIds },
      fallbackError: 'Não foi possível atualizar o acesso.',
    });
    editing = undefined;
    showToast('Acesso atualizado.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Não foi possível atualizar o acesso.', 'rose');
  } finally {
    busy.member = false;
    draw();
  }
}

async function handleSaveTeamMemberEdit(memberId: string, access: Access) {
  const { all_workspaces: allWorkspaces } = access;
  const workspaceIds = allWorkspaces ? [] : access.workspace_ids;
  if (!allWorkspaces && workspaceIds.length === 0) {
    showToast('Selecione pelo menos um negócio ou marque "Todos os negócios".', 'amber');
    return;
  }
  const previous = teamState?.members.find((m) => m.id === memberId);
  if (allWorkspaces && !previous?.all_workspaces) {
    await runConfirmedAction(
      {
        title: 'Liberar todos os seus negócios?',
        message: `${previous?.name ?? 'Esta pessoa'} vai ver todos os negócios de agora e os que você criar depois.`,
        action: 'Liberar todos',
        danger: true,
      },
      () => submitTeamMemberEdit(memberId, access),
    );
    return;
  }
  await submitTeamMemberEdit(memberId, access);
}

async function handleRevokeTeamMember(memberId: string) {
  const member = teamState?.members.find((m) => m.id === memberId);
  await runConfirmedAction(
    {
      title: `Remover o acesso de ${member?.name || 'esta pessoa'}?`,
      message: 'A pessoa sai na hora e não entra mais por este endereço.',
      action: 'Remover acesso',
      danger: true,
    },
    async () => {
      try {
        await callApi(teamRoutes.revokeMember, {
          params: { memberId },
          fallbackError: 'Não foi possível remover o acesso.',
        });
        showToast('Acesso removido.', 'emerald');
        await loadTeamView();
        void loadSidebarWorkspaces();
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Não foi possível remover o acesso.',
          'rose',
        );
      }
    },
  );
}

registerPendingEdit({
  id: 'team-invite',
  screenKey: 'acessos',
  sectionLabel: 'Convite',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  isDirty: () => inviteDirty,
  isSaving: () => busy.invite,
  canSave: () => false,
  save: async () => false,
  discard: () => {
    inviteDirty = false;
    draw();
  },
  guardTabChange: true,
});

registerScreen('acessos', loadTeamView);
