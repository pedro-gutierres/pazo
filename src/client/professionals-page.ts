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

    function getProfessionalBadgeHtml(profId, profName) {
      if (window.isSoloWorkspace?.()) return '';
      const prof = profId ? professionals.find(p => Number(p.id) === Number(profId)) : null;
      const name = prof ? prof.name : (profName || '');
      if (!name) return '';
      const color = sanitizeHexColor(prof ? prof.color : '#0ea5e9');
      return '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 max-w-full">' +
               '<span class="w-2 h-2 rounded-full shrink-0 pazo-professional-dot" style="background-color:' + color + '"></span>' +
               '<span class="truncate">' + escapeHtml(name) + '</span>' +
             '</span>';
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
        if (management) await window.loadClinicConfig?.();
        if (!isCurrent()) return;
        const res = await fetch('/api/professionals');
        if (!res.ok) throw new Error('Não foi possível carregar os profissionais.');
        const data = await res.json();
        if (!isCurrent()) return;
        professionals = Array.isArray(data.professionals) ? data.professionals : [];
        agendaServices = Array.isArray(data.services) ? data.services : [];

        const badge = document.getElementById('profCountBadge');
        if (badge) {
          badge.innerText = String(professionals.filter(p => Number(p.active) === 1 || p.active === true).length);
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
          document.getElementById('professionalsList').replaceChildren();
          status.textContent = 'Não foi possível carregar os profissionais.';
          status.hidden = false;
          retry.hidden = false;
        }
        console.error('Erro ao carregar profissionais:', err);
      }
    }

    function renderProfessionalsFilter() {
      const select = document.getElementById('dailyProfessionalFilter');
      if (!select) return;
      const selected = window.isSoloWorkspace?.() ? '' : select.value;
      const options = professionals.map((professional, index) =>
        '<option value="' + Number(professional.id) + '"' + (index === 0 ? ' data-divider-before' : '') + '>'
          + escapeHtml(professional.name) + '</option>').join('');
      select.innerHTML = '<option value="">Todos os atendimentos</option>' + (options
        || '<option value="none" data-divider-before disabled>Sem profissionais cadastrados</option>');
      select.value = professionals.some(p => String(p.id) === selected) ? selected : '';
      window.pazoUI?.refresh();
    }

    function getAgendaServices() {
      return agendaServices;
    }

    function appointmentProfessionalOptions(serviceId: string, currentId = '') {
      const eligible = agendaServices.find(item => item.id === serviceId)?.professionalIds ?? [];
      return professionals.filter(p => String(p.id) === currentId || eligible.includes(Number(p.id))).map(p =>
        '<option value="' + Number(p.id) + '">' + escapeHtml(p.name) + (Number(p.active) === 1 ? '' : ' (Pausado)') + '</option>'
      ).join('');
    }

    function populateAppointmentProfessionalSelects(preferredId?: string) {
      const select = document.getElementById('appProfessional');
      const serviceId = document.getElementById('appProcedure').value;
      const selected = preferredId ?? select.value;
      const options = appointmentProfessionalOptions(serviceId);
      select.innerHTML = '<option value="">' + (serviceId && !options
        ? 'Nenhum profissional habilitado' : 'Selecione o profissional') + '</option>' + options;
      if (Array.from(select.options).some((option: any) => option.value === selected && selected)) {
        select.value = selected;
      } else if (window.isSoloWorkspace?.()) {
        const firstReal = Array.from(select.options).find((option: any) => option.value);
        select.value = firstReal ? (firstReal as any).value : '';
      } else {
        select.value = '';
      }
      window.pazoUI?.refresh();
    }

    function populateDetailProfessionalSelect(serviceId: string, selectedId: number | null) {
      const select = document.getElementById('detProfessional');
      const selected = selectedId ? String(selectedId) : '';
      select.innerHTML = '<option value="">Selecione o profissional</option>' + appointmentProfessionalOptions(serviceId, selected);
      select.value = selected;
      window.pazoUI?.refresh();
    }

    function selectProfColor(hex) {
      const cleanHex = sanitizeHexColor(hex);
      const input = document.getElementById('profColor');
      if (input) input.value = cleanHex;
      document.querySelectorAll('.prof-color-btn').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-color') === cleanHex));
      });
    }

    function populateProfProceduresCheckboxes(prof?: import('../shared/types').ProfessionalRecord) {
      const container = document.getElementById('profProceduresCheckboxes');
      if (!container) return;

      const { catalogServices, professionalOffers, professionalScope } = window.pazoData;
      const services = catalogServices(window.pazoState?.currentConfig || { clinic_name: '' });
      const scope = prof ? professionalScope(prof, services) : { mode: 'only' as const, ids: [] };
      container.innerHTML = services.map(({ name, id }) => {
        const selected = professionalOffers(scope, id);
        return '<label class="flex items-center gap-2 p-1 rounded hover:bg-neutral-50 dark:hover:bg-neutral-700/50 cursor-pointer text-[11px]">' +
          '<input type="checkbox" name="profProcedureItem" value="' + escapeHtml(name) + '"' +
          ' data-service-id="' + escapeHtml(id) + '"' + (selected ? ' checked' : '') + ' class="rounded">' +
          '<span class="truncate">' + escapeHtml(name) + '</span></label>';
      }).join('') || '<p class="pazo-empty-options col-span-full min-h-20 grid place-content-center">Não há serviços cadastrados. Cadastre um serviço para poder selecioná-lo.</p>';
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
      document.querySelectorAll('#professionalsModal [data-dismiss-professional]').forEach(control => {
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
      if (!currentUser?.canManageWorkspace || window.currentAccess?.modules?.agenda !== true || professionalDialog) return;
      const prof = options.professionalId
        ? professionals.find(p => Number(p.id) === options.professionalId)
        : undefined;
      if (options.professionalId && !prof) return;

      professionalDialog = { ...options, professional: prof, saving: false };
      const modal = document.getElementById('professionalsModal');
      const form = document.getElementById('professionalForm') as HTMLFormElement;
      form.reset();
      window.pazoUI?.formError(form);
      document.getElementById('professionalsModalHeading').textContent = prof ? 'Editar profissional' : 'Cadastrar profissional';
      setProfessionalSaving(professionalDialog, false);

      document.getElementById('profName').value = prof?.name || '';
      document.getElementById('profCro').value = prof?.cro_crm || '';
      if (prof) {
        const days = new Set(parseProfWorkingDays(prof.working_days));
        form.querySelectorAll('input[name="profWorkDay"]').forEach(cb => {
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
      const services = catalogServices(window.pazoState?.currentConfig || { clinic_name: '' });
      list.innerHTML = professionals.map(p => {
        const isActive = Number(p.active) === 1 || p.active === true;
        const color = sanitizeHexColor(p.color);
        const days = parseProfWorkingDays(p.working_days).map(d => PROF_WEEKDAY_SHORT[d] || '').filter(Boolean).join(', ');
        const scope = professionalScope(p, services);
        const offers = services.filter(item => item.checked !== false && professionalOffers(scope, item.id));
        const breakText = p.break_start && p.break_end ? ' · Almoço ' + p.break_start + '–' + p.break_end : '';
        const servicesText = scope.mode === 'all' && !scope.ids.length ? 'Todos os serviços'
          : offers.length === 1 ? '1 serviço' : offers.length ? offers.length + ' serviços' : 'Nenhum serviço';
        const id = Number(p.id);

        return `<article class="pazo-card space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 class="font-semibold break-words"><span class="inline-block w-2.5 h-2.5 rounded-full pazo-professional-dot mr-2" style="background-color:${color}"></span>${escapeHtml(p.name)}</h3>
              ${p.cro_crm ? '<p class="pazo-field-hint">' + escapeHtml(p.cro_crm) + '</p>' : ''}
            </div>
            <span class="pazo-count shrink-0">${isActive ? 'Ativo' : 'Pausado'}</span>
          </div>
          <div class="pazo-description space-y-1">
            <p>${escapeHtml(days || 'Dias não definidos')}</p>
            <p>${escapeHtml((p.start_hour || '08:00') + ' às ' + (p.end_hour || '18:00') + breakText)}</p>
            <p>${escapeHtml(servicesText)}</p>
          </div>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" id="editProfessional-${id}" onclick="openProfessionalsModal({ opener: this, professionalId: ${id} })" class="pazo-text-button">Editar</button>
            <button type="button" onclick="toggleProfessionalActive(${id}, ${!isActive})" class="pazo-text-button">${isActive ? 'Pausar' : 'Reativar'}</button>
            <button type="button" onclick="handleDeleteProfessional(${id})" class="pazo-text-button text-rose-500">Excluir</button>
          </div>
        </article>`;
      }).join('');
    }

    async function toggleProfessionalActive(id, nextActive) {
      try {
        const res = await fetch('/api/professionals', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: Number(id), active: Boolean(nextActive) })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Falha ao atualizar status do profissional.');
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

      const workingDays = Array.from(document.querySelectorAll('input[name="profWorkDay"]:checked')).map(cb => parseInt(cb.value, 10));
      const checkboxes = Array.from(document.querySelectorAll('#profProceduresCheckboxes input[data-service-id]'));
      const updateServices = !previous || checkboxes.some(cb => cb.checked !== cb.hasAttribute('checked'));
      const selected = checkboxes.filter(cb => cb.checked);
      const catalogScope = { mode: 'only', ids: selected.map(cb => cb.dataset.serviceId) };

      const form = document.getElementById('professionalForm');
      const value = (id: string) => document.getElementById(id).value;
      const issues: Parameters<typeof import('./form-ui').showFieldErrors>[0] = [];
      const addIssue = (id: string, message: string, resolved: () => boolean) =>
        issues.push({ field: document.getElementById(id) as HTMLInputElement, message, resolved });
      if (!name) addIssue('profName', 'Informe o nome do profissional.', () => !!value('profName').trim());
      if (!workingDays.length) addIssue('profFirstWorkDay', 'Selecione pelo menos um dia de atendimento.',
        () => !!form.querySelector('input[name="profWorkDay"]:checked'));
      if (startHour >= endHour) addIssue('profEndHour', 'Informe um horário posterior ao início.',
        () => value('profStartHour') < value('profEndHour'));
      if (hasBreak()) {
        if (!breakStart) addIssue('profBreakStart', 'Informe o início do almoço.', () => !hasBreak() || !!value('profBreakStart'));
        if (!breakEnd) addIssue('profBreakEnd', 'Informe o fim do almoço.', () => !hasBreak() || !!value('profBreakEnd'));
        if (breakStart && breakEnd && breakStart >= breakEnd) {
          addIssue('profBreakEnd', 'Informe um fim de intervalo posterior ao início.',
            () => !hasBreak() || value('profBreakStart') < value('profBreakEnd'));
        }
        if (breakStart && breakStart < startHour) {
          addIssue('profBreakStart', 'O almoço deve começar dentro do horário de atendimento.',
            () => !hasBreak() || value('profBreakStart') >= value('profStartHour'));
        }
        if (breakEnd && breakEnd > endHour) {
          addIssue('profBreakEnd', 'O almoço deve terminar dentro do horário de atendimento.',
            () => !hasBreak() || value('profBreakEnd') <= value('profEndHour'));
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
            procedures: updateServices ? selected.map(cb => cb.value) : undefined,
            catalogScope: updateServices ? catalogScope : undefined,
            expectedCatalogScope: updateServices && previous ? { scope: previous.catalog_scope_json ?? null, procedures: previous.procedures_json } : undefined,
            color
          })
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
          if (restoreFocus && document.body.dataset.view === professionalsView && document.activeElement?.isSameNode(document.body)) {
            (document.getElementById('editProfessional-' + id) || document.getElementById('createProfessional')).focus();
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
      await window.pazoUI.runConfirmedAction({
        title: 'Excluir profissional?', message: 'O cadastro será removido da equipe.',
        action: 'Excluir profissional', danger: true,
      }, async () => {
        try {
          const res = await fetch('/api/professionals?id=' + id, { method: 'DELETE' });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Falha ao excluir profissional.');

          await loadProfessionals();
          showToast('Profissional excluído!', 'emerald');
        } catch (err) {
          showToast(err?.message || 'Erro ao excluir profissional.', 'rose');
        }
      });
    }

Object.assign(window, {
  PROF_WEEKDAY_SHORT,
  parseProfWorkingDays,
  sanitizeHexColor,
  getProfessionalBadgeHtml,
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

document.getElementById('profHasBreak')?.addEventListener('change', syncProfessionalBreak);

document.getElementById('professionalsModal')?.addEventListener('keydown', event => {
  if (!professionalDialog) return;
  if (event.key === 'Escape') {
    if (document.querySelector('#professionalsModal [data-pazo-help][aria-expanded="true"]')) return;
    event.preventDefault();
    closeProfessionalsModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const modal = document.getElementById('professionalsModal');
  const controls = Array.from(modal.querySelectorAll('button, input, select, textarea, a[href]'))
    .filter(control => !control.disabled && control.getClientRects().length && (control as unknown as HTMLElement).tabIndex >= 0);
  const first = controls.at(0);
  const last = controls.at(-1);
  if (!first || !last) return;
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});
