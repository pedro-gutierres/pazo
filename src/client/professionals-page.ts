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

    async function loadProfessionals() {
      try {
        const res = await fetch('/api/professionals');
        if (!res.ok) return;
        const data = await res.json();
        professionals = Array.isArray(data.professionals) ? data.professionals : [];

        const badge = document.getElementById('profCountBadge');
        if (badge) {
          badge.innerText = String(professionals.filter(p => Number(p.active) === 1 || p.active === true).length);
        }

        renderProfessionalsFilter();
        await loadAgendaBlocks();
        await loadOnboarding();
        populateAppointmentProfessionalSelects();
        const modalEl = document.getElementById('professionalsModal');
        if (modalEl && !modalEl.classList.contains('hidden')) {
          renderProfessionalsList();
        }
        renderCalendar();
        renderAppointmentsTable();
      } catch (err) {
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
          const label = p.name + (p.specialty ? ' — ' + p.specialty : '') + (isActive ? '' : ' (Pausado)');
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
          const label = p.name + (p.specialty ? ' (' + p.specialty + ')' : '') + (isActive ? '' : ' [Pausado]');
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
        const label = p.name + (p.specialty ? ' (' + p.specialty + ')' : '') + (isActive ? '' : ' (Pausado)');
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

    function resetProfessionalForm() {
      window.pazoUI?.formError(document.getElementById('professionalForm'));
      const editId = document.getElementById('profEditId');
      if (editId) editId.value = '';
      const title = document.getElementById('profFormTitle');
      if (title) title.innerText = 'Novo Profissional';
      const saveBtn = document.getElementById('btnSaveProfessional');
      if (saveBtn) saveBtn.innerText = 'Salvar Profissional';

      const nameEl = document.getElementById('profName');
      if (nameEl) nameEl.value = '';
      const specEl = document.getElementById('profSpecialty');
      if (specEl) specEl.value = '';
      const croEl = document.getElementById('profCro');
      if (croEl) croEl.value = '';

      document.querySelectorAll('input[name="profWorkDay"]').forEach(cb => {
        const day = parseInt(cb.value, 10);
        cb.checked = day >= 1 && day <= 5;
      });

      const startEl = document.getElementById('profStartHour');
      if (startEl) startEl.value = '08:00';
      const endEl = document.getElementById('profEndHour');
      if (endEl) endEl.value = '18:00';
      const breakStartEl = document.getElementById('profBreakStart');
      if (breakStartEl) breakStartEl.value = '12:00';
      const breakEndEl = document.getElementById('profBreakEnd');
      if (breakEndEl) breakEndEl.value = '13:00';

      selectProfColor('#10b981');
      populateProfProceduresCheckboxes();
    }

    let quickProfessionalCreation: { opener: HTMLElement; onCreated: (professionalId: number) => Promise<void> } | undefined;

    function openProfessionalsModal(creation?: typeof quickProfessionalCreation) {
      const modal = document.getElementById('professionalsModal');
      if (!modal) return;
      quickProfessionalCreation = creation;
      modal.toggleAttribute('data-quick-create', Boolean(creation));
      document.getElementById('professionalsModalHeading').textContent = creation
        ? 'Cadastrar profissional' : 'Equipe de Profissionais & Grades Independentes';
      resetProfessionalForm();
      modal.classList.remove('hidden');
      if (creation) {
        document.getElementById('profName').focus();
        return;
      }
      renderProfessionalsList();
      loadProfessionals();
    }

    function closeProfessionalsModal() {
      const modal = document.getElementById('professionalsModal');
      if (!modal) return;
      modal.classList.add('hidden');
      const creation = quickProfessionalCreation;
      quickProfessionalCreation = undefined;
      creation?.opener.focus();
    }

    function renderProfessionalsList() {
      const listEl = document.getElementById('professionalsList');
      if (!listEl) return;

      if (professionals.length === 0) {
        listEl.innerHTML =
          '<div class="p-6 text-center rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 text-neutral-400 text-xs space-y-2">' +
            '<i class="fa-solid fa-user-doctor text-2xl opacity-50"></i>' +
            '<p class="font-medium text-neutral-600 dark:text-neutral-300">Nenhum profissional cadastrado.</p>' +
            '<p class="text-[11px]">Cadastre dentistas ou esteticistas ao lado para liberar agendas independentes na mesma hora.</p>' +
          '</div>';
        return;
      }

      listEl.innerHTML = professionals.map(p => {
        const isActive = Number(p.active) === 1 || p.active === true;
        const color = sanitizeHexColor(p.color);
        const days = parseProfWorkingDays(p.working_days).map(d => PROF_WEEKDAY_SHORT[d] || '').filter(Boolean).join(', ');
        const { catalogServices, professionalOffers, professionalScope } = window.pazoData;
        const services = catalogServices(currentConfig || { clinic_name: '' });
        const scope = professionalScope(p, services);
        const procs = services.filter(item => item.checked !== false && professionalOffers(scope, item.id));
        const breakTxt = (p.break_start && p.break_end) ? ' • Intervalo ' + p.break_start + '–' + p.break_end : '';
        const procsTxt = scope.mode === 'all' && !scope.ids.length ? 'Todos os serviços'
          : procs.length === 1 ? '1 serviço' : procs.length ? procs.length + ' serviços' : 'Nenhum serviço';

        return '<div class="p-3 rounded-xl bg-white dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 space-y-2">' +
          '<div class="flex items-start justify-between gap-2">' +
            '<div class="flex items-center gap-2 min-w-0">' +
              '<span class="w-3 h-3 rounded-full shrink-0 pazo-professional-dot" style="background-color:' + color + '"></span>' +
              '<div class="min-w-0">' +
                '<div class="font-bold text-xs text-neutral-900 dark:text-white truncate">' + escapeHtml(p.name) + '</div>' +
                '<div class="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">' +
                  escapeHtml([p.specialty, p.cro_crm].filter(Boolean).join(' • ') || 'Sem especialidade informada') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<button type="button" onclick="toggleProfessionalActive(' + p.id + ', ' + (isActive ? 'false' : 'true') + ')" class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ' +
              (isActive ? 'bg-neutral-100 dark:bg-neutral-950 text-neutral-700 dark:text-neutral-300' : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300') + '">' +
              (isActive ? 'Ativo' : 'Pausado') +
            '</button>' +
          '</div>' +
          '<div class="text-[10px] text-neutral-500 dark:text-neutral-400 space-y-0.5">' +
            '<div><i class="fa-regular fa-calendar mr-1"></i>' + escapeHtml(days || 'Dias não definidos') + '</div>' +
            '<div><i class="fa-regular fa-clock mr-1"></i>' + escapeHtml((p.start_hour || '08:00') + ' às ' + (p.end_hour || '18:00') + breakTxt) + '</div>' +
            '<div><i class="fa-solid fa-tooth mr-1"></i>' + escapeHtml(procsTxt) + '</div>' +
          '</div>' +
          '<div class="flex items-center justify-end gap-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-700/60">' +
            '<button type="button" onclick="editProfessionalInModal(' + p.id + ')" class="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-600 text-[10px] font-bold hover:bg-neutral-100 dark:hover:bg-neutral-700">Editar</button>' +
            '<button type="button" onclick="handleDeleteProfessional(' + p.id + ')" class="px-2.5 py-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[10px] font-bold">Excluir</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    function editProfessionalInModal(id) {
      const prof = professionals.find(p => Number(p.id) === Number(id));
      if (!prof) return;

      document.getElementById('profEditId').value = String(prof.id);
      document.getElementById('profFormTitle').innerText = 'Editando: ' + prof.name;
      document.getElementById('btnSaveProfessional').innerText = 'Atualizar Profissional';

      document.getElementById('profName').value = prof.name || '';
      document.getElementById('profSpecialty').value = prof.specialty || '';
      document.getElementById('profCro').value = prof.cro_crm || '';

      const daysSet = new Set(parseProfWorkingDays(prof.working_days));
      document.querySelectorAll('input[name="profWorkDay"]').forEach(cb => {
        cb.checked = daysSet.has(parseInt(cb.value, 10));
      });

      document.getElementById('profStartHour').value = prof.start_hour || '08:00';
      document.getElementById('profEndHour').value = prof.end_hour || '18:00';
      document.getElementById('profBreakStart').value = prof.break_start || '';
      document.getElementById('profBreakEnd').value = prof.break_end || '';

      selectProfColor(prof.color || '#10b981');
      populateProfProceduresCheckboxes(prof);
    }

    async function toggleProfessionalActive(id, nextActive) {
      try {
        const res = await fetch('/api/professionals', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: Number(id), active: Boolean(nextActive) })
        });
        if (!res.ok) throw new Error('Falha ao atualizar status do profissional.');
        await loadProfessionals();
        showToast(nextActive ? 'Profissional ativado!' : 'Profissional pausado!', 'emerald');
      } catch (err) {
        showToast(err?.message || 'Erro ao alterar status.', 'rose');
      }
    }

    async function handleSaveProfessional(e) {
      e.preventDefault();
      const editIdRaw = document.getElementById('profEditId')?.value || '';
      const id = editIdRaw ? parseInt(editIdRaw, 10) : null;
      const previous = id ? professionals.find(item => Number(item.id) === id) : undefined;
      const name = (document.getElementById('profName')?.value || '').trim();
      const specialty = (document.getElementById('profSpecialty')?.value || '').trim();
      const croCrm = (document.getElementById('profCro')?.value || '').trim();
      const startHour = document.getElementById('profStartHour')?.value || '08:00';
      const endHour = document.getElementById('profEndHour')?.value || '18:00';
      const breakStart = (document.getElementById('profBreakStart')?.value || '').trim() || null;
      const breakEnd = (document.getElementById('profBreakEnd')?.value || '').trim() || null;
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
      if (Boolean(breakStart) !== Boolean(breakEnd)) {
        addIssue(breakStart ? 'profBreakEnd' : 'profBreakStart', 'Preencha os dois horários de almoço ou deixe ambos vazios.',
          () => Boolean(value('profBreakStart')) === Boolean(value('profBreakEnd')));
      } else if (breakStart && breakEnd && breakStart >= breakEnd) {
        addIssue('profBreakEnd', 'Informe um fim de intervalo posterior ao início.',
          () => !value('profBreakStart') || !value('profBreakEnd') || value('profBreakStart') < value('profBreakEnd'));
      }
      if (!window.pazoUI.showFieldErrors(issues)) return;
      window.pazoUI.formError(form);

      const saveBtn = document.getElementById('btnSaveProfessional');
      const prevTxt = saveBtn ? saveBtn.innerText : 'Salvar Profissional';
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerText = 'Salvando...';
      }

      const creation = quickProfessionalCreation;
      try {
        const res = await fetch('/api/professionals', {
          method: id ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: id || undefined,
            name,
            specialty,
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

        if (creation) {
          if (quickProfessionalCreation === creation) closeProfessionalsModal();
          await creation.onCreated(data.id);
        } else {
          resetProfessionalForm();
          await loadProfessionals();
        }
        showToast(id ? 'Profissional atualizado!' : 'Profissional cadastrado!', 'emerald');
      } catch (err) {
        window.pazoUI.formError(form, err?.message || 'Erro de comunicação ao salvar profissional.');
      } finally {
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.innerText = prevTxt;
        }
      }
    }

    async function handleDeleteProfessional(id) {
      await window.pazoUI.runConfirmedAction({
        title: 'Excluir profissional?', message: 'As consultas já agendadas serão mantidas na Agenda Geral.',
        action: 'Excluir profissional', danger: true,
      }, async () => {
        try {
          const res = await fetch('/api/professionals?id=' + id, { method: 'DELETE' });
          if (!res.ok) throw new Error('Falha ao excluir profissional.');

          if (String(document.getElementById('profEditId')?.value || '') === String(id)) {
            resetProfessionalForm();
          }
          if (String(selectedAgendaProfId) === String(id)) {
            selectedAgendaProfId = 'all';
          }
          await loadProfessionals();
          await loadAppointments();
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
  resetProfessionalForm,
  openProfessionalsModal,
  closeProfessionalsModal,
  renderProfessionalsList,
  editProfessionalInModal,
  toggleProfessionalActive,
  handleSaveProfessional,
  handleDeleteProfessional,
});

document.getElementById('profAllCatalog')?.addEventListener('change', event => {
  const checked = (event.target as unknown as HTMLInputElement).checked;
  for (const field of Array.from(document.querySelectorAll('#profProceduresCheckboxes [data-service-id]'))) field.checked = checked;
});

document.getElementById('professionalsModal')?.addEventListener('keydown', event => {
  if (!quickProfessionalCreation) return;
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
