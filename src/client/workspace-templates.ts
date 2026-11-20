type TemplateSummary = {
  id: string;
  name: string;
  description?: string;
  modules: { agenda: boolean; health?: boolean };
};

async function templateRequest(path = '/api/templates', method = 'GET', body?: object) {
  const response = await fetch(path, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Não foi possível acessar os templates.');
  return data;
}

function loadTemplates(): Promise<TemplateSummary[]> {
  return templateRequest().then(data => Array.isArray(data.templates) ? data.templates : []);
}

export async function loadTemplatePicker(picker: HTMLSelectElement | null, message?: HTMLElement | null) {
  if (!picker) return;
  while (picker.options.length > 1) picker.remove(1);
  picker.disabled = true;
  if (message) message.textContent = 'Carregando templates…';
  try {
    const templates = await loadTemplates();
    for (const template of templates) {
      const option = document.createElement('option');
      option.value = template.id;
      option.textContent = template.name;
      option.dataset.health = String(template.modules?.health === true);
      option.dataset.agenda = String(template.modules.agenda);
      picker.append(option);
    }
    if (message) message.textContent = templates.length ? '' : 'Sua conta ainda não tem templates.';
  } catch (err) {
    if (message) message.textContent = err.message;
  } finally {
    picker.disabled = picker.options.length < 2;
  }
}

const createPicker = (document.getElementById('createWorkspaceTemplate') as unknown as HTMLSelectElement | null);
createPicker?.addEventListener('change', () => {
  const selected = createPicker.options[createPicker.selectedIndex];
  if (!selected) return;
  const agenda = (document.getElementById('newWorkspaceAgenda') as unknown as HTMLInputElement | null);
  const health = (document.getElementById('newWorkspaceHealth') as unknown as HTMLInputElement | null);
  if (agenda) agenda.checked = selected.dataset.agenda !== 'false';
  if (health) health.checked = selected.dataset.health === 'true';
});

export async function loadAccountTemplates() {
  const target = document.getElementById('accountTemplatesList');
  if (!target) return;
  target.textContent = 'Carregando templates…';
  try {
    const templates = await loadTemplates();
    if (!templates.length) {
      target.textContent = 'Você ainda não salvou templates.';
      return;
    }
    target.replaceChildren(...templates.map(template => {
      const row = document.createElement('li');
      row.className = 'flex items-start justify-between gap-3 py-2 border-b border-neutral-500/20';
      const copy = document.createElement('div');
      copy.className = 'min-w-0 break-words';
      const name = document.createElement('strong');
      name.textContent = template.name;
      copy.append(name);
      if (template.description) {
        const description = document.createElement('p');
        description.className = 'pazo-field-hint';
        description.textContent = template.description;
        copy.append(description);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'pazo-text-button';
      remove.textContent = 'Excluir';
      remove.setAttribute('aria-label', 'Excluir template ' + template.name);
      remove.addEventListener('click', async () => {
        if (!window.confirm('Excluir o template “' + template.name + '”?')) return;
        remove.disabled = true;
        try {
          await templateRequest('/api/templates/' + encodeURIComponent(template.id), 'DELETE');
          row.remove();
          if (!target.children.length) target.textContent = 'Você ainda não salvou templates.';
        } catch (err) {
          showToast(err.message, 'rose');
          remove.disabled = false;
        }
      });
      row.append(copy, remove);
      return row;
    }));
  } catch (err) {
    target.textContent = err.message;
  }
}

const save = (document.getElementById('saveWorkspaceTemplateForm') as unknown as HTMLFormElement | null);
const apply = (document.getElementById('applyWorkspaceTemplateForm') as unknown as HTMLFormElement | null);
const applyPicker = (document.getElementById('applyWorkspaceTemplate') as unknown as HTMLSelectElement | null);
const applyButton = apply?.querySelector('button[type="submit"]') as unknown as HTMLButtonElement | null;

function refreshApplyButton() {
  if (applyButton) applyButton.disabled = !applyPicker?.value;
}

export async function loadWorkspaceTemplates() {
  const section = document.getElementById('workspaceTemplateTools');
  if (!section) return;
  section.classList.toggle('hidden', !currentUser?.canManageWorkspace);
  if (!currentUser?.canManageWorkspace) return;
  refreshApplyButton();
  await loadTemplatePicker(applyPicker, document.getElementById('applyWorkspaceTemplateStatus'));
  refreshApplyButton();
}

save?.addEventListener('submit', async event => {
  event.preventDefault();
  const sourceWorkspaceSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
  if (!sourceWorkspaceSlug) return;
  const values = new FormData(save);
  const button = (save.querySelector('button[type="submit"]') as unknown as HTMLButtonElement | null);
  if (button) button.disabled = true;
  try {
    await templateRequest('/api/templates', 'POST', {
      sourceWorkspaceSlug, name: values.get('name'), description: values.get('description'),
    });
    save.reset();
    await loadWorkspaceTemplates();
    showToast('Template salvo na sua conta.', 'emerald');
  } catch (err) {
    showToast(err.message, 'rose');
  } finally {
    if (button) button.disabled = false;
  }
});

applyPicker?.addEventListener('change', refreshApplyButton);
apply?.addEventListener('submit', async event => {
  event.preventDefault();
  const templateId = applyPicker?.value;
  if (!templateId || !applyButton) return;
  if (!window.confirm('Aplicar o template substituirá o playbook e os módulos deste negócio e pausará a IA. Confirma?')) return;
  applyButton.disabled = true;
  applyPicker.disabled = true;
  try {
    await templateRequest('/api/workspace/apply-template', 'POST', { templateId });
    apply.reset();
    await loadOnboarding();
    await Promise.all([loadClinicConfig(), loadWorkspaceSettingsView(), loadSidebarWorkspaces()]);
    showToast('Template aplicado. Revise as configurações antes de reativar a IA.', 'emerald');
  } catch (err) {
    showToast(err.message, 'rose');
  } finally {
    applyPicker.disabled = applyPicker.options.length < 2;
    refreshApplyButton();
  }
});
