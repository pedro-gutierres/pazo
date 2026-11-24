    const PROF_WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

    function parseProfWorkingDays(raw) {
      if (Array.isArray(raw)) return raw.map(Number);
      try {
        const parsed = JSON.parse(raw || '[1,2,3,4,5]');
        if (Array.isArray(parsed)) return parsed.map(Number);
      } catch {}
      return [1, 2, 3, 4, 5];
    }

    function parseProfProcedures(raw) {
      if (Array.isArray(raw)) return raw.map(String);
      try {
        const parsed = JSON.parse(raw || '[]');
        if (Array.isArray(parsed)) return parsed.map(String);
      } catch {}
      return [];
    }

    function sanitizeHexColor(hex) {
      return /^#[0-9a-fA-F]{3,8}$/.test(String(hex || '').trim()) ? String(hex).trim() : '#10b981';
    }

    function getProfessionalBadgeHtml(profId, profName) {
      const prof = profId ? professionals.find(p => Number(p.id) === Number(profId)) : null;
      const name = prof ? prof.name : (profName || '');
      if (!name) return '';
      const color = sanitizeHexColor(prof ? prof.color : '#0ea5e9');
      return '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-neutral-700 dark:text-neutral-200 max-w-full">' +
               '<span class="w-2 h-2 rounded-full shrink-0 pazo-professional-dot" style="background-color:' + color + '"></span>' +
               '<span class="truncate">' + escapeHtml(name) + '</span>' +
             '</span>';
    }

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

        const badge = document.getElementById('profCountBadge');
        if (badge) {
          badge.innerText = String(professionals.filter(p => Number(p.active) === 1 || p.active === true).length);
        }

        if (document.body.dataset.view === professionalsView) {
          renderProfessionalsList();
          create.disabled = false;
          void window.loadOnboarding?.();
          return;
        }
        if (document.body.dataset.view !== 'agenda') return;
        renderProfessionalsFilter();
        populateAppointmentProfessionalSelects();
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
      const select = document.getElementById('agendaProfessionalFilter');
      if (select) {
        let opts = '<option value="all">Todos os Profissionais</option>';
        opts += '<option value="unassigned">Agenda Geral (Sem profissional)</option>';
        professionals.forEach(p => {
          const isActive = Number(p.active) === 1 || p.active === true;
          const label = p.name + (isActive ? '' : ' (Pausado)');
          opts += '<option value="' + p.id + '">' + escapeHtml(label) + '</option>';
        });
        select.innerHTML = opts;
        const hasVal = Array.from(select.options).some((o: any) => o.value === String(selectedAgendaProfId));
        if (!hasVal) selectedAgendaProfId = 'all';
        select.value = String(selectedAgendaProfId);
      }

      const chipsEl = document.getElementById('agendaProfChips');
      if (!chipsEl) return;

      if (professionals.length === 0) {
        chipsEl.classList.add('hidden');
        chipsEl.innerHTML = '';
        return;
      }

      chipsEl.classList.remove('hidden');
      let chipsHtml = '';
      const allActive = selectedAgendaProfId === 'all';
      chipsHtml += '<button type="button" onclick="setAgendaProfFilter(&quot;all&quot;)" class="px-3 py-1.5 rounded-full text-xs font-bold border transition ' +
        (allActive
          ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 border-neutral-900 dark:border-white shadow-sm'
          : 'bg-white dark:bg-[#171717] text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-neutral-400') +
        '">Todos (' + appointments.length + ')</button>';

      professionals.forEach(p => {
        const isSel = String(selectedAgendaProfId) === String(p.id);
        const color = sanitizeHexColor(p.color);
        const count = appointments.filter(a => Number(a.professional_id) === Number(p.id)).length;
        const isActive = Number(p.active) === 1 || p.active === true;
        chipsHtml += '<button type="button" onclick="setAgendaProfFilter(&quot;' + p.id + '&quot;)" class="px-3 py-1.5 rounded-full text-xs font-bold border transition flex items-center gap-1.5 ' +
          (isSel
            ? 'bg-neutral-600 text-white border-neutral-600 shadow-sm'
            : 'bg-white dark:bg-[#171717] text-neutral-700 dark:text-neutral-200 border-neutral-200 dark:border-neutral-800 hover:border-neutral-400') +
          (isActive ? '' : ' opacity-60') + '">' +
          '<span class="w-2.5 h-2.5 rounded-full shrink-0 pazo-professional-dot" style="background-color:' + (isSel ? '#ffffff' : color) + '"></span>' +
          '<span>' + escapeHtml(p.name) + '</span>' +
          '<span class="text-[10px] opacity-75">(' + count + ')</span>' +
        '</button>';
      });

      const unassignedCount = appointments.filter(a => !a.professional_id).length;
      if (unassignedCount > 0) {
        const isUnassigned = selectedAgendaProfId === 'unassigned';
        chipsHtml += '<button type="button" onclick="setAgendaProfFilter(&quot;unassigned&quot;)" class="px-3 py-1.5 rounded-full text-xs font-bold border transition ' +
          (isUnassigned
            ? 'bg-neutral-700 text-white border-neutral-700 shadow-sm'
            : 'bg-white dark:bg-[#171717] text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:border-neutral-400') +
          '">Agenda Geral (' + unassignedCount + ')</button>';
      }

      chipsEl.innerHTML = chipsHtml;
    }

    function setAgendaProfFilter(id) {
      selectedAgendaProfId = String(id || 'all');
      renderProfessionalsFilter();
      updateAppointmentMetrics();
      renderCalendar();
      renderAppointmentsTable();
    }

    function onAgendaProfessionalFilterChange() {
      const sel = document.getElementById('agendaProfessionalFilter');
      setAgendaProfFilter(sel ? sel.value : 'all');
    }

    function populateAppointmentProfessionalSelects(preferredCreateId?: string) {
      const createSel = document.getElementById('appProfessional');
      if (createSel) {
        const currentVal = preferredCreateId !== undefined ? String(preferredCreateId) : createSel.value;
        let opts = '<option value="">Agenda Geral (Sem profissional específico)</option>';
        professionals.forEach(p => {
          const isActive = Number(p.active) === 1 || p.active === true;
          if (!isActive && String(p.id) !== currentVal) return;
          const label = p.name + (isActive ? '' : ' [Pausado]');
          opts += '<option value="' + p.id + '">' + escapeHtml(label) + '</option>';
        });
        createSel.innerHTML = opts;
        if (currentVal && Array.from(createSel.options).some((o: any) => o.value === currentVal)) {
          createSel.value = currentVal;
        }
      }
    }

    function populateDetailProfessionalSelect(selectedId) {
      const detSel = document.getElementById('detProfessional');
      if (!detSel) return;
      const valStr = selectedId ? String(selectedId) : '';
      let opts = '<option value="">Agenda Geral</option>';
      professionals.forEach(p => {
        const isActive = Number(p.active) === 1 || p.active === true;
        const label = p.name + (isActive ? '' : ' (Pausado)');
        opts += '<option value="' + p.id + '">' + escapeHtml(label) + '</option>';
      });
      detSel.innerHTML = opts;
      detSel.value = Array.from(detSel.options).some((o: any) => o.value === valStr) ? valStr : '';
    }

    function selectProfColor(hex) {
      const cleanHex = sanitizeHexColor(hex);
      const input = document.getElementById('profColor');
      if (input) input.value = cleanHex;
      document.querySelectorAll('.prof-color-btn').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('data-color') === cleanHex));
      });
    }

    function populateProfProceduresCheckboxes(prof?: import('../types').ProfessionalRecord) {
      const container = document.getElementById('profProceduresCheckboxes');
      if (!container) return;

      const { catalogServices, professionalOffers, professionalScope } = window.pazoData;
      const services = catalogServices(currentConfig || { clinic_name: '' });
      const scope = prof ? professionalScope(prof, services) : { mode: 'all' as const, ids: [] };
      document.getElementById('profAllCatalog').checked = scope.mode === 'all';
      const legacy = new Set(prof ? parseProfProcedures(prof.procedures_json) : []);
      const names = ['Avaliação Inicial / Consulta', ...window.pazoData.bookableOffers(currentConfig).map(item => item.name), ...legacy];
      const rows = [...new Set(names)].map(name => ({ name, id: services.find(service => service.name === name)?.id }));
      for (const service of services) if (!rows.some(row => row.id === service.id)) rows.push({ name: service.name, id: service.id });

      container.innerHTML = rows.map(({ name, id }) => {
        const selected = id ? professionalOffers(scope, id) : legacy.has(name);
        return '<label class="flex items-center gap-2 p-1 rounded hover:bg-neutral-50 dark:hover:bg-neutral-700/50 cursor-pointer text-[11px]">' +
          '<input type="checkbox" name="profProcedureItem" value="' + escapeHtml(name) + '"' +
          (id ? ' data-service-id="' + escapeHtml(id) + '"' : '') + (selected ? ' checked' : '') + ' class="rounded">' +
          '<span class="truncate">' + escapeHtml(name) + '</span></label>';
      }).join('');
    }

    type ProfessionalDialogOptions = {
      opener: HTMLElement;
      professionalId?: number;
      onCreated?: (professionalId: number) => Promise<void>;
    };

    type ProfessionalDialog = ProfessionalDialogOptions & {
      professional?: import('../types').ProfessionalRecord;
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
      const services = catalogServices(currentConfig || { clinic_name: '' });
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
      const checkboxes = Array.from(document.querySelectorAll('input[name="profProcedureItem"]'));
      const procedures = checkboxes.filter(cb => cb.checked).map(cb => cb.value);
      const all = document.getElementById('profAllCatalog').checked;
      const linkedServices = checkboxes.filter(cb => cb.dataset.serviceId);
      const catalogScope = {
        mode: all ? 'all' : 'only', ids: linkedServices.filter(cb => cb.checked !== all).map(cb => cb.dataset.serviceId),
      };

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
            procedures,
            catalogScope,
            expectedCatalogScope: previous ? { scope: previous.catalog_scope_json ?? null, procedures: previous.procedures_json } : undefined,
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

          if (String(selectedAgendaProfId) === String(id)) {
            selectedAgendaProfId = 'all';
          }
          await loadProfessionals();
          showToast('Profissional excluído!', 'amber');
        } catch (err) {
          showToast(err?.message || 'Erro ao excluir profissional.', 'rose');
        }
      });
    }

Object.assign(window, {
  PROF_WEEKDAY_SHORT,
  parseProfWorkingDays,
  parseProfProcedures,
  sanitizeHexColor,
  getProfessionalBadgeHtml,
  loadProfessionals,
  renderProfessionalsFilter,
  setAgendaProfFilter,
  onAgendaProfessionalFilterChange,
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

document.getElementById('profAllCatalog')?.addEventListener('change', event => {
  const checked = (event.target as unknown as HTMLInputElement).checked;
  for (const field of Array.from(document.querySelectorAll('#profProceduresCheckboxes [data-service-id]'))) field.checked = checked;
});

document.getElementById('profHasBreak')?.addEventListener('change', syncProfessionalBreak);

document.getElementById('professionalsModal')?.addEventListener('keydown', event => {
  if (!professionalDialog) return;
  if (event.key === 'Escape') {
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
