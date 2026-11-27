import { loadInstagramStatus } from './instagram-connect';
// Workspace Settings, Team & WhatsApp Page Controller
import * as waConnect from './whatsapp-connect';

async function loadWorkspaceSettingsView() {
  try {
    const res = await fetch('/api/workspace/settings');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (res.status === 403) {
      showToast('Você não tem acesso às configurações deste negócio.', 'amber');
      selectNavigationTab('chat');
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erro ao carregar dados do negócio', 'rose');
      return;
    }

    const ws = data.workspace;
    const editName = document.getElementById('wsEditName') as HTMLInputElement | null;
    if (editName) editName.value = ws.name || '';
    const members = Array.isArray(data.members) ? data.members : [];
    const invites = Array.isArray(data.invites) ? data.invites : [];
    const hasOtherMembersOrInvites = members.some((m: any) => m.role !== 'owner') || invites.length > 0;
    window.setBusinessWorkspaceMeta?.({
      health: ws.modules?.health === true,
      hasOtherMembersOrInvites,
      activeProfessionalsCount: Number(ws.active_professionals_count ?? 0),
      modules: ws.modules,
    });
    for (const element of document.querySelectorAll('[data-module="health"]')) {
      if (element.closest?.('#viewWorkspaceSettings')) continue;
      element.classList.toggle('hidden', ws.modules?.health !== true);
    }

    renderWorkspaceMembers(members, invites);
  } catch (err) {
    console.error('Erro ao carregar configurações do workspace:', err);
    showToast('Erro de conexão ao carregar negócio', 'rose');
  }
}

function workspaceDisplayName(name) {
  return String(name || '').trim().split(/\s+/).slice(0, 2).join(' ') || '—';
}

function formatWorkspaceDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
}

function renderWorkspaceMembers(members, invites = []) {
  const tbody = document.getElementById('wsMembersTableBody');
  if (!tbody) return;

  if ((!members || members.length === 0) && !invites.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-neutral-400">Nenhum membro encontrado.</td></tr>';
    return;
  }

  const memberRows = members.map(m => {
    const isOwner = m.role === 'owner';
    const roleBadge = isOwner || m.role === 'admin'
      ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">Adm</span>'
      : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">Membro</span>';

    const actionBtn = isOwner
      ? '—'
      : `<button type="button" onclick="handleRevokeWorkspaceMember(${Number(m.user_id)})" class="px-2.5 py-1 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-bold text-xs transition">Revogar</button>`;

    return `
      <tr class="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition">
        <td class="py-3 px-4 font-bold text-neutral-900 dark:text-white">${escapeHtml(isOwner ? workspaceDisplayName(m.name) : (m.name || '—'))}</td>
        <td class="py-3 px-4 text-neutral-600 dark:text-neutral-300 text-[11px]">${escapeHtml(m.email || '—')}</td>
        <td class="py-3 px-4">${roleBadge}</td>
        <td class="py-3 px-4 text-neutral-400 text-[11px]">${formatWorkspaceDate(m.created_at)}</td>
        <td class="py-3 px-4 text-right">${actionBtn}</td>
      </tr>
    `;
  }).join('');
  const inviteRows = invites.map(invite => `
    <tr class="bg-amber-50/40 dark:bg-amber-950/10">
      <td class="py-3 px-4 text-neutral-500">Convite pendente</td>
      <td class="py-3 px-4 text-neutral-600 dark:text-neutral-300 text-[11px]">${escapeHtml(invite.email)}</td>
      <td class="py-3 px-4">${invite.role === 'admin' ? 'Adm' : 'Membro'}</td>
      <td class="py-3 px-4 text-neutral-400 text-[11px]">${formatWorkspaceDate(invite.created_at)}</td>
      <td class="py-3 px-4 text-right text-amber-700 dark:text-amber-400">Aguardando aceite</td>
    </tr>
  `).join('');
  tbody.innerHTML = memberRows + inviteRows;
}

async function handleUpdateWorkspaceName(event) {
  if (event) event.preventDefault();
  const btn = document.getElementById('btnSaveWsName') as HTMLButtonElement | null;
  const nameInput = document.getElementById('wsEditName') as HTMLInputElement | null;
  if (!nameInput) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Salvando...';
  }

  try {
    const res = await fetch('/api/workspace/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: nameInput.value.trim(),
        modules: {
          agenda: true,
          tracking: true,
          crm: true,
          followup: true,
          health: document.querySelector('input[name="wsHealthMode"]:checked')?.value === 'yes',
        },
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao atualizar nome do negócio.');
    await loadOnboarding();
    await loadClinicConfig();
    await loadWorkspaceSettingsView();
    await loadSidebarWorkspaces();
    showToast('Configurações do negócio salvas.', 'emerald');
    const topBadge = document.getElementById('topClinicNameBadge');
    if (topBadge) topBadge.innerText = nameInput.value.trim();
  } catch (err) {
    showToast(err.message, 'rose');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Salvar';
    }
  }
}

async function handleInviteWorkspaceMember(event) {
  event.preventDefault();
  const emailInput = document.getElementById('wsInviteEmail');
  const roleSelect = document.getElementById('wsInviteRole');
  const btn = document.getElementById('btnWsInviteSubmit');
  const feedback = document.getElementById('wsInviteFeedback');

  if (!emailInput || !btn) return;

  btn.disabled = true;
  btn.textContent = 'Enviando convite...';
  if (feedback) feedback.classList.add('hidden');

  try {
    const res = await fetch('/api/workspace/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: emailInput.value.trim(),
        role: roleSelect ? roleSelect.value : 'member'
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao enviar convite.');

    if (feedback) {
      feedback.className = 'p-2.5 rounded-lg text-xs bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800';
      feedback.textContent = data.message || 'Convite enviado com sucesso!';
      feedback.classList.remove('hidden');
    }
    showToast(data.message || 'Convite enviado!', 'emerald');
    emailInput.value = '';
    loadWorkspaceSettingsView();
  } catch (err) {
    if (feedback) {
      feedback.className = 'p-2.5 rounded-lg text-xs bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800';
      feedback.textContent = err.message;
      feedback.classList.remove('hidden');
    }
    showToast(err.message, 'rose');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-user-plus text-[11px]"></i><span>Liberar acesso</span>';
  }
}

async function handleRevokeWorkspaceMember(userId) {
  await window.pazoUI.runConfirmedAction({ title: 'Revogar acesso?', message: 'Este usuário perderá o acesso ao negócio.', action: 'Revogar acesso', danger: true }, async () => {
    try {
      const res = await fetch('/api/workspace/members/' + userId, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao revogar acesso.');
      showToast('Acesso revogado com sucesso.', 'emerald');
      loadWorkspaceSettingsView();
    } catch (err) {
      showToast(err.message, 'rose');
    }
  });
}

async function loadAccountWorkspaces() {
  const tbody = document.getElementById('accountWorkspacesTableBody');
  if (!tbody) return;

  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) return;
    const data = await res.json();
    renderAccountWorkspaces(data.workspaces || [], data.userSlug || window.__PAZO_CONTEXT__?.userSlug || '');
  } catch (err) {
    console.debug('Falha ao carregar workspaces da conta:', err);
  }
}

function renderAccountWorkspaces(workspaces, userSlug) {
  const tbody = document.getElementById('accountWorkspacesTableBody');
  if (!tbody) return;

  if (!workspaces || workspaces.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-neutral-400">Nenhum negócio encontrado.</td></tr>';
    return;
  }

  const activeWsSlug = window.__PAZO_CONTEXT__?.workspaceSlug || '';

  tbody.innerHTML = workspaces.map(ws => {
    const isCurrent = activeWsSlug && (activeWsSlug === ws.slug || activeWsSlug === ws.id);
    const isOwner = !!ws.is_owner;

    const accessBadge = isOwner || ws.role === 'admin'
      ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">Adm</span>'
      : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">Membro</span>';

    const ownerText = isOwner
      ? '<span class="text-neutral-500 font-medium">Você</span>'
      : `<span class="text-neutral-900 dark:text-white font-medium">${escapeHtml(workspaceDisplayName(ws.owner_name || 'Outro usuário'))}</span><span class="block text-[10px] text-neutral-400">${escapeHtml(ws.owner_email || '')}</span>`;

    const phoneText = ws.wa_configured
      ? `<span class="text-emerald-600 dark:text-emerald-400 text-[11px]"><i class="fa-brands fa-whatsapp mr-1"></i>${escapeHtml(ws.display_phone || 'Conectado')}</span>`
      : '<span class="text-neutral-400 text-xs">Não conectado</span>';

    const enterUrl = userSlug ? `/${userSlug}/${ws.slug || ws.id}` : `/${ws.slug || ws.id}`;

    const actionHtml = isCurrent
      ? '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500"><i class="fa-solid fa-check text-[10px]"></i> Atual</span>'
      : `<a href="${escapeHtml(enterUrl)}" class="pazo-primary inline-flex items-center gap-1.5 py-1.5 px-3 text-xs font-bold shadow-sm transition"><span>Acessar</span><i class="fa-solid fa-arrow-right text-[10px]"></i></a>`;

    return `
      <tr class="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition">
        <td class="py-3 px-4">
          <div class="font-bold text-neutral-900 dark:text-white">${escapeHtml(ws.name)}</div>
        </td>
        <td class="py-3 px-4">${accessBadge}</td>
        <td class="py-3 px-4">${ownerText}</td>
        <td class="py-3 px-4">${phoneText}</td>
        <td class="py-3 px-4 text-right">${actionHtml}</td>
      </tr>
    `;
  }).join('');
}

async function loadAccountInvites() {
  const list = document.getElementById('accountInvitesList');
  if (!list) return;
  try {
    const res = await fetch('/api/workspace/invites');
    if (!res.ok) throw new Error('Não foi possível carregar os convites.');
    const data = await res.json();
    renderAccountInvites(data.invites || []);
  } catch (err) {
    list.innerHTML = '<p class="text-xs text-rose-600">Não foi possível carregar os convites. Tente novamente.</p>';
  }
}

function renderAccountInvites(invites) {
  const list = document.getElementById('accountInvitesList');
  const count = document.getElementById('accountInvitesCount');
  if (!list) return;
  if (count) {
    count.textContent = String(invites.length);
    count.classList.toggle('hidden', invites.length === 0);
  }
  if (!invites.length) {
    list.innerHTML = '<p class="text-xs text-neutral-400">Você não tem convites pendentes.</p>';
    return;
  }
  list.innerHTML = invites.map(invite => `
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
      <div class="min-w-0">
        <p class="font-bold text-sm text-neutral-900 dark:text-white">${escapeHtml(invite.workspace_name)}</p>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Convite de ${escapeHtml(workspaceDisplayName(invite.invited_by_name))} · ${invite.role === 'admin' ? 'Adm' : 'Membro'} · ${formatWorkspaceDate(invite.created_at)}</p>
      </div>
      <button type="button" data-invite-id="${escapeHtml(invite.id)}" onclick="acceptAccountWorkspaceInvite(this)" class="pazo-primary px-4 py-2 text-xs font-bold shrink-0">Aceitar convite</button>
    </div>
  `).join('');
}

async function acceptAccountWorkspaceInvite(button) {
  const inviteId = button?.dataset.inviteId;
  if (!inviteId) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/workspace/invites/' + encodeURIComponent(inviteId) + '/accept', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível aceitar o convite.');
    await Promise.all([loadAccountInvites(), loadAccountWorkspaces(), loadSidebarWorkspaces()]);
    showToast('Convite aceito! O negócio já aparece na sua conta.', 'emerald');
  } catch (err) {
    if (button) button.disabled = false;
    showToast(err.message || 'Não foi possível aceitar o convite.', 'rose');
  }
}

function togglePasswordFields() {
  const fields = document.getElementById('passwordFields');
  if (!fields) return;
  fields.hidden = !fields.hidden;
  document.getElementById('togglePasswordFields')?.setAttribute('aria-expanded', String(!fields.hidden));
  if (!fields.hidden) document.getElementById('spCurrentPassword')?.focus();
}

async function editAccountEmail() {
  const input = document.getElementById('accountEmail') as HTMLInputElement | null;
  const button = document.getElementById('accountEmailEdit') as HTMLButtonElement | null;
  if (!input || !button) return;
  if (input.disabled) { input.disabled = false; button.textContent = 'Salvar'; input.focus(); return; }
  if (!window.pazoUI.validateField(input)) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/clinic/email', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: input.value }) });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Erro ao atualizar e-mail.', 'rose'); return; }
    input.value = data.email; input.disabled = true; button.textContent = 'Editar';
    if (window.currentUser) window.currentUser.email = data.email;
    const label = document.getElementById('topUserEmail'); if (label) label.textContent = data.email;
    showToast('E-mail atualizado.', 'emerald');
  } catch { showToast('Erro de conexão ao atualizar e-mail.', 'rose'); }
  finally { button.disabled = false; }
}

async function handleChangeOwnPassword(e) {
  e.preventDefault();
  const currentPassword = (document.getElementById('spCurrentPassword') as HTMLInputElement | null)?.value || '';
  const password = document.getElementById('spNewPassword') as HTMLInputElement;
  const confirmation = document.getElementById('spConfirmPassword') as HTMLInputElement;
  const newPassword = password.value;
  const form = document.getElementById('ownPasswordForm');
  window.pazoUI.formError(form);
  if (newPassword.length < 6) {
    window.pazoUI.showFieldErrors([{ field: password, message: 'A nova senha deve ter pelo menos 6 caracteres.',
      resolved: () => password.value.length >= 6 }]);
    return;
  }
  if (newPassword !== confirmation.value) {
    window.pazoUI.showFieldErrors([{ field: confirmation, message: 'A confirmação de senha não confere.',
      resolved: () => password.value === confirmation.value }]);
    return;
  }

  const btn = document.getElementById('btnChangeOwnPassword') as HTMLButtonElement | null;
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/clinic/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      window.pazoUI.formError(form, data.error || 'Não foi possível alterar a senha.');
      return;
    }

    (document.getElementById('spCurrentPassword') as HTMLInputElement).value = '';
    password.value = '';
    confirmation.value = '';
    const fields = document.getElementById('passwordFields');
    if (fields) fields.hidden = true;
    document.getElementById('togglePasswordFields')?.setAttribute('aria-expanded', 'false');
    showToast('Senha atualizada.', 'emerald');
  } catch {
    window.pazoUI.formError(form, 'Erro de conexão ao alterar a senha.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Expose on window for inbox HTML and frontend tests
Object.assign(window, waConnect, {
  loadInstagramStatus,
  loadWorkspaceSettingsView, workspaceDisplayName, formatWorkspaceDate, renderWorkspaceMembers, handleUpdateWorkspaceName, handleInviteWorkspaceMember, handleRevokeWorkspaceMember, loadAccountWorkspaces, renderAccountWorkspaces, loadAccountInvites, renderAccountInvites, acceptAccountWorkspaceInvite,
  togglePasswordFields, editAccountEmail, handleChangeOwnPassword,
});
