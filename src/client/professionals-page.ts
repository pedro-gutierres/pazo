import { currentConfig } from './core/state';
import { h } from 'preact';
import { ProfessionalFilter } from './agenda/agenda-views';
import { type ProfessionalCard, ProfessionalCards } from './agenda/professional-cards';
import { mountScreen, syncSelects } from './components';
import { html, renderHtml, type TrustedHtml } from './html';

const PROF_WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function parseProfWorkingDays(raw) {
  if (Array.isArray(raw)) return raw.map(Number);
  try {
    const parsed = JSON.parse(raw || '[1,2,3,4,5]');
    if (Array.isArray(parsed)) return parsed.map(Number);
  } catch {}
  return [1, 2, 3, 4, 5];
}

function sanitizeHexColor(hex) {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(hex || '').trim()) ? String(hex).trim() : '#10b981';
}

type AgendaService = { id: string; name: string; duration: string; professionalIds: number[] };
let agendaServices: AgendaService[] = [];
const professionalsView = 'agenda/profissionais';
let professionalLoad = 0;

async function loadProfessionals() {
  const request = ++professionalLoad;
  const scope = currentUser?.tenantId;
  const management = document.body.dataset.view === professionalsView;
  const status = document.getElementById('professionalsStatus');
  const create = document.getElementById('createProfessional');
  const retry = document.getElementById('retryProfessionals');
  const isCurrent = () => request === professionalLoad && scope === currentUser?.tenantId;

  if (management) {
    status.textContent = 'Carregando profissionais…';
    status.hidden = false;
    retry.hidden = true;
    create.disabled = true;
  }

  try {
    if (management) await window.loadBusinessConfig?.();
    if (!isCurrent()) return;
    const res = await fetch('/api/professionals');
    if (!res.ok) throw new Error('Não foi possível carregar os profissionais.');
    const data = await res.json();
    if (!isCurrent()) return;
    professionals = Array.isArray(data.professionals) ? data.professionals : [];
    agendaServices = Array.isArray(data.services) ? data.services : [];

    const badge = document.getElementById('profCountBadge');
    if (badge) {
      badge.innerText = String(professionals.filter((p) => Boolean(p.active)).length);
    }

    window.refreshAppointmentServiceOptions?.();
    if (document.body.dataset.view === professionalsView) {
      renderProfessionalsList();
      create.disabled = false;
      void window.loadOnboarding?.();
      return;
    }
    if (document.body.dataset.view !== 'agenda') return;
    renderProfessionalsFilter();
    await loadAgendaBlocks();
    if (!isCurrent() || document.body.dataset.view !== 'agenda') return;
    renderCalendar();
    renderAppointmentsTable();
    await loadOnboarding();
  } catch (err) {
    if (isCurrent() && document.body.dataset.view === professionalsView) {
      mountScreen(
        document.getElementById('professionalsList'),
        h(ProfessionalCards, { items: [] }),
      );
      status.textContent = 'Não foi possível carregar os profissionais.';
      status.hidden = false;
      retry.hidden = false;
    }
    console.error('Erro ao carregar profissionais:', err);
  }
}

function renderProfessionalsFilter() {
  const wrap = document.getElementById('dailyProfessionalFilterWrap');
  if (!wrap) return;
  const previous = document.getElementById('dailyProfessionalFilter') as HTMLSelectElement | null;
  const selected = window.isSoloWorkspace?.() ? '' : (previous?.value ?? '');
  const list = professionals.map((professional) => ({
    id: Number(professional.id),
    name: String(professional.name),
  }));
  mountScreen(wrap, h(ProfessionalFilter, { professionals: list }));
  const select = document.getElementById('dailyProfessionalFilter') as HTMLSelectElement;
  select.value = list.some((p) => String(p.id) === selected) ? selected : '';
  syncSelects(wrap);
}

function getAgendaServices() {
  return agendaServices;
}

function appointmentProfessionalOptions(serviceId: string, currentId = ''): TrustedHtml[] {
  const eligible = agendaServices.find((item) => item.id === serviceId)?.professionalIds ?? [];
  return professionals
    .filter((p) => String(p.id) === currentId || eligible.includes(Number(p.id)))
    .map(
      (p) =>
        html`<option value="${Number(p.id)}">
          ${p.name}${Number(p.active) === 1 ? '' : ' (Pausado)'}
        </option>`,
    );
}

function populateAppointmentProfessionalSelects(preferredId?: string) {
  const select = document.getElementById('appProfessional') as HTMLSelectElement | null;
  if (!select) return;
  const serviceId =
    (document.getElementById('appProcedure') as HTMLSelectElement | null)?.value || '';
  const selected = preferredId ?? select.value;
  const options = appointmentProfessionalOptions(serviceId);
  renderHtml(
    select,
    html`<option value="">
        ${serviceId && !options.length ? 'Nenhum profissional habilitado' : 'Selecione o profissional'}
      </option>${options}`,
  );
  const optionList = Array.from(select.options);
  if (optionList.some((option) => option.value === selected && selected)) {
    select.value = selected;
  } else if (window.isSoloWorkspace?.()) {
    const firstReal = optionList.find((option) => option.value);
    select.value = firstReal ? firstReal.value : '';
  } else {
    select.value = '';
  }
  window.pazoUI?.refresh();
}

function populateDetailProfessionalSelect(serviceId: string, selectedId: number | null) {
  const select = document.getElementById('detProfessional');
  const selected = selectedId ? String(selectedId) : '';
  renderHtml(
    select,
    html`<option value="">Selecione o profissional</option>${appointmentProfessionalOptions(serviceId, selected)}`,
  );
  select.value = selected;
  window.pazoUI?.refresh();
}

function selectProfColor(hex) {
  const cleanHex = sanitizeHexColor(hex);
  const input = document.getElementById('profColor');
  if (input) input.value = cleanHex;
  document.querySelectorAll('.prof-color-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.getAttribute('data-color') === cleanHex));
  });
}

function populateProfProceduresCheckboxes(prof?: import('../shared/types').ProfessionalRecord) {
  const container = document.getElementById('profProceduresCheckboxes');
  if (!container) return;

  const { catalogServices, professionalOffers, professionalScope } = window.pazoData;
  const services = catalogServices(currentConfig.value || { business_name: '' });
  const scope = prof ? professionalScope(prof) : { mode: 'only' as const, ids: [] };
  renderHtml(
    container,
    services.length
      ? html`${services.map(({ name, id }) => {
          const selected = professionalOffers(scope, id);
          return html`<label
            class="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-pz-ink hover:bg-pz-soft"
          >
            ${
              selected
                ? html`<input
                  type="checkbox"
                  name="profProcedureItem"
                  value="${name}"
                  data-service-id="${id}"
                  checked
                  class="h-4 w-4 shrink-0 accent-pz-primary"
                />`
                : html`<input
                  type="checkbox"
                  name="profProcedureItem"
                  value="${name}"
                  data-service-id="${id}"
                  class="h-4 w-4 shrink-0 accent-pz-primary"
                />`
            }
            <span class="truncate">${name}</span>
          </label>`;
        })}`
      : html`<p class="col-span-full m-0 grid min-h-20 place-content-center p-3 text-center text-[13px] text-pz-muted">
          Não há serviços cadastrados. Cadastre um serviço para poder selecioná-lo.
        </p>`,
  );
}

type ProfessionalDialogOptions = {
  opener: HTMLElement;
  professionalId?: number;
  onCreated?: (professionalId: number) => Promise<void>;
};

type ProfessionalDialog = ProfessionalDialogOptions & {
  professional?: import('../shared/types').ProfessionalRecord;
  saving: boolean;
};

let professionalDialog: ProfessionalDialog | undefined;

function setProfessionalSaving(dialog: ProfessionalDialog, saving: boolean) {
  dialog.saving = saving;
  if (dialog !== professionalDialog) return;
  const button = document.getElementById('btnSaveProfessional');
  button.disabled = saving;
  button.textContent = saving ? 'Salvando…' : 'Salvar profissional';
  document
    .querySelectorAll('#professionalsModal [data-dismiss-professional]')
    .forEach((control) => {
      control.disabled = saving;
    });
}

function syncProfessionalBreak() {
  const checked = document.getElementById('profHasBreak').checked;
  const fields = document.getElementById('profBreakFields');
  fields.hidden = !checked;
  fields.disabled = !checked;
  window.pazoUI?.refresh();
}

function openProfessionalsModal(options: ProfessionalDialogOptions) {
  if (
    !currentUser?.canManageWorkspace ||
    window.currentAccess?.modules?.agenda !== true ||
    professionalDialog
  )
    return;
  const prof = options.professionalId
    ? professionals.find((p) => Number(p.id) === options.professionalId)
    : undefined;
  if (options.professionalId && !prof) return;

  professionalDialog = { ...options, professional: prof, saving: false };
  const modal = document.getElementById('professionalsModal');
  const form = document.getElementById('professionalForm') as HTMLFormElement;
  form.reset();
  window.pazoUI?.formError(form);
  document.getElementById('professionalsModalHeading').textContent = prof
    ? 'Editar profissional'
    : 'Cadastrar profissional';
  setProfessionalSaving(professionalDialog, false);

  document.getElementById('profName').value = prof?.name || '';
  document.getElementById('profCro').value = prof?.cro_crm || '';
  if (prof) {
    const days = new Set(parseProfWorkingDays(prof.working_days));
    form.querySelectorAll('input[name="profWorkDay"]').forEach((cb) => {
      cb.checked = days.has(Number(cb.value));
    });
    document.getElementById('profStartHour').value = prof.start_hour;
    document.getElementById('profEndHour').value = prof.end_hour;
    document.getElementById('profHasBreak').checked = Boolean(prof.break_start || prof.break_end);
    document.getElementById('profBreakStart').value = prof.break_start || '';
    document.getElementById('profBreakEnd').value = prof.break_end || '';
  }
  selectProfColor(prof?.color || '#10b981');
  populateProfProceduresCheckboxes(prof);
  syncProfessionalBreak();
  modal.classList.remove('hidden');
  document.getElementById('profName').focus();
}

function closeProfessionalsModal(restoreFocus = true) {
  const dialog = professionalDialog;
  if (!dialog || (dialog.saving && restoreFocus)) return;
  professionalDialog = undefined;
  document.getElementById('professionalsModal').classList.add('hidden');
  window.pazoUI?.close();
  window.pazoUI?.refresh();
  if (restoreFocus && dialog.opener.isConnected) dialog.opener.focus();
}

function renderProfessionalsList() {
  const list = document.getElementById('professionalsList');
  const status = document.getElementById('professionalsStatus');
  status.textContent = professionals.length ? '' : 'Nenhum profissional cadastrado.';
  status.hidden = professionals.length > 0;
  document.getElementById('retryProfessionals').hidden = true;

  const { catalogServices, professionalOffers, professionalScope } = window.pazoData;
  const services = catalogServices(currentConfig.value || { business_name: '' });
  const items: ProfessionalCard[] = professionals.map((p) => {
    const days = parseProfWorkingDays(p.working_days)
      .map((d) => PROF_WEEKDAY_SHORT[d] || '')
      .filter(Boolean)
      .join(', ');
    const scope = professionalScope(p);
    const offers = services.filter(
      (item) => item.checked !== false && professionalOffers(scope, item.id),
    );
    const breakText =
      p.break_start && p.break_end ? ' · Almoço ' + p.break_start + '–' + p.break_end : '';
    return {
      id: Number(p.id),
      name: p.name,
      color: sanitizeHexColor(p.color),
      credential: p.cro_crm || '',
      active: Boolean(p.active),
      days: days || 'Dias não definidos',
      hours: (p.start_hour || '08:00') + ' às ' + (p.end_hour || '18:00') + breakText,
      services:
        scope.mode === 'all' && !scope.ids.length
          ? 'Todos os serviços'
          : offers.length === 1
            ? '1 serviço'
            : offers.length
              ? offers.length + ' serviços'
              : 'Nenhum serviço',
    };
  });
  mountScreen(list, h(ProfessionalCards, { items }));
}

async function toggleProfessionalActive(id, nextActive) {
  try {
    const res = await fetch('/api/professionals', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: Number(id), active: Boolean(nextActive) }),
    });
    if (!res.ok)
      throw new Error(
        (await res.json().catch(() => ({}))).error || 'Falha ao atualizar status do profissional.',
      );
    await loadProfessionals();
    showToast(nextActive ? 'Profissional ativado!' : 'Profissional pausado!', 'emerald');
  } catch (err) {
    showToast(err?.message || 'Erro ao alterar status.', 'rose');
  }
}

async function handleSaveProfessional(e) {
  e.preventDefault();
  const dialog = professionalDialog;
  if (!dialog || dialog.saving) return;
  const id = dialog.professionalId;
  const previous = dialog.professional;
  const name = (document.getElementById('profName')?.value || '').trim();
  const croCrm = (document.getElementById('profCro')?.value || '').trim();
  const startHour = document.getElementById('profStartHour').value;
  const endHour = document.getElementById('profEndHour').value;
  const hasBreak = () => document.getElementById('profHasBreak').checked;
  const breakStart = hasBreak() ? document.getElementById('profBreakStart').value || null : null;
  const breakEnd = hasBreak() ? document.getElementById('profBreakEnd').value || null : null;
  const color = document.getElementById('profColor')?.value || '#10b981';

  const workingDays = Array.from(
    document.querySelectorAll('input[name="profWorkDay"]:checked'),
  ).map((cb) => parseInt(cb.value, 10));
  const checkboxes = Array.from(
    document.querySelectorAll('#profProceduresCheckboxes input[data-service-id]'),
  );
  const updateServices =
    !previous || checkboxes.some((cb) => cb.checked !== cb.hasAttribute('checked'));
  const selected = checkboxes.filter((cb) => cb.checked);
  const catalogScope = { mode: 'only', ids: selected.map((cb) => cb.dataset.serviceId) };

  const form = document.getElementById('professionalForm');
  const value = (id: string) => document.getElementById(id).value;
  const issues: Parameters<typeof import('./form-ui').showFieldErrors>[0] = [];
  const addIssue = (id: string, message: string, resolved: () => boolean) =>
    issues.push({ field: document.getElementById(id) as HTMLInputElement, message, resolved });
  if (!name)
    addIssue('profName', 'Informe o nome do profissional.', () => !!value('profName').trim());
  if (!workingDays.length)
    addIssue(
      'profFirstWorkDay',
      'Selecione pelo menos um dia de atendimento.',
      () => !!form.querySelector('input[name="profWorkDay"]:checked'),
    );
  if (startHour >= endHour)
    addIssue(
      'profEndHour',
      'Informe um horário posterior ao início.',
      () => value('profStartHour') < value('profEndHour'),
    );
  if (hasBreak()) {
    if (!breakStart)
      addIssue(
        'profBreakStart',
        'Informe o início do almoço.',
        () => !hasBreak() || !!value('profBreakStart'),
      );
    if (!breakEnd)
      addIssue(
        'profBreakEnd',
        'Informe o fim do almoço.',
        () => !hasBreak() || !!value('profBreakEnd'),
      );
    if (breakStart && breakEnd && breakStart >= breakEnd) {
      addIssue(
        'profBreakEnd',
        'Informe um fim de intervalo posterior ao início.',
        () => !hasBreak() || value('profBreakStart') < value('profBreakEnd'),
      );
    }
    if (breakStart && breakStart < startHour) {
      addIssue(
        'profBreakStart',
        'O almoço deve começar dentro do horário de atendimento.',
        () => !hasBreak() || value('profBreakStart') >= value('profStartHour'),
      );
    }
    if (breakEnd && breakEnd > endHour) {
      addIssue(
        'profBreakEnd',
        'O almoço deve terminar dentro do horário de atendimento.',
        () => !hasBreak() || value('profBreakEnd') <= value('profEndHour'),
      );
    }
  }
  if (!window.pazoUI.showFieldErrors(issues)) return;
  window.pazoUI.formError(form);

  setProfessionalSaving(dialog, true);
  const workspace = currentUser?.tenantId;

  try {
    const res = await fetch('/api/professionals', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        name,
        croCrm,
        workingDays,
        startHour,
        endHour,
        breakStart,
        breakEnd,
        catalogScope: updateServices ? catalogScope : undefined,
        expectedCatalogScope:
          updateServices && previous ? { scope: previous.catalog_scope_json ?? null } : undefined,
        color,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar profissional.');

    setProfessionalSaving(dialog, false);
    if (professionalDialog === dialog) closeProfessionalsModal();
    if (workspace !== currentUser?.tenantId) return;
    if (dialog.onCreated) {
      await dialog.onCreated(data.id);
    } else if (document.body.dataset.view === professionalsView) {
      const restoreFocus = document.activeElement?.isSameNode(dialog.opener);
      await loadProfessionals();
      if (
        restoreFocus &&
        document.body.dataset.view === professionalsView &&
        document.activeElement?.isSameNode(document.body)
      ) {
        (
          document.getElementById('editProfessional-' + id) ||
          document.getElementById('createProfessional')
        ).focus();
      }
    }
    showToast(id ? 'Profissional atualizado!' : 'Profissional cadastrado!', 'emerald');
  } catch (err) {
    if (professionalDialog === dialog) {
      window.pazoUI.formError(form, err?.message || 'Erro de comunicação ao salvar profissional.');
    }
  } finally {
    if (dialog.saving) setProfessionalSaving(dialog, false);
  }
}

async function handleDeleteProfessional(id) {
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Excluir profissional?',
      message: 'O cadastro será removido da equipe.',
      action: 'Excluir profissional',
      danger: true,
    },
    async () => {
      try {
        const res = await fetch('/api/professionals?id=' + id, { method: 'DELETE' });
        if (!res.ok)
          throw new Error(
            (await res.json().catch(() => ({}))).error || 'Falha ao excluir profissional.',
          );

        await loadProfessionals();
        showToast('Profissional excluído!', 'emerald');
      } catch (err) {
        showToast(err?.message || 'Erro ao excluir profissional.', 'rose');
      }
    },
  );
}

Object.assign(window, {
  PROF_WEEKDAY_SHORT,
  parseProfWorkingDays,
  sanitizeHexColor,
  loadProfessionals,
  renderProfessionalsFilter,
  getAgendaServices,
  populateAppointmentProfessionalSelects,
  populateDetailProfessionalSelect,
  selectProfColor,
  populateProfProceduresCheckboxes,
  openProfessionalsModal,
  closeProfessionalsModal,
  toggleProfessionalActive,
  handleSaveProfessional,
  handleDeleteProfessional,
});

// O filtro existe desde o início para quem lê o dia antes da primeira carga.
if (typeof professionals !== 'undefined') renderProfessionalsFilter();

const createProfBtn = document.getElementById('createProfessional') as HTMLButtonElement | null;
createProfBtn?.addEventListener('click', () => {
  openProfessionalsModal({ opener: createProfBtn });
});
document.getElementById('btnRetryProfessionals')?.addEventListener('click', () => {
  void loadProfessionals();
});
document.getElementById('professionalsModal')?.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-dismiss-professional]')) {
    closeProfessionalsModal();
  }
});
document.getElementById('professionalForm')?.addEventListener('submit', (event) => {
  void handleSaveProfessional(event);
});
document.getElementById('profColorSwatches')?.addEventListener('click', (event) => {
  const swatch =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('button[data-color]')
      : null;
  if (swatch?.dataset.color) selectProfColor(swatch.dataset.color);
});

document.getElementById('profHasBreak')?.addEventListener('change', syncProfessionalBreak);

document.getElementById('professionalsList')?.addEventListener('click', (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('[data-prof-action]')
      : null;
  if (!button) return;
  const id = Number(button.dataset.profId);
  if (!Number.isFinite(id)) return;
  const action = button.dataset.profAction;
  if (action === 'edit') {
    openProfessionalsModal({ opener: button, professionalId: id });
  } else if (action === 'toggle') {
    void toggleProfessionalActive(id, button.dataset.profNext === 'true');
  } else if (action === 'delete') {
    void handleDeleteProfessional(id);
  }
});

document.getElementById('professionalsModal')?.addEventListener('keydown', (event) => {
  if (!professionalDialog) return;
  if (event.key === 'Escape') {
    if (document.querySelector('#professionalsModal [data-pazo-help][aria-expanded="true"]'))
      return;
    event.preventDefault();
    closeProfessionalsModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const modal = document.getElementById('professionalsModal');
  const controls = Array.from(
    modal.querySelectorAll('button, input, select, textarea, a[href]'),
  ).filter(
    (control) =>
      !control.disabled &&
      control.getClientRects().length &&
      (control as unknown as HTMLElement).tabIndex >= 0,
  );
  const first = controls.at(0);
  const last = controls.at(-1);
  if (!first || !last) return;
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});
