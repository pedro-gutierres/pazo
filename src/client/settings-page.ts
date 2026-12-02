import { loadInstagramStatus } from './instagram-connect';
// Workspace Settings, Account & WhatsApp Page Controller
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
    window.setBusinessWorkspaceMeta?.({
      health: ws.modules?.health === true,
      activeProfessionalsCount: Number(ws.active_professionals_count ?? 0),
      modules: ws.modules,
    });
    for (const element of document.querySelectorAll('[data-module="health"]')) {
      if (element.closest?.('#viewWorkspaceSettings')) continue;
      element.classList.toggle('hidden', ws.modules?.health !== true);
    }
  } catch (err) {
    console.error('Erro ao carregar configurações do workspace:', err);
    showToast('Erro de conexão ao carregar negócio', 'rose');
  }
}

function workspaceDisplayName(name) {
  return (
    String(name || '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join(' ') || '—'
  );
}

function formatWorkspaceDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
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
          followup: currentAccess?.modules?.followup === true,
          health: document.querySelector('input[name="wsHealthMode"]:checked')?.value === 'yes',
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao atualizar nome do workspace.');
    await loadOnboarding();
    await loadBusinessConfig();
    await loadWorkspaceSettingsView();
    await loadSidebarWorkspaces();
    showToast('Configurações do negócio salvas.', 'emerald');
    const topBadge = document.getElementById('topBusinessNameBadge');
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

function togglePasswordFields() {
  const fields = document.getElementById('passwordFields');
  if (!fields) return;
  fields.hidden = !fields.hidden;
  document
    .getElementById('togglePasswordFields')
    ?.setAttribute('aria-expanded', String(!fields.hidden));
  if (!fields.hidden) document.getElementById('spCurrentPassword')?.focus();
}

async function editAccountEmail() {
  const input = document.getElementById('accountEmail') as HTMLInputElement | null;
  const button = document.getElementById('accountEmailEdit') as HTMLButtonElement | null;
  if (!input || !button) return;
  if (input.disabled) {
    input.disabled = false;
    button.textContent = 'Salvar';
    input.focus();
    return;
  }
  if (!window.pazoUI.validateField(input)) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/account/email', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: input.value }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erro ao atualizar e-mail.', 'rose');
      return;
    }
    input.value = data.email;
    input.disabled = true;
    button.textContent = 'Editar';
    if (window.currentUser) window.currentUser.email = data.email;
    const label = document.getElementById('topUserEmail');
    if (label) label.textContent = data.email;
    showToast('E-mail atualizado.', 'emerald');
  } catch {
    showToast('Erro de conexão ao atualizar e-mail.', 'rose');
  } finally {
    button.disabled = false;
  }
}

async function handleChangeOwnPassword(e) {
  e.preventDefault();
  const currentPassword =
    (document.getElementById('spCurrentPassword') as HTMLInputElement | null)?.value || '';
  const password = document.getElementById('spNewPassword') as HTMLInputElement;
  const confirmation = document.getElementById('spConfirmPassword') as HTMLInputElement;
  const newPassword = password.value;
  const form = document.getElementById('ownPasswordForm');
  window.pazoUI.formError(form);
  if (newPassword.length < 8) {
    window.pazoUI.showFieldErrors([
      {
        field: password,
        message: 'A nova senha deve ter pelo menos 8 caracteres.',
        resolved: () => password.value.length >= 8,
      },
    ]);
    return;
  }
  if (newPassword !== confirmation.value) {
    window.pazoUI.showFieldErrors([
      {
        field: confirmation,
        message: 'A confirmação de senha não confere.',
        resolved: () => password.value === confirmation.value,
      },
    ]);
    return;
  }

  const btn = document.getElementById('btnChangeOwnPassword') as HTMLButtonElement | null;
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/account/password', {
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

document.getElementById('accountEmailEdit')?.addEventListener('click', () => {
  void editAccountEmail();
});
document.getElementById('ownPasswordForm')?.addEventListener('submit', (event) => {
  void handleChangeOwnPassword(event);
});
document.getElementById('togglePasswordFields')?.addEventListener('click', () => {
  togglePasswordFields();
});

// Expose on window for inbox HTML and frontend tests
Object.assign(window, waConnect, {
  loadInstagramStatus,
  loadWorkspaceSettingsView,
  workspaceDisplayName,
  formatWorkspaceDate,
  handleUpdateWorkspaceName,
  togglePasswordFields,
  editAccountEmail,
  handleChangeOwnPassword,
});
