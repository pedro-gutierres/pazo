import { dashboardMounts } from '../dashboard/mounts';
import { ApiError, apiFetch, apiJson } from '../core/fetch';
import {
  slugifyTeamName,
  type TeamDetailsResponse,
  type TeamSlugAvailabilityResponse,
} from '../../account/team-contract';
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
let slugEditedManually = false;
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
        if (!teamState?.team && !slugEditedManually) {
          portalSlug = slugifyTeamName(value);
          scheduleSlugCheck(portalSlug);
        } else draw();
      },
      onSlug: (value) => {
        slugEditedManually = true;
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
  const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const optBusiness =
    options && typeof options === 'object' && 'businessId' in options
      ? String((options as { businessId?: string }).businessId ?? '')
      : '';
  preselectedWorkspaceId = optBusiness || params.get('negocio') || undefined;
  try {
    teamState = await apiJson<TeamDetailsResponse>(
      '/api/team',
      undefined,
      'Não foi possível carregar os dados da equipe.',
    );
    slugEditedManually = Boolean(teamState.team);
    portalName = teamState.team?.name || '';
    portalSlug = teamState.team?.slug || '';
    setSlugStatus(
      teamState.team
        ? `Portal ativo em ${portalSlug}${displaySuffix(teamState.baseDomain)}`
        : 'O endereço será preenchido automaticamente a partir do nome da equipe.',
      teamState.team ? 'ok' : 'neutral',
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (err instanceof ApiError && err.status === 403) {
      showToast(
        'A gestão da equipe está disponível apenas para o titular no painel principal.',
        'amber',
      );
      return;
    }
    showToast(err instanceof Error ? err.message : 'Erro ao carregar a página Equipe.', 'rose');
  }
}

function scheduleSlugCheck(slug: string) {
  if (slugCheckTimer) clearTimeout(slugCheckTimer);
  const clean = slug.trim().toLowerCase();
  if (!clean) {
    setSlugStatus('Digite um endereço válido (mínimo 3 caracteres).', 'neutral');
    return;
  }
  if (teamState?.team && teamState.team.slug === clean) {
    setSlugStatus(`Portal ativo em ${clean}${displaySuffix(teamState.baseDomain)}`, 'ok');
    return;
  }
  setSlugStatus('Verificando disponibilidade…', 'neutral');
  slugCheckTimer = setTimeout(async () => {
    try {
      const data = await apiJson<TeamSlugAvailabilityResponse>(
        '/api/team/slug-check?slug=' + encodeURIComponent(clean),
      );
      const currentInput = portalSlug.trim().toLowerCase();
      if (currentInput !== clean) return;
      if (data.available) {
        const suffix = displaySuffix(teamState?.baseDomain || 'pazo.dev');
        setSlugStatus(`Disponível: ${data.slug}${suffix}`, 'ok');
      } else {
        setSlugStatus(data.error || 'Endereço indisponível.', 'error');
      }
    } catch {
      if (portalSlug !== clean) return;
      setSlugStatus('Não foi possível verificar disponibilidade agora.', 'neutral');
    }
  }, 260);
}

async function submitTeamPortal(name: string, slug: string, confirmSlugChange: boolean) {
  if (busy.portal) return;
  busy.portal = true;
  draw();
  try {
    const res = await apiFetch('/api/team', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, slug, confirmSlugChange }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível salvar o portal da equipe.');
    showToast(
      data.created ? 'Portal da equipe criado!' : 'Portal da equipe atualizado.',
      'emerald',
    );
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao salvar portal da equipe.', 'rose');
  } finally {
    busy.portal = false;
    draw();
  }
}

async function handleSaveTeamPortal() {
  const name = portalName.trim();
  const slug = portalSlug.trim().toLowerCase();
  if (name.length < 2) {
    showToast('Informe o nome da equipe (mínimo 2 caracteres).', 'amber');
    return;
  }
  if (slug.length < 3) {
    showToast('Informe um subdomínio válido (mínimo 3 caracteres).', 'amber');
    return;
  }

  const slugChanging = Boolean(teamState?.team && teamState.team.slug !== slug);
  if (slugChanging) {
    const suffix = displaySuffix(teamState?.baseDomain || 'pazo.dev');
    await runConfirmedAction(
      {
        title: 'Alterar endereço do portal da equipe?',
        message: `O endereço antigo (${teamState!.team!.slug}${suffix}) deixará de funcionar imediatamente.\nOs membros deverão acessar pelo novo endereço: ${slug}${suffix}.`,
        action: 'Confirmar novo endereço',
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
      ? `Convite enviado por e-mail para ${email}. Você também pode copiar o link abaixo:`
      : `Convite criado para ${email}. Copie o link abaixo e envie para o convidado:`,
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
    const res = await apiFetch('/api/team/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        email,
        role,
        all_workspaces: allWorkspaces,
        workspace_ids: workspaceIds,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível enviar o convite.');

    if (data.inviteUrl) showGeneratedInviteBanner(email, data.inviteUrl, Boolean(data.emailSent));
    showToast(
      data.emailSent ? 'Convite enviado por e-mail!' : 'Convite gerado com sucesso!',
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
        title: 'Liberar todos os negócios da conta?',
        message:
          'Esta pessoa terá acesso a todos os negócios atuais e também aos novos negócios que você criar no futuro.',
        action: 'Enviar convite global',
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
    const res = await apiFetch('/api/team/invites/' + encodeURIComponent(inviteId) + '/resend', {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível reenviar o convite.');
    if (data.inviteUrl && data.invite?.email) {
      showGeneratedInviteBanner(data.invite.email, data.inviteUrl, Boolean(data.emailSent));
    }
    showToast('Novo link de convite gerado e reenviado.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao reenviar convite.', 'rose');
  }
}

async function handleCancelTeamInvite(inviteId: string) {
  await runConfirmedAction(
    {
      title: 'Cancelar convite?',
      message: 'O link enviado anteriormente deixará de funcionar.',
      action: 'Cancelar convite',
      danger: true,
    },
    async () => {
      try {
        const res = await apiFetch('/api/team/invites/' + encodeURIComponent(inviteId), {
          method: 'DELETE',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao cancelar convite.');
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
    const res = await apiFetch('/api/team/members/' + encodeURIComponent(memberId), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role, all_workspaces: allWorkspaces, workspace_ids: workspaceIds }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível atualizar o membro.');
    editing = undefined;
    showToast('Permissões do membro atualizadas.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao atualizar membro.', 'rose');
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
        title: 'Liberar todos os negócios da conta?',
        message: `${previous?.name ?? 'Este membro'} terá acesso a todos os negócios atuais e aos novos negócios criados no futuro.`,
        action: 'Confirmar acesso global',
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
  const scopeLabel = member
    ? workspaceLabels(member.all_workspaces, member.workspace_ids)
    : 'a equipe';
  const roleLabel = member?.role === 'admin' ? 'Gestor' : 'Atendente';
  await runConfirmedAction(
    {
      title: 'Revogar acesso do membro?',
      message: `${member ? `${member.name} (${member.email}) — ${roleLabel} em ${scopeLabel}` : 'Este usuário'} perderá acesso imediatamente ao portal da equipe.`,
      action: 'Revogar acesso',
      danger: true,
    },
    async () => {
      try {
        const res = await apiFetch('/api/team/members/' + encodeURIComponent(memberId), {
          method: 'DELETE',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Não foi possível revogar o acesso.');
        showToast('Acesso revogado imediatamente.', 'emerald');
        await loadTeamView();
        void loadSidebarWorkspaces();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao revogar membro.', 'rose');
      }
    },
  );
}

registerPendingEdit({
  id: 'team-invite',
  screenKey: 'acessos',
  sectionLabel: 'Convite de equipe',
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
