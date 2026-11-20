import type { SupportedChannel } from '../channels';
import { isCrucialConfigComplete } from '../business-rules';
import { configApi } from './config-api';
import { dashboardState } from './state';
import { loadPlaybook, loadStudioChannel, readPlaybook, readStudioChannel } from './studio-fields';

    // VERIFICAÇÃO DE TREINAMENTO CRUCIAL & DESTAQUE VISUAL EM VERMELHO
    function getMissingListFromConfig(cfg) {
      const missing = [];
      if (!cfg || !cfg.clinic_name || !cfg.clinic_name.trim()) {
        missing.push('Nome do negócio');
      }
      if (currentAccess?.modules?.agenda === false) {
        if (!isCrucialConfigComplete({ ...cfg, clinic_name: 'Negócio' }, currentAccess.modules)) {
          missing.push('Horário, serviço, oferta ou descrição do negócio');
        }
        return missing;
      }
      if (!cfg || !cfg.initial_consultation || !cfg.initial_consultation.duration || !cfg.initial_consultation.duration.trim()) {
        missing.push('Duração do atendimento inicial');
      }
      if (!cfg || !Array.isArray(cfg.procedure_items)) {
        missing.push('Serviços e durações');
      } else {
        const activeItems = cfg.procedure_items.filter(p => p.checked !== false);
        if (activeItems.length === 0) {
          missing.push('Ao menos um serviço com duração');
        } else {
          const invalidCount = activeItems.filter(p => !p.name || !p.name.trim() || !p.duration || !p.duration.trim()).length;
          if (invalidCount > 0) {
            missing.push(invalidCount + ' serviço(s) selecionado(s) sem Nome ou Tempo de Duração');
          }
        }
      }
      if (!cfg || !cfg.hours || !cfg.hours.trim()) {
        missing.push('Dias e horários de atendimento');
      }
      return missing;
    }

    function isCrucialTrainingComplete() {
      return currentAccess?.readiness?.training ?? getMissingListFromConfig(dashboardState.currentConfig).length === 0;
    }

    function scrollToMissingField(elementId) {
      if(elementId==='cfgHours')elementId='trainingSchedule';
      const el = document.getElementById(elementId);
      if (!el) return;
      for(let parent=el.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        try { el.focus({ preventScroll: true }); } catch {}
      }, 350);
    }

    function scrollToFirstInvalidProcedure() {
      const rows = document.querySelectorAll('.proc-row');
      for (const row of rows) {
        const cb = row.querySelector('.proc-checkbox');
        if (!cb || !cb.checked) continue;
        const nameEl = row.querySelector('.proc-name');
        const durEl = row.querySelector('.proc-duration');
        if (!nameEl || !nameEl.value.trim()) {
          for(let parent=row.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => { if (nameEl) nameEl.focus({ preventScroll: true }); }, 350);
          return;
        }
        if (!durEl || !durEl.value.trim()) {
          for(let parent=row.parentElement;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => { if (durEl) durEl.focus({ preventScroll: true }); }, 350);
          return;
        }
      }
      const listEl = document.getElementById('generalServicesList');
      if (listEl) listEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function goToTrainingAndHighlightMissing() {
      selectNavigationTab('workspace-settings');
      setTimeout(() => {
        updateTrainingValidationHighlights();
        const mainConfig = document.getElementById('viewWorkspaceSettings');
        if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: 'smooth' });
      }, 120);
    }

    function updateTrainingValidationHighlights() {
      if (currentAccess?.modules?.agenda === false) {
        document.getElementById('proceduresCrucialAlert')?.classList.add('hidden');
        return;
      }
      const missingLive = [];

      // 1. Nome do negócio
      const clinicNameEl = document.getElementById('cfgClinicName');
      const lblClinicName = document.getElementById('lblCfgClinicName');
      const badgeClinicName = document.getElementById('badgeCfgClinicName');
      const errClinicName = document.getElementById('errCfgClinicName');
      const hasClinicName = !!(clinicNameEl && clinicNameEl.value.trim());

      if (clinicNameEl) {
        if (!hasClinicName) {
          clinicNameEl.classList.add('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/50', 'dark:bg-rose-950/30');
          clinicNameEl.classList.remove('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/80');
          if (lblClinicName) {
            lblClinicName.classList.add('text-rose-600', 'dark:text-rose-400');
            lblClinicName.classList.remove('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeClinicName) {
            badgeClinicName.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white';
            badgeClinicName.innerText = 'Obrigatório';
          }
          if (errClinicName) {
            errClinicName.innerText = 'Informe o nome do negócio.';
            errClinicName.classList.remove('hidden');
          }
          missingLive.push({ action: "scrollToMissingField('cfgClinicName')", label: 'Nome do negócio' });
        } else {
          clinicNameEl.classList.remove('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/50', 'dark:bg-rose-950/30');
          clinicNameEl.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/80');
          if (lblClinicName) {
            lblClinicName.classList.remove('text-rose-600', 'dark:text-rose-400');
            lblClinicName.classList.add('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeClinicName) {
            badgeClinicName.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400';
            badgeClinicName.innerText = '✓ Preenchido';
          }
          if (errClinicName) errClinicName.classList.add('hidden');
        }
      }

      // 2. Avaliação Inicial: Tempo de Duração
      const initDurEl = document.getElementById('cfgInitEvalDuration');
      const cardInitContainer = document.getElementById('cardInitEvalContainer');
      const lblInitDur = document.getElementById('lblCfgInitEvalDuration');
      const badgeInitDur = document.getElementById('badgeCfgInitEvalDuration');
      const errInitDur = document.getElementById('errCfgInitEvalDuration');
      const hasInitDur = !!(initDurEl && initDurEl.value.trim());

      if (initDurEl) {
        if (!hasInitDur) {
          initDurEl.classList.add('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/60', 'dark:bg-rose-950/30');
          initDurEl.classList.remove('border', 'border-neutral-200', 'dark:border-neutral-700', 'bg-white', 'dark:bg-neutral-800');
          if (cardInitContainer) {
            cardInitContainer.classList.add('border-rose-500', 'bg-rose-50/40', 'dark:bg-rose-950/20');
            cardInitContainer.classList.remove('border-neutral-500/30', 'bg-neutral-50/40', 'dark:bg-neutral-950/20');
          }
          if (lblInitDur) {
            lblInitDur.classList.add('text-rose-600', 'dark:text-rose-400');
            lblInitDur.classList.remove('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeInitDur) {
            badgeInitDur.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white';
            badgeInitDur.innerText = 'Obrigatório';
          }
          if (errInitDur) {
            errInitDur.innerText = 'informe o tempo da Avaliação Inicial (ex: 30 min).';
            errInitDur.classList.remove('hidden');
          }
          missingLive.push({ action: "scrollToMissingField('cfgInitEvalDuration')", label: 'Duração da primeira avaliação / Consulta' });
        } else {
          initDurEl.classList.remove('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/60', 'dark:bg-rose-950/30');
          initDurEl.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700', 'bg-white', 'dark:bg-neutral-800');
          if (cardInitContainer) {
            cardInitContainer.classList.remove('border-rose-500', 'bg-rose-50/40', 'dark:bg-rose-950/20');
            cardInitContainer.classList.add('border-neutral-500/30', 'bg-neutral-50/40', 'dark:bg-neutral-950/20');
          }
          if (lblInitDur) {
            lblInitDur.classList.remove('text-rose-600', 'dark:text-rose-400');
            lblInitDur.classList.add('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeInitDur) {
            badgeInitDur.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400';
            badgeInitDur.innerText = '✓ Preenchido';
          }
          if (errInitDur) errInitDur.classList.add('hidden');
        }
      }

      // 3. Procedimentos Selecionados e Durações
      const procRows = document.querySelectorAll('.proc-row');
      let checkedProcCount = 0;
      let invalidProcCount = 0;

      procRows.forEach(row => {
        const cb = row.querySelector('.proc-checkbox');
        const nameEl = row.querySelector('.proc-name');
        const durEl = row.querySelector('.proc-duration');
        const nameErrEl = row.querySelector('.proc-name-err');
        const durErrEl = row.querySelector('.proc-duration-err');
        const isChecked = !!(cb && cb.checked);

        if (isChecked) {
          checkedProcCount++;
          const hasName = !!(nameEl && nameEl.value.trim());
          const hasDur = !!(durEl && durEl.value.trim());

          if (!hasName || !hasDur) {
            invalidProcCount++;
            row.classList.add('border-2', 'border-rose-500', 'bg-rose-50/50', 'dark:bg-rose-950/30');
            row.classList.remove('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/40');
          } else {
            row.classList.remove('border-2', 'border-rose-500', 'bg-rose-50/50', 'dark:bg-rose-950/30');
            row.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/40');
          }

          if (nameEl) {
            if (!hasName) {
              nameEl.classList.add('border-b-2', 'border-rose-500', 'text-rose-700', 'dark:text-rose-300');
              if (nameErrEl) nameErrEl.classList.remove('hidden');
            } else {
              nameEl.classList.remove('border-b-2', 'border-rose-500', 'text-rose-700', 'dark:text-rose-300');
              if (nameErrEl) nameErrEl.classList.add('hidden');
            }
          }

          if (durEl) {
            if (!hasDur) {
              durEl.classList.add('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50', 'dark:bg-rose-950/40');
              durEl.classList.remove('border', 'border-neutral-200', 'dark:border-neutral-700', 'bg-white', 'dark:bg-neutral-800');
              if (durErrEl) durErrEl.classList.remove('hidden');
            } else {
              durEl.classList.remove('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50', 'dark:bg-rose-950/40');
              durEl.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700', 'bg-white', 'dark:bg-neutral-800');
              if (durErrEl) durErrEl.classList.add('hidden');
            }
          }
        } else {
          row.classList.remove('border-2', 'border-rose-500', 'bg-rose-50/50', 'dark:bg-rose-950/30');
          row.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/40');
          if (nameEl) nameEl.classList.remove('border-b-2', 'border-rose-500', 'text-rose-700', 'dark:text-rose-300');
          if (durEl) {
            durEl.classList.remove('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50', 'dark:bg-rose-950/40');
            durEl.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700', 'bg-white', 'dark:bg-neutral-800');
          }
          if (nameErrEl) nameErrEl.classList.add('hidden');
          if (durErrEl) durErrEl.classList.add('hidden');
        }
      });

      const procAlertEl = document.getElementById('proceduresCrucialAlert');
      if (procRows.length > 0 && checkedProcCount === 0) {
        if (procAlertEl) {
          procAlertEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-500 shrink-0"></i><span>Selecione (marque) pelo menos 1 serviço ou oferta com seu respectivo tempo de duração.</span>';
          procAlertEl.classList.remove('hidden');
        }
        missingLive.push({ action: "scrollToMissingField('generalServicesList')", label: 'Pelo menos um serviço selecionado' });
      } else if (invalidProcCount > 0) {
        if (procAlertEl) {
          procAlertEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-500 shrink-0"></i><span>Existem <strong>' + invalidProcCount + ' serviço(s) marcado(s) em vermelho</strong> sem Nome ou Tempo de Duração. Preencha ou desmarque-os.</span>';
          procAlertEl.classList.remove('hidden');
        }
        missingLive.push({ action: "scrollToFirstInvalidProcedure()", label: invalidProcCount + ' serviço(s) selecionado(s) sem Nome ou Tempo de Duração' });
      } else if (procAlertEl) {
        procAlertEl.classList.add('hidden');
      }

      // 4. Dias e horários de atendimento
      const hoursEl = document.getElementById('cfgHours');
      const lblHours = document.getElementById('lblCfgHours');
      const badgeHours = document.getElementById('badgeCfgHours');
      const errHours = document.getElementById('errCfgHours');
      const hasHours = !!(hoursEl && hoursEl.value.trim());

      if (hoursEl) {
        if (!hasHours) {
          hoursEl.classList.add('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/50', 'dark:bg-rose-950/30');
          hoursEl.classList.remove('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/80');
          if (lblHours) {
            lblHours.classList.add('text-rose-600', 'dark:text-rose-400');
            lblHours.classList.remove('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeHours) {
            badgeHours.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white';
            badgeHours.innerText = 'Obrigatório';
          }
          if (errHours) {
            errHours.innerText = 'informe os horários e dias em que a clínica atende.';
            errHours.classList.remove('hidden');
          }
          missingLive.push({ action: "scrollToMissingField('cfgHours')", label: 'Dias e horários de atendimento' });
        } else {
          hoursEl.classList.remove('border-2', 'border-rose-500', 'ring-2', 'ring-rose-500/20', 'bg-rose-50/50', 'dark:bg-rose-950/30');
          hoursEl.classList.add('border', 'border-neutral-200', 'dark:border-neutral-700/60', 'bg-neutral-50', 'dark:bg-neutral-800/80');
          if (lblHours) {
            lblHours.classList.remove('text-rose-600', 'dark:text-rose-400');
            lblHours.classList.add('text-neutral-700', 'dark:text-neutral-300');
          }
          if (badgeHours) {
            badgeHours.className = 'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400';
            badgeHours.innerText = '✓ Preenchido';
          }
          if (errHours) errHours.classList.add('hidden');
        }
      }

      // 5. Renderiza o Banner Explícito no Topo do Treinamento
      const statusBanner = document.getElementById('configCrucialStatusBanner');
      if (!statusBanner) return;

      const savedComplete = isCrucialTrainingComplete();
      statusBanner.classList.remove('hidden');

      statusBanner.className='pazo-note';
      if (missingLive.length > 0) {
        statusBanner.innerHTML='<b class="text-xs">Falta preencher o essencial</b><div class="pazo-missing-fields">'+missingLive.map(item=>'<button type="button" onclick="'+item.action+'">'+escapeHtml(item.label)+'</button>').join('')+'</div>';
      } else if (!savedComplete) {
        statusBanner.innerHTML='<div class="flex flex-wrap justify-between items-center gap-3"><span>Informações prontas. Salve os dados do negócio para continuar.</span><button type="button" onclick="saveBusinessConfig()" class="pazo-text-button">Salvar dados</button></div>';
      } else {
        statusBanner.innerHTML='<span>Informações essenciais preenchidas. Salve as alterações para atualizar sua IA.</span>';
      }
    }

    function updateCrucialTrainingLockUI() {
      const missingSaved = getMissingListFromConfig(dashboardState.currentConfig);
      const complete = missingSaved.length === 0;
      const missingText = missingSaved.length > 0
        ? 'Complete em Configurações do Negócio: ' + missingSaved.join(' • ') + '.'
        : 'As informações essenciais estão salvas.';

      // Badge global na sidebar do chat (desativado/oculto)
      const sidebarBadge = document.getElementById('sidebarAiGlobalBadge');
      if (sidebarBadge) {
        sidebarBadge.className = 'hidden';
      }

      // Banner do Chat
      const chatBanner = document.getElementById('chatCrucialLockBanner');
      const chatDetails = document.getElementById('chatCrucialLockDetails');
      if (chatBanner) {
        if (complete || !currentUser?.canManageWorkspace) chatBanner.classList.add('hidden');
        else chatBanner.classList.remove('hidden');
      }
      if (chatDetails) {
        chatDetails.innerText = missingText;
      }

      // Banner da Agenda
      const agendaBanner = document.getElementById('agendaCrucialLockBanner');
      const agendaDetails = document.getElementById('agendaCrucialLockDetails');
      if (agendaBanner) {
        if (complete || !currentUser?.canManageWorkspace) agendaBanner.classList.add('hidden');
        else agendaBanner.classList.remove('hidden');
      }
      if (agendaDetails) {
        agendaDetails.innerText = missingText;
      }

      // Botão da Agenda
      const newAppBtn = document.getElementById('btnNewAppointmentAgenda');
      if (newAppBtn) {
        newAppBtn.title = complete ? 'Criar agendamento' : 'Preencha as informações essenciais para agendar';
      }

      // Botão no card do paciente ativo
      const schedPatientBtn = document.getElementById('btnScheduleThisPatient');
      if (schedPatientBtn && dashboardState.activePhone) {
        schedPatientBtn.disabled = !complete;
        schedPatientBtn.title = complete ? 'Agendar consulta deste paciente' : 'Complete os dados do negócio para agendar';
      }

      if (dashboardState.activePhone) {
        updateAiStatusUI();
      }
      renderConversationList();
      if (typeof applyCommercialLocks === "function") applyCommercialLocks();
    }

    // 6. QUESTIONÁRIO DE CONFIGURAÇÃO & TREINAMENTO DA IA (CATÁLOGO DE SERVIÇOS UNIFICADO)
    function normalizeCategory(category?: string): string {
      if (!category) return '';
      const trimmed = category.trim();
      if (trimmed === 'odonto') return 'Odontologia';
      if (trimmed === 'estetica') return 'Estética';
      if (trimmed === 'general') return '';
      return trimmed;
    }

    function createProcedureRowHtml(proc, category = '') {
      const isChecked = proc.checked !== false;
      const name = proc.name || '';
      const duration = proc.duration || '';
      const price = proc.price || '';
      const note = proc.note || '';
      const cat = normalizeCategory(proc.category || category);

      return `
        <div class="proc-row flex flex-col md:flex-row md:items-start gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700/60 hover:border-neutral-300 dark:hover:border-neutral-600 transition" data-category="${escapeHtml(cat)}">
          <!-- Checkbox + Nome + Categoria -->
          <div class="flex items-start gap-2 md:w-5/12 min-w-0 md:pt-1.5">
            <input type="checkbox" class="proc-checkbox rounded text-[var(--pazo-accent)] focus:ring-0 w-4 h-4 shrink-0 cursor-pointer mt-0.5" ${isChecked ? 'checked' : ''}>
            <div class="w-full space-y-1.5">
              <input type="text" class="proc-name w-full bg-transparent font-bold text-xs text-neutral-800 dark:text-neutral-100 border-b border-transparent hover:border-neutral-300 focus:border-[var(--pazo-accent)] focus:outline-none px-1" value="${escapeHtml(name)}" placeholder="Nome do serviço ou oferta">
              <span class="proc-name-err hidden text-[10px] font-bold text-rose-600 dark:text-rose-400 block">Informe o nome do serviço.</span>
              <input type="text" class="proc-category w-full px-2 py-1 text-[11px] bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-700 dark:text-neutral-300 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Categoria (opcional, ex: Odontologia)" value="${escapeHtml(cat)}">
            </div>
          </div>
          
          <!-- Duração e Preço -->
          <div class="md:w-3/12 flex flex-col gap-1.5 md:pt-0.5">
            <div class="${currentAccess?.modules?.agenda === false ? 'hidden' : ''}">
              <select class="proc-duration" data-duration="${escapeHtml(duration)}" aria-label="Duração do serviço">${trainingOptions(TRAINING_DURATIONS,duration,'Selecione a duração')}</select>
              <span class="proc-duration-err hidden text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-0.5 block">Informe a duração.</span>
            </div>
            <input type="text" class="proc-price w-full px-2.5 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Preço (ex: R$ 250 ou A partir de...)" value="${escapeHtml(price)}">
          </div>

          <!-- Observações (3 linhas) + Remover -->
          <div class="flex-1 flex items-start gap-2">
            <textarea rows="3" class="proc-note w-full px-3 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)] leading-relaxed resize-none" placeholder="Observações sobre o serviço...">${escapeHtml(note)}</textarea>
            <button type="button" onclick="removeProcedureRow(this)" class="p-1.5 text-neutral-400 hover:text-rose-500 rounded-lg transition shrink-0 md:mt-1" title="Remover serviço">
              <i class="fa-regular fa-trash-can text-xs"></i>
            </button>
          </div>
        </div>
      `;
    }

    function addNewProcedureRow(category = '') {
      const container = document.getElementById('generalServicesList');
      if (!container) return;

      const newRowHtml = createProcedureRowHtml({ name: '', checked: true, duration: '', price: '', note: '', category }, category);
      container.insertAdjacentHTML('beforeend', newRowHtml);
      syncTrainingDurations();

      updateTrainingValidationHighlights();

      const rows = container.querySelectorAll('.proc-row');
      const lastRow = rows[rows.length - 1];
      if (lastRow) {
        const inputName: any = lastRow.querySelector('.proc-name');
        if (inputName) inputName.focus();
      }
    }

    function removeProcedureRow(btn) {
      const row = btn.closest('.proc-row');
      if (row) row.remove();
      updateTrainingValidationHighlights();
    }

    function renderProceduresLists(savedItems = []) {
      const container = document.getElementById('generalServicesList');
      if (!container) return;
      container.parentElement?.classList.remove('hidden');
      const items = Array.isArray(savedItems) ? savedItems : [];
      container.innerHTML = items.map(item => createProcedureRowHtml(item, item.category || '')).join('');
      syncTrainingDurations();
      updateTrainingValidationHighlights();
    }

    let studioChannel: SupportedChannel = 'whatsapp';
    let studioLoad = 0;

    function renderStudioAttendance(attendance, savedObjective) {
      loadStudioChannel(attendance,currentAccess?.modules?.agenda !== false,savedObjective);
      document.getElementById('cfgTone').value = attendance.tone || 'acolhedor';
      document.getElementById('cfgPricesNote').value = attendance.prices_note || '';
      document.getElementById('cfgVoiceReplies').checked = Boolean(attendance.voice_replies);
      document.getElementById('cfgSendSecondaryContact').checked = Boolean(attendance.send_secondary_contact_on_finish);
      const voice = document.getElementById('studioVoiceOptions');
      if (voice) voice.hidden = studioChannel === 'instagram';
      const toneHeading = document.getElementById('studioToneHeading');
      if (toneHeading) toneHeading.textContent = studioChannel === 'instagram' ? 'Tom da conversa' : 'Tom e resposta por voz';
      for (const [id,key] of [['cfgMessageStyle','message_style'],['cfgEmojiStyle','emoji_style'],['cfgBookingGuidance','booking_guidance'],['cfgChannelInstructions','custom_instructions']]) {
        const el = document.getElementById(id);
        if (el) el.value = attendance[key] || '';
      }
      for (const [name,value] of [['unfilledFallbackRadio',attendance.unfilled_fallback],['priceStrategyRadio',attendance.price_strategy]]) {
        for (const radio of document.getElementsByName(name)) radio.checked = radio.value === (value || 'avaliacao');
      }
    }

    async function loadChannelConfig(channel: SupportedChannel) {
      const revision = ++studioLoad;
      const button = document.getElementById('btnSaveConfig');
      const status = document.getElementById('studioChannelStatus');
      const form = document.getElementById('clinicConfigForm');
      button.disabled = true;
      form.hidden = true;
      status.hidden = false;
      status.textContent = 'Carregando atendimento…';
      try {
        const response = await configApi.channel(channel);
        const data = await response.json();
        if (revision !== studioLoad) return;
        if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
        studioChannel = channel;
        dashboardState.currentConfig = { ...dashboardState.currentConfig,
          channels: { ...dashboardState.currentConfig?.channels,[channel]:data.config } };
        renderStudioAttendance(data.config,data.savedObjective);
        form.hidden = false;
        button.disabled = false;
        status.hidden = true;
      } catch {
        if (revision !== studioLoad) return;
        status.textContent = 'Não foi possível carregar os parâmetros deste canal. Reabra a página para tentar novamente.';
      }
    }

    async function loadClinicConfig() {
      try {
        const response = await configApi.business();
        if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
        const data = await response.json();
        dashboardState.currentConfig = data.config || {};
        loadPlaybook(dashboardState.currentConfig);
        for (const [id, value] of Object.entries({
          cfgDoctorName: dashboardState.currentConfig.doctor_name,
          cfgDoctorCro: dashboardState.currentConfig.doctor_cro,
          cfgPaymentMethods: dashboardState.currentConfig.payment_methods,
          cfgInsurance: dashboardState.currentConfig.insurance,
          cfgDelayTolerance: dashboardState.currentConfig.delay_tolerance,
          cfgAddress: dashboardState.currentConfig.address,
          cfgParking: dashboardState.currentConfig.parking,
          cfgClinicalRules: dashboardState.currentConfig.clinical_rules,
          cfgEmergencyContact: dashboardState.currentConfig.emergency_contact,
          cfgExtra: dashboardState.currentConfig.extra,
        })) {
          const field = document.getElementById(id);
          if (field) field.value = value || '';
        }

        // Preenche campos
        document.getElementById('cfgClinicName').value = dashboardState.currentConfig.clinic_name || '';
        if (dashboardState.currentConfig.clinic_name) {
          document.getElementById('topClinicNameBadge').innerText = dashboardState.currentConfig.clinic_name;
        }
        document.getElementById('cfgSpecialties').value = (dashboardState.currentConfig.specialties||[]).join(', ');
        document.getElementById('cfgHours').value = dashboardState.currentConfig.hours || '';
        if (document.getElementById('cfgHolidayService')) {
          document.getElementById('cfgHolidayService').checked = !!dashboardState.currentConfig.holiday_service;
        }

        // Avaliação Inicial / Consulta
        const evalDurEl = document.getElementById('cfgInitEvalDuration');
        const evalPriceEl = document.getElementById('cfgInitEvalPrice');
        const evalDetailsEl = document.getElementById('cfgInitEvalDetails');
        if (dashboardState.currentConfig.initial_consultation) {
          const ic = dashboardState.currentConfig.initial_consultation;
          if (evalDurEl) evalDurEl.value = ic.duration || '';
          if (evalPriceEl) evalPriceEl.value = ic.price || '';
          if (evalDetailsEl) evalDetailsEl.value = ic.details || '';
        } else {
          if (evalDurEl) evalDurEl.value = '';
          if (evalPriceEl) evalPriceEl.value = '';
          if (evalDetailsEl) evalDetailsEl.value = '';
        }

        // Renderiza listas verticais detalhadas de procedimentos e atualiza destaques
        renderProceduresLists(dashboardState.currentConfig.procedure_items);
        loadStructuredTraining(dashboardState.currentConfig);
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();

      } catch (err) {
        console.error("Erro ao carregar configurações da clínica:", err);
      }
    }

    async function saveBusinessConfig() {
      if(!unstructuredHours && trainingScheduleDays().some(d=>d.enabled&&(d.startHour+':'+d.startMinute)>=(d.endHour+':'+d.endMinute)))return showToast('Revise os horários: o término deve ser depois do início.','amber');
      const btn = document.getElementById('btnSaveBusinessConfig');
      const btnText = document.getElementById('btnSaveBusinessConfigText');

      if (btnText) btnText.innerText = "Salvando negócio...";
      if (btn) btn.disabled = true;

      // Colhe procedimentos de todas as linhas verticais
      const procedureItems: any[] = [];
      document.querySelectorAll('.proc-row').forEach(row => {
        const isChecked = (row.querySelector('.proc-checkbox') as any)?.checked;
        const name = (row.querySelector('.proc-name') as any)?.value.trim();
        const duration = (row.querySelector('.proc-duration') as any)?.value.trim();
        const price = (row.querySelector('.proc-price') as any)?.value.trim();
        const note = (row.querySelector('.proc-note') as any)?.value.trim();
        const categoryInput: any = row.querySelector('.proc-category');
        const category = categoryInput ? categoryInput.value.trim() || undefined : ((row as any).dataset?.category || undefined);

        if (name || isChecked) {
          procedureItems.push({
            name,
            checked: isChecked,
            duration: duration || undefined,
            price: price || undefined,
            note: note || undefined,
            category
          });
        }
      });

      const holidayService = (document.getElementById('cfgHolidayService') as any)?.checked || false;

      const initialConsultation = {
        duration: (document.getElementById('cfgInitEvalDuration') as any)?.value.trim() || undefined,
        price: (document.getElementById('cfgInitEvalPrice') as any)?.value.trim() || undefined,
        details: (document.getElementById('cfgInitEvalDetails') as any)?.value.trim() || undefined,
      };

      const clinicNameVal = (document.getElementById('cfgClinicName') as any).value.trim();

      const configPayload = {
        schedule_days: unstructuredHours ? undefined : trainingScheduleDays(),
        clinic_name: clinicNameVal,
        doctor_name: (document.getElementById('cfgDoctorName') as any)?.value.trim() || undefined,
        doctor_cro: (document.getElementById('cfgDoctorCro') as any)?.value.trim() || undefined,
        specialties: (document.getElementById('cfgSpecialties') as any).value.split(',').map((v: string)=>v.trim()).filter(Boolean),
        initial_consultation: initialConsultation,
        procedure_items: procedureItems,
        procedures: procedureItems.filter(p => p.checked && p.name).map(p => p.name),
        payment_methods: (document.getElementById('cfgPaymentMethods') as any)?.value.trim() || undefined,
        insurance: (document.getElementById('cfgInsurance') as any)?.value.trim() || undefined,
        clinical_rules: (document.getElementById('cfgClinicalRules') as any)?.value.trim() || undefined,
        hours: (document.getElementById('cfgHours') as any)?.value.trim() || undefined,
        holiday_service: holidayService,
        delay_tolerance: (document.getElementById('cfgDelayTolerance') as any)?.value.trim() || undefined,
        address: (document.getElementById('cfgAddress') as any)?.value.trim() || undefined,
        parking: (document.getElementById('cfgParking') as any)?.value.trim() || undefined,
        emergency_contact: (document.getElementById('cfgEmergencyContact') as any)?.value.trim() || undefined,
        extra: (document.getElementById('cfgExtra') as any)?.value.trim() || undefined,
      };

      try {
        const businessPayload = Object.fromEntries(
          Object.entries(configPayload).map(([key,value])=>[key,value===undefined?null:value])
        );
        const res = await configApi.saveBusiness(businessPayload);
        const data = await res.json();

        if (data.success) {
          await loadOnboarding();
          dashboardState.currentConfig = data.config;
          const profileName=document.getElementById('spClinicName');
          if(profileName)profileName.value=dashboardState.currentConfig.clinic_name||'';
          loadClinicProfile();
          if (configPayload.clinic_name) {
            document.getElementById('topClinicNameBadge').innerText = configPayload.clinic_name;
          }
          updateCrucialTrainingLockUI();
          updateTrainingValidationHighlights();

          if (isCrucialTrainingComplete()) {
            showToast("Dados do negócio salvos. Simule o atendimento em Suporte.", "emerald");
          } else {
            showToast("Salvo! Confira os dados básicos antes de ativar a IA.", "amber");
            const mainConfig = document.getElementById('viewWorkspaceSettings');
            if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } else {
          alert("Erro ao salvar: " + (data.error || "Tente novamente"));
        }
      } catch (err) {
        showToast(err.message || "Não foi possível salvar os dados do negócio.", "rose");
      } finally {
        if (btnText) btnText.innerText = "Salvar dados do negócio";
        if (btn) btn.disabled = false;
      }
    }

    async function saveAttendanceBaseConfig() {
      const btn = document.getElementById('btnSaveAttendanceBase') as HTMLButtonElement | null;
      const btnText = document.getElementById('btnSaveAttendanceBaseText');
      if (btnText) btnText.innerText = "Salvando base...";
      if (btn) btn.disabled = true;

      try {
        const payload = readPlaybook();
        const businessPayload = Object.fromEntries(
          Object.entries(payload).map(([key, value]) => [key, value === undefined ? null : value])
        );
        const res = await configApi.saveBusiness(businessPayload);
        const data = await res.json();

        if (data.success) {
          dashboardState.currentConfig = data.config;
          loadPlaybook(dashboardState.currentConfig);
          showToast("Base de atendimento salva com sucesso.", "emerald");
        } else {
          alert("Erro ao salvar: " + (data.error || "Tente novamente"));
        }
      } catch (err: any) {
        showToast(err.message || "Não foi possível salvar a base de atendimento.", "rose");
      } finally {
        if (btnText) btnText.innerText = "Salvar base de atendimento";
        if (btn) btn.disabled = false;
      }
    }

    async function saveClinicConfig() {
      const btn=document.getElementById('btnSaveConfig');
      if (btn?.disabled) return;
      const channel = studioChannel;
      const revision = studioLoad;
      if(btn)btn.disabled=true;
      const selected=name=>[...document.getElementsByName(name)].find(r=>r.checked)?.value;
      const patch: Record<string,unknown> = {
        ...readStudioChannel(),
        tone:document.getElementById('cfgTone').value,
        ...(channel === 'whatsapp' ? { voice_replies:document.getElementById('cfgVoiceReplies').checked } : {}),
        price_strategy:selected('priceStrategyRadio')||'avaliacao',
        prices_note:document.getElementById('cfgPricesNote').value.trim(),
        unfilled_fallback:selected('unfilledFallbackRadio')||'avaliacao',
        send_secondary_contact_on_finish:document.getElementById('cfgSendSecondaryContact').checked,
        message_style:document.getElementById('cfgMessageStyle').value.trim(),
        emoji_style:document.getElementById('cfgEmojiStyle').value.trim(),
        booking_guidance:document.getElementById('cfgBookingGuidance').value.trim(),
        custom_instructions:document.getElementById('cfgChannelInstructions').value.trim(),
      };
      try {
        if (channel === 'instagram') delete patch.voice_id;
        const res=await configApi.saveChannel(channel,patch);
        const data=await res.json();
        if(!res.ok)throw new Error(data.error||'Não foi possível salvar os parâmetros.');
        dashboardState.currentConfig={...dashboardState.currentConfig,channels:{...dashboardState.currentConfig?.channels,[channel]:data.config}};
        await loadOnboarding();
        showToast('Parâmetros do canal salvos.','emerald');
      } catch(err) { showToast(err.message,'rose'); }
      finally { if (btn && revision === studioLoad) btn.disabled=false; }
    }

// Structured training controls keep the textual BotConfig contract used by prompt.ts.
const TRAINING_DURATIONS=['15 min','20 min','30 min','40 min','45 min','50 min','1h','1h 15min','1h 30min','2h','2h 30min','3h','4h'];
const TRAINING_DAYS=[[1,'Segunda-feira'],[2,'Terça-feira'],[3,'Quarta-feira'],[4,'Quinta-feira'],[5,'Sexta-feira'],[6,'Sábado'],[0,'Domingo']];
let unstructuredHours=null;
function trainingOptions(values,current,empty='Não especificar') {
  return '<option value="">'+empty+'</option>'+[...new Set([...values,...(current&&!values.includes(current)?[current]:[])])].map(v=>'<option value="'+escapeHtml(v)+'"'+(v===current?' selected':'')+'>'+escapeHtml(v)+'</option>').join('');
}
function trainingScheduleDays(): any[]{return [...document.querySelectorAll('[data-training-day]')].map((row: any)=>({day:Number(row.dataset.trainingDay),enabled:row.querySelector('input').checked,...Object.fromEntries([...row.querySelectorAll('select')].map((el: any)=>[el.dataset.part,el.value]))}));}
function syncTrainingSchedule(){
  unstructuredHours=null;const days=trainingScheduleDays();let invalid=false;const text=[];
  for(const day of days){const row=document.querySelector('[data-training-day="'+day.day+'"]');row.classList.toggle('is-disabled',!day.enabled);row.querySelector('.pazo-day-times').hidden=!day.enabled;
    for(const select of row.querySelectorAll('select'))select.disabled=!day.enabled;
    if(day.enabled){const start=day.startHour+':'+day.startMinute,end=day.endHour+':'+day.endMinute;if(start>=end)invalid=true;text.push(TRAINING_DAYS.find(d=>d[0]===day.day)[1]+': '+start+' às '+end);}}
  document.getElementById('cfgHours').value=invalid?'':text.join(' | ');
  document.getElementById('trainingScheduleError').textContent=invalid?'O horário final deve ser maior que o inicial em todos os dias marcados.':!text.length?'Marque pelo menos um dia de atendimento.':'';
  updateTrainingValidationHighlights();window.pazoUI?.refresh();
}
function renderTrainingSchedule(config){
  const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0')),minutes=['00','10','20','30','40','50'];
  const stored=Array.isArray(config.schedule_days)?config.schedule_days:null;
  document.getElementById('trainingSchedule').innerHTML=TRAINING_DAYS.map(([day,label])=>{
    const value=stored?.find(d=>d.day===day)||{enabled:Number(day)>0&&Number(day)<6,startHour:'08',startMinute:'00',endHour:'18',endMinute:'00'};
    const fields=['startHour','startMinute','endHour','endMinute'].map((part,i)=>'<label><span class="pazo-sr-only">'+label+' '+part+'</span><select data-part="'+part+'" aria-label="'+label+' '+part+'" onchange="syncTrainingSchedule()">'+(part.endsWith('Hour')?hours:minutes).map(v=>'<option value="'+v+'"'+(v===value[part]?' selected':'')+'>'+v+'</option>').join('')+'</select></label>');
    return '<div class="pazo-training-day" data-training-day="'+day+'"><label class="pazo-day-label"><input type="checkbox" onchange="syncTrainingSchedule()" '+(value.enabled?'checked':'')+'> '+label+'</label><div class="pazo-day-times"><span>Das</span>'+fields[0]+':'+fields[1]+'<span>às</span>'+fields[2]+':'+fields[3]+'</div></div>';
  }).join('');
  for(const row of document.querySelectorAll('[data-training-day]')){
    const d=stored?.find(d=>d.day===Number(row.dataset.trainingDay));
    for(const select of row.querySelectorAll('select'))select.value=d?.[select.dataset.part]||(select.dataset.part==='startHour'?'08':select.dataset.part==='endHour'?'18':'00');
  }
  syncTrainingSchedule();
  if(!stored&&config.hours&&!/^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours)){
    unstructuredHours=config.hours;document.getElementById('cfgHours').value=config.hours;
    document.getElementById('trainingScheduleError').textContent='Texto anterior preservado: '+config.hours+'. Revise os dias abaixo para substituir pelos horários estruturados.';
  }
}
function renderTrainingChecks(container,options,current,target){
  const saved=(current||'').split(' | ');const known=options.filter(v=>saved.includes(v));
  const extra=saved.filter(v=>v&&!options.includes(v));
  document.getElementById(container).innerHTML=[...options,...extra].map(v=>'<label class="pazo-quick-choice"><input type="checkbox" value="'+escapeHtml(v)+'" '+(known.includes(v)||extra.includes(v)?'checked':'')+'> '+escapeHtml(v)+'</label>').join('');
  document.getElementById(container).onchange=()=>{document.getElementById(target).value=[...document.getElementById(container).querySelectorAll('input')].filter(e=>e.checked).map(e=>e.value).join(' | ');};
}
function loadStructuredTraining(config){
  document.getElementById('cfgPaymentMethods').value=config.payment_methods||'';
  document.getElementById('cfgParking').value=config.parking||'';
  document.getElementById('cfgInitEvalDuration').innerHTML=trainingOptions(TRAINING_DURATIONS,config.initial_consultation?.duration||'','Selecione a duração');
  document.getElementById('cfgDelayTolerance').innerHTML=trainingOptions(['Tolerância de 10 minutos','Tolerância de 15 minutos','Tolerância de 20 minutos','Tolerância de 30 minutos','Sem tolerância para atrasos (sujeito a reagendamento)'],config.delay_tolerance||'');
  document.getElementById('cfgInitEvalDuration').value=config.initial_consultation?.duration||'';
  document.getElementById('cfgDelayTolerance').value=config.delay_tolerance||'';
  renderTrainingSchedule(config);
  const councilEl = document.getElementById('trainingCouncil');
  if (councilEl) {
    const cro=config.doctor_cro||'',match=cro.match(/^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/);
    councilEl.innerHTML='<div class="pazo-council-fields"><label>Conselho<select id="trainingCouncilType">'+trainingOptions(['CRO','CRM','CRBM','COREN','COFFITO'],match?.[1]||'','Não informar')+'</select></label><label>UF<select id="trainingCouncilState">'+trainingOptions('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),match?.[2]||'SP')+'</select></label><label>Número<input id="trainingCouncilNumber" maxlength="30" value="'+escapeHtml(match?.[3]||'')+'"></label></div><p id="unstructuredCouncil" class="pazo-field-hint"></p>';
    document.getElementById('trainingCouncilType').value=match?.[1]||'';
    document.getElementById('trainingCouncilState').value=match?.[2]||'SP';
    const cfgDocCro = document.getElementById('cfgDoctorCro') as HTMLInputElement | null;
    if (cfgDocCro) cfgDocCro.value=cro;
    if(cro&&!match)document.getElementById('unstructuredCouncil').textContent='Registro anterior preservado: '+cro;
    const syncCouncil=()=>{const type=(document.getElementById('trainingCouncilType') as any).value,uf=(document.getElementById('trainingCouncilState') as any).value,num=(document.getElementById('trainingCouncilNumber') as any).value.trim();if (cfgDocCro) cfgDocCro.value=type&&uf&&num?type+'-'+uf+' '+num:'';document.getElementById('unstructuredCouncil').textContent='';(document.getElementById('trainingCouncilState') as any).disabled=!type;(document.getElementById('trainingCouncilNumber') as any).disabled=!type;(document.getElementById('trainingCouncilState') as any).parentElement.hidden=!type;(document.getElementById('trainingCouncilNumber') as any).parentElement.hidden=!type;window.pazoUI?.refresh();};
    councilEl.oninput=syncCouncil;councilEl.onchange=syncCouncil;
    document.getElementById('trainingCouncilState').parentElement.hidden=!match;document.getElementById('trainingCouncilNumber').parentElement.hidden=!match;
    document.getElementById('trainingCouncilState').disabled=!match;document.getElementById('trainingCouncilNumber').disabled=!match;
  }
  const installments=['Até 2x','Até 3x','Até 6x','Até 10x','Até 12x','Até 18x','Até 24x'];
  const payment=config.payment_methods||'',install=installments.find(v=>payment.includes('Parcelamento no Cartão ('+v+')'));
  renderTrainingChecks('trainingPayments',['Pix','Dinheiro','Cartão de Débito','Cartão de Crédito à vista','Parcelamento no Cartão'],payment.replace(/Parcelamento no Cartão \(Até \d+x\)/,'Parcelamento no Cartão'),'cfgPaymentMethods');
  const paymentContainer: any=document.getElementById('trainingPayments');const label: any=document.createElement('label');label.textContent='Parcelas ';const select: any=document.createElement('select');select.id='trainingInstallments';select.innerHTML=installments.map(v=>'<option'+(v===(install||'Até 3x')?' selected':'')+'>'+v+'</option>').join('');select.value=install||'Até 3x';label.append(select);paymentContainer.append(label);
  const syncPayment=()=>{select.disabled=![...paymentContainer.querySelectorAll('input')].some(el=>el.checked&&el.value==='Parcelamento no Cartão');document.getElementById('cfgPaymentMethods').value=[...paymentContainer.querySelectorAll('input')].filter(el=>el.checked).map(el=>el.value==='Parcelamento no Cartão'?el.value+' ('+select.value+')':el.value).join(' | ');window.pazoUI?.refresh();};paymentContainer.onchange=syncPayment;select.disabled=![...paymentContainer.querySelectorAll('input')].some(el=>el.checked&&el.value==='Parcelamento no Cartão');
  const insuranceEl = document.getElementById('trainingInsurance');
  if (insuranceEl) {
    const insuranceOptions=['Atendimento exclusivamente particular','Particular com emissão de recibo/nota para reembolso','Atendemos planos e convênios'];
    const insurance=config.insurance||'',mode=insuranceOptions.find(v=>insurance.startsWith(v))||insurance;
    insuranceEl.innerHTML='<label>Modalidade<select id="trainingInsuranceMode">'+trainingOptions(insuranceOptions,mode)+'</select></label><label id="trainingInsuranceNamesLabel">Nomes dos convênios<input id="trainingInsuranceNames" maxlength="500" value="'+escapeHtml(insurance.startsWith(insuranceOptions[2]+': ')?insurance.slice(insuranceOptions[2].length+2):'')+'"></label>';
    document.getElementById('trainingInsuranceMode').value=mode;
    const syncInsurance=()=>{const mode=(document.getElementById('trainingInsuranceMode') as any).value;(document.getElementById('trainingInsuranceNamesLabel') as any).hidden=mode!==insuranceOptions[2];const cfgIns: any = document.getElementById('cfgInsurance');if(cfgIns)cfgIns.value=mode+(mode===insuranceOptions[2]&&(document.getElementById('trainingInsuranceNames') as any).value.trim()?': '+(document.getElementById('trainingInsuranceNames') as any).value.trim():'');};insuranceEl.onchange=syncInsurance;insuranceEl.oninput=syncInsurance;syncInsurance();
  }
  renderTrainingChecks('trainingParking',['Estacionamento próprio gratuito','Estacionamento conveniado','Serviço de Valet / Manobrista','Fácil estacionamento no local','Próximo a metrô / transporte público','Acessibilidade para mobilidade reduzida'],config.parking,'cfgParking');
  const name=document.getElementById('cfgClinicName'),profileName=document.getElementById('spClinicName');name.oninput=()=>{profileName.value=name.value;updateTrainingValidationHighlights();};profileName.oninput=()=>{name.value=profileName.value;};
  window.pazoUI?.refresh();
}


function syncTrainingDurations(){for(const select of document.querySelectorAll('.proc-duration'))if(!select.dataset.initialized){select.value=select.dataset.duration||'';select.dataset.initialized='1';}}

document.getElementById('clinicConfigForm')?.addEventListener('submit', event => {
  event.preventDefault();
  saveClinicConfig();
});
document.getElementById('viewConfig')?.addEventListener('click', event => {
  if (event.target.closest('[data-config-nav="simulation"]')) selectNavigationTab('support-simular');
});

Object.assign(window, { getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing, updateTrainingValidationHighlights, updateCrucialTrainingLockUI, renderProceduresLists, loadClinicConfig, loadChannelConfig, saveBusinessConfig, saveAttendanceBaseConfig, saveClinicConfig, trainingScheduleDays, syncTrainingSchedule, renderTrainingSchedule, loadStructuredTraining, syncTrainingDurations });
