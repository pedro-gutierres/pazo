import { slugifyTeamName } from '../account/team-slug';
import { html, renderHtml, type TrustedHtml } from './html';
import type {
  AccountTeamRecord,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamRole,
} from '../shared/types';

interface TeamWorkspaceOption {
  id: string;
  slug: string;
  name: string;
  created_at: string;
}

interface TeamDetailsResponse {
  team: AccountTeamRecord | null;
  portalUrl: string | null;
  baseDomain: string;
  workspaces: TeamWorkspaceOption[];
  members: TeamMemberSummary[];
  invites: (TeamInviteSummary & { expired?: boolean })[];
}

let teamState: TeamDetailsResponse | null = null;
let slugEditedManually = false;
let slugCheckTimer: ReturnType<typeof setTimeout> | null = null;
let lastGeneratedInviteUrl = '';

function displaySuffix(baseDomain: string): string {
  const host = typeof location !== 'undefined' ? location.hostname.toLowerCase() : '';
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return `.localhost${location.port ? `:${location.port}` : ''}`;
  }
  return `.${baseDomain || 'pazo.dev'}`;
}

function setSlugStatus(message: string, tone: 'neutral' | 'ok' | 'error' = 'neutral') {
  const el = document.getElementById('teamSlugStatus');
  if (!el) return;
  el.textContent = message;
  el.classList.remove(
    'text-emerald-600',
    'dark:text-emerald-400',
    'text-rose-600',
    'dark:text-rose-400',
    'text-pazo-muted',
  );
  if (tone === 'ok') el.classList.add('text-emerald-600', 'dark:text-emerald-400');
  else if (tone === 'error') el.classList.add('text-rose-600', 'dark:text-rose-400');
  else el.classList.add('text-pazo-muted');
}

function workspaceLabels(allWorkspaces: boolean, workspaceIds: string[]): string {
  if (allWorkspaces) return 'Todos os workspaces';
  const map = new Map((teamState?.workspaces ?? []).map((w) => [w.id, w.name]));
  const names = workspaceIds.map((id) => map.get(id)).filter((n): n is string => Boolean(n));
  if (!names.length) return 'Nenhum workspace ativo';
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

function roleBadgeHtml(role: TeamRole): TrustedHtml {
  if (role === 'admin') {
    return html`<span
      class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400"
      >Gestor</span
    >`;
  }
  return html`<span
    class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
    >Atendente</span
  >`;
}

function renderWorkspaceCheckboxes(containerId: string, nameAttr: string, selectedIds: string[]) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const workspaces = teamState?.workspaces ?? [];
  if (!workspaces.length) {
    renderHtml(
      container,
      html`<p class="pazo-field-hint col-span-full m-0">Nenhum workspace ativo cadastrado ainda.</p>`,
    );
    return;
  }
  const selectedSet = new Set(selectedIds);
  renderHtml(
    container,
    html`${workspaces.map((ws) => {
      const checked = selectedSet.has(ws.id);
      return html`<label
        class="pazo-checkbox-line cursor-pointer text-pazo-text p-2 rounded-lg border border-pazo-line bg-pazo-soft/50"
      >
        ${
          checked
            ? html`<input type="checkbox" name="${nameAttr}" value="${ws.id}" checked />`
            : html`<input type="checkbox" name="${nameAttr}" value="${ws.id}" />`
        }
        <span class="truncate">${ws.name}</span>
      </label>`;
    })}`,
  );
}

function syncTeamInviteWorkspaceScope() {
  const allCheck = document.getElementById('teamInviteAllWorkspaces') as HTMLInputElement | null;
  const list = document.getElementById('teamInviteWorkspacesList');
  if (!allCheck || !list) return;
  list.classList.toggle('hidden', allCheck.checked);
}

function syncTeamEditWorkspaceScope() {
  const allCheck = document.getElementById('teamEditAllWorkspaces') as HTMLInputElement | null;
  const list = document.getElementById('teamEditWorkspacesList');
  if (!allCheck || !list) return;
  list.classList.toggle('hidden', allCheck.checked);
}

function renderTeamDirectory() {
  const membersBody = document.getElementById('teamMembersTableBody');
  const membersCount = document.getElementById('teamMembersCount');
  const invitesSection = document.getElementById('teamInvitesSection');
  const invitesBody = document.getElementById('teamInvitesTableBody');
  const invitesCount = document.getElementById('teamInvitesCount');

  const members = teamState?.members ?? [];
  const invites = teamState?.invites ?? [];

  if (membersCount) membersCount.textContent = String(members.length);
  if (membersBody) {
    if (!members.length) {
      renderHtml(
        membersBody,
        html`<tr>
          <td colspan="4" class="py-6 text-center text-pazo-muted">
            Nenhum membro ativo na equipe ainda.
          </td>
        </tr>`,
      );
    } else {
      renderHtml(
        membersBody,
        html`${members.map(
          (m) => html`<tr class="hover:bg-pazo-soft/60 transition">
            <td class="py-3 px-4">
              <div class="font-semibold text-pazo-text">${m.name || '—'}</div>
              <div class="text-[11px] text-pazo-muted">${m.email}</div>
            </td>
            <td class="py-3 px-4">${roleBadgeHtml(m.role)}</td>
            <td class="py-3 px-4 text-pazo-muted">
              ${workspaceLabels(m.all_workspaces, m.workspace_ids)}
            </td>
            <td class="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
              <button
                type="button"
                class="pazo-secondary py-1 px-2.5 text-[11px]"
                data-team-action="edit-member"
                data-member-id="${m.id}"
              >
                Editar
              </button>
              <button
                type="button"
                class="px-2.5 py-1 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-semibold text-[11px] transition"
                data-team-action="revoke-member"
                data-member-id="${m.id}"
              >
                Revogar
              </button>
            </td>
          </tr>`,
        )}`,
      );
    }
  }

  if (invitesCount) invitesCount.textContent = String(invites.length);
  if (invitesSection) invitesSection.classList.toggle('hidden', invites.length === 0);
  if (invitesBody) {
    renderHtml(
      invitesBody,
      html`${invites.map(
        (inv) => html`<tr class="hover:bg-pazo-soft/60 transition">
          <td class="py-3 px-4">
            <div class="font-semibold text-pazo-text flex items-center gap-2">
              <span>${inv.name || '—'}</span>
              ${
                inv.expired
                  ? html`<span
                    class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300"
                    >Expirado</span
                  >`
                  : ''
              }
            </div>
            <div class="text-[11px] text-pazo-muted">${inv.email}</div>
          </td>
          <td class="py-3 px-4">${roleBadgeHtml(inv.role)}</td>
          <td class="py-3 px-4 text-pazo-muted">
            ${workspaceLabels(inv.all_workspaces, inv.workspace_ids)}
          </td>
          <td class="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
            <button
              type="button"
              class="pazo-secondary py-1 px-2.5 text-[11px]"
              data-team-action="resend-invite"
              data-invite-id="${inv.id}"
            >
              Reenviar
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-semibold text-[11px] transition"
              data-team-action="cancel-invite"
              data-invite-id="${inv.id}"
            >
              Cancelar
            </button>
          </td>
        </tr>`,
      )}`,
    );
  }
}

function renderTeamState() {
  if (!teamState) return;
  const suffixEl = document.getElementById('teamDomainSuffix');
  if (suffixEl) suffixEl.textContent = displaySuffix(teamState.baseDomain);

  const nameInput = document.getElementById('teamNameInput') as HTMLInputElement | null;
  const slugInput = document.getElementById('teamSlugInput') as HTMLInputElement | null;
  const saveText = document.getElementById('btnSaveTeamPortalText');
  const linkBar = document.getElementById('teamPortalLinkBar');
  const urlText = document.getElementById('teamPortalUrlText');
  const openLink = document.getElementById('teamPortalOpenLink') as HTMLAnchorElement | null;
  const lockNotice = document.getElementById('teamInviteLockNotice');
  const inviteForm = document.getElementById('teamInviteForm');

  if (teamState.team) {
    slugEditedManually = true;
    if (nameInput) nameInput.value = teamState.team.name;
    if (slugInput) slugInput.value = teamState.team.slug;
    if (saveText) saveText.textContent = 'Salvar alterações';
    if (linkBar) linkBar.classList.remove('hidden');
    if (urlText && teamState.portalUrl) urlText.textContent = teamState.portalUrl;
    if (openLink && teamState.portalUrl) openLink.href = teamState.portalUrl;
    if (lockNotice) lockNotice.classList.add('hidden');
    if (inviteForm) inviteForm.classList.remove('hidden');
    setSlugStatus(
      `Portal ativo em ${teamState.team.slug}${displaySuffix(teamState.baseDomain)}`,
      'ok',
    );
  } else {
    slugEditedManually = false;
    if (saveText) saveText.textContent = 'Criar portal da equipe';
    if (linkBar) linkBar.classList.add('hidden');
    if (lockNotice) lockNotice.classList.remove('hidden');
    if (inviteForm) inviteForm.classList.add('hidden');
    setSlugStatus(
      'O endereço será preenchido automaticamente a partir do nome da equipe.',
      'neutral',
    );
  }

  renderWorkspaceCheckboxes('teamInviteWorkspacesList', 'teamInviteWorkspaceIds', []);
  syncTeamInviteWorkspaceScope();
  renderTeamDirectory();
}

async function loadTeamView() {
  try {
    const res = await fetch('/api/team');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (res.status === 403) {
      showToast(
        'A gestão da equipe está disponível apenas para o titular no painel principal.',
        'amber',
      );
      return;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível carregar os dados da equipe.');
    teamState = data as TeamDetailsResponse;
    renderTeamState();
  } catch (err) {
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
      const res = await fetch('/api/team/slug-check?slug=' + encodeURIComponent(clean));
      const data = await res.json();
      const currentInput = (
        document.getElementById('teamSlugInput') as HTMLInputElement | null
      )?.value
        .trim()
        .toLowerCase();
      if (currentInput !== clean) return;
      if (data.available) {
        const suffix = displaySuffix(teamState?.baseDomain || 'pazo.dev');
        setSlugStatus(`Disponível: ${data.slug}${suffix}`, 'ok');
      } else {
        setSlugStatus(data.error || 'Endereço indisponível.', 'error');
      }
    } catch {
      setSlugStatus('Não foi possível verificar disponibilidade agora.', 'neutral');
    }
  }, 260);
}

function handleTeamNameInput() {
  const nameInput = document.getElementById('teamNameInput') as HTMLInputElement | null;
  const slugInput = document.getElementById('teamSlugInput') as HTMLInputElement | null;
  if (!nameInput || !slugInput) return;
  if (!teamState?.team && !slugEditedManually) {
    const derived = slugifyTeamName(nameInput.value);
    slugInput.value = derived;
    scheduleSlugCheck(derived);
  }
}

function handleTeamSlugInput() {
  const slugInput = document.getElementById('teamSlugInput') as HTMLInputElement | null;
  if (!slugInput) return;
  slugEditedManually = true;
  const normalized = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (normalized !== slugInput.value) slugInput.value = normalized;
  scheduleSlugCheck(normalized);
}

async function submitTeamPortal(name: string, slug: string, confirmSlugChange: boolean) {
  const btn = document.getElementById('btnSaveTeamPortal') as HTMLButtonElement | null;
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/team', {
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
    if (btn) btn.disabled = false;
  }
}

async function handleSaveTeamPortal(event: Event) {
  event.preventDefault();
  const name = (
    (document.getElementById('teamNameInput') as HTMLInputElement | null)?.value || ''
  ).trim();
  const slug = ((document.getElementById('teamSlugInput') as HTMLInputElement | null)?.value || '')
    .trim()
    .toLowerCase();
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
    await window.pazoUI.runConfirmedAction(
      {
        title: 'Alterar endereço do portal da equipe?',
        message: `O endereço antigo (${teamState!.team!.slug}${suffix}) deixará de funcionar imediatamente.\nOs membros deverão acessar pelo novo endereço: ${slug}${suffix}.`,
        action: 'Confirmar novo endereço',
        danger: true,
        opener: document.getElementById('btnSaveTeamPortal') || undefined,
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

function copyTeamPortalUrl() {
  if (teamState?.portalUrl) {
    void copyText(teamState.portalUrl, 'Link do portal copiado!');
  }
}

function copyLastTeamInviteUrl() {
  if (lastGeneratedInviteUrl) {
    void copyText(lastGeneratedInviteUrl, 'Link do convite copiado!');
  }
}

function showGeneratedInviteBanner(email: string, inviteUrl: string, emailSent: boolean) {
  lastGeneratedInviteUrl = inviteUrl;
  const banner = document.getElementById('teamInviteLinkBanner');
  const msg = document.getElementById('teamInviteLinkMessage');
  const val = document.getElementById('teamInviteLinkValue');
  if (msg) {
    msg.textContent = emailSent
      ? `Convite enviado por e-mail para ${email}. Você também pode copiar o link abaixo:`
      : `Convite criado para ${email}. Copie o link abaixo e envie para o convidado:`;
  }
  if (val) val.textContent = inviteUrl;
  if (banner) banner.classList.remove('hidden');
}

async function handleSendTeamInvite(event: Event) {
  event.preventDefault();
  const nameInput = document.getElementById('teamInviteName') as HTMLInputElement | null;
  const emailInput = document.getElementById('teamInviteEmail') as HTMLInputElement | null;
  const allCheck = document.getElementById('teamInviteAllWorkspaces') as HTMLInputElement | null;
  const btn = document.getElementById('btnSendTeamInvite') as HTMLButtonElement | null;

  const name = (nameInput?.value || '').trim();
  const email = (emailInput?.value || '').trim().toLowerCase();
  const role = document.querySelector('input[name="teamInviteRole"]:checked')?.value || 'member';
  const allWorkspaces = allCheck?.checked === true;
  const workspaceIds = allWorkspaces
    ? []
    : Array.from(document.querySelectorAll('input[name="teamInviteWorkspaceIds"]:checked')).map(
        (el) => String(el.value),
      );

  if (!allWorkspaces && workspaceIds.length === 0) {
    showToast('Selecione pelo menos um workspace ou marque "Todos os workspaces".', 'amber');
    return;
  }

  if (btn?.disabled) return;
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/team/invites', {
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

    if (nameInput) nameInput.value = '';
    if (emailInput) emailInput.value = '';
    if (data.inviteUrl) showGeneratedInviteBanner(email, data.inviteUrl, Boolean(data.emailSent));
    showToast(
      data.emailSent ? 'Convite enviado por e-mail!' : 'Convite gerado com sucesso!',
      'emerald',
    );
    await loadTeamView();
    void window.loadSidebarWorkspaces?.();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao enviar convite.', 'rose');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleResendTeamInvite(inviteId: string) {
  try {
    const res = await fetch('/api/team/invites/' + encodeURIComponent(inviteId) + '/resend', {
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
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Cancelar convite?',
      message: 'O link enviado anteriormente deixará de funcionar.',
      action: 'Cancelar convite',
      danger: true,
    },
    async () => {
      try {
        const res = await fetch('/api/team/invites/' + encodeURIComponent(inviteId), {
          method: 'DELETE',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao cancelar convite.');
        showToast('Convite cancelado.', 'emerald');
        await loadTeamView();
        void window.loadSidebarWorkspaces?.();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao cancelar convite.', 'rose');
      }
    },
  );
}

function openTeamEditMemberModal(memberId: string) {
  const member = teamState?.members.find((m) => m.id === memberId);
  if (!member) return;
  const modal = document.getElementById('teamEditMemberModal');
  const idInput = document.getElementById('teamEditMemberId') as HTMLInputElement | null;
  const subtitle = document.getElementById('teamEditMemberSubtitle');
  const allCheck = document.getElementById('teamEditAllWorkspaces') as HTMLInputElement | null;

  if (idInput) idInput.value = member.id;
  if (subtitle) subtitle.textContent = `${member.name} · ${member.email}`;
  for (const radio of document.querySelectorAll('input[name="teamEditRole"]')) {
    radio.checked = radio.value === member.role;
  }
  if (allCheck) allCheck.checked = member.all_workspaces;
  renderWorkspaceCheckboxes('teamEditWorkspacesList', 'teamEditWorkspaceIds', member.workspace_ids);
  syncTeamEditWorkspaceScope();
  modal?.classList.remove('hidden');
}

function closeTeamEditMemberModal() {
  document.getElementById('teamEditMemberModal')?.classList.add('hidden');
}

async function handleSaveTeamMemberEdit(event: Event) {
  event.preventDefault();
  const memberId = (document.getElementById('teamEditMemberId') as HTMLInputElement | null)?.value;
  if (!memberId) return;
  const role = document.querySelector('input[name="teamEditRole"]:checked')?.value || 'member';
  const allWorkspaces =
    (document.getElementById('teamEditAllWorkspaces') as HTMLInputElement | null)?.checked === true;
  const workspaceIds = allWorkspaces
    ? []
    : Array.from(document.querySelectorAll('input[name="teamEditWorkspaceIds"]:checked')).map(
        (el) => String(el.value),
      );

  if (!allWorkspaces && workspaceIds.length === 0) {
    showToast('Selecione pelo menos um workspace ou marque "Todos os workspaces".', 'amber');
    return;
  }

  const btn = document.getElementById('btnSaveTeamMemberEdit') as HTMLButtonElement | null;
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/team/members/' + encodeURIComponent(memberId), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role, all_workspaces: allWorkspaces, workspace_ids: workspaceIds }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível atualizar o membro.');
    closeTeamEditMemberModal();
    showToast('Permissões do membro atualizadas.', 'emerald');
    await loadTeamView();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao atualizar membro.', 'rose');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleRevokeTeamMember(memberId: string) {
  const member = teamState?.members.find((m) => m.id === memberId);
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Revogar acesso do membro?',
      message: `${member ? `${member.name} (${member.email})` : 'Este usuário'} perderá acesso imediatamente ao portal da equipe.`,
      action: 'Revogar acesso',
      danger: true,
    },
    async () => {
      try {
        const res = await fetch('/api/team/members/' + encodeURIComponent(memberId), {
          method: 'DELETE',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Não foi possível revogar o acesso.');
        showToast('Acesso revogado imediatamente.', 'emerald');
        await loadTeamView();
        void window.loadSidebarWorkspaces?.();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao revogar membro.', 'rose');
      }
    },
  );
}

document.getElementById('teamPortalForm')?.addEventListener('submit', (event) => {
  void handleSaveTeamPortal(event);
});
document.getElementById('teamNameInput')?.addEventListener('input', () => {
  handleTeamNameInput();
});
document.getElementById('teamSlugInput')?.addEventListener('input', () => {
  handleTeamSlugInput();
});
document.getElementById('btnCopyTeamPortalUrl')?.addEventListener('click', () => {
  void copyTeamPortalUrl();
});
document.getElementById('teamInviteForm')?.addEventListener('submit', (event) => {
  void handleSendTeamInvite(event);
});
document.getElementById('teamInviteAllWorkspaces')?.addEventListener('change', () => {
  syncTeamInviteWorkspaceScope();
});
document.getElementById('btnCopyLastInviteLink')?.addEventListener('click', () => {
  void copyLastTeamInviteUrl();
});

const teamEditMemberModalEl = document.getElementById('teamEditMemberModal');
teamEditMemberModalEl?.addEventListener('click', (event) => {
  if (
    event.target === teamEditMemberModalEl ||
    (event.target instanceof Element && event.target.closest('[data-close-team-edit-modal]'))
  ) {
    closeTeamEditMemberModal();
  }
});
document.getElementById('teamEditMemberForm')?.addEventListener('submit', (event) => {
  void handleSaveTeamMemberEdit(event);
});
document.getElementById('teamEditAllWorkspaces')?.addEventListener('change', () => {
  syncTeamEditWorkspaceScope();
});

document.addEventListener('click', (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('[data-team-action]')
      : null;
  if (!button) return;
  const action = button.dataset.teamAction;
  const memberId = button.dataset.memberId;
  const inviteId = button.dataset.inviteId;
  if (action === 'edit-member' && memberId) openTeamEditMemberModal(memberId);
  else if (action === 'revoke-member' && memberId) void handleRevokeTeamMember(memberId);
  else if (action === 'resend-invite' && inviteId) void handleResendTeamInvite(inviteId);
  else if (action === 'cancel-invite' && inviteId) void handleCancelTeamInvite(inviteId);
});

Object.assign(window, {
  loadTeamView,
  handleTeamNameInput,
  handleTeamSlugInput,
  handleSaveTeamPortal,
  copyTeamPortalUrl,
  copyLastTeamInviteUrl,
  syncTeamInviteWorkspaceScope,
  handleSendTeamInvite,
  handleResendTeamInvite,
  handleCancelTeamInvite,
  openTeamEditMemberModal,
  closeTeamEditMemberModal,
  syncTeamEditWorkspaceScope,
  handleSaveTeamMemberEdit,
  handleRevokeTeamMember,
});
