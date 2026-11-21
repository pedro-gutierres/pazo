import type { SupportedChannel } from '../channels';
import { businessDataBlockers } from '../business-rules';
import type { BotConfig, ProcedureItem } from '../types';
import { simulationTab } from '../dashboard-navigation';
import { configApi } from './config-api';
import { dashboardState } from './state';
import { bindStudioChannelFields, loadStudioChannel, readStudioChannel } from './studio-fields';
import { confirmFunnelImpact, funnelWorkspace, funnelsApi } from './funnels-api';
import { funnelDescriptions, type ListedFunnel } from '../funnel-contract';

    function requiresSchedulingData(channel?: SupportedChannel) {
      const channels = currentAccess?.channels;
      if (!channels) return currentAccess?.modules?.agenda !== false;
      return channel ? channels[channel].requires_catalog : Object.values(channels).some(item => item.requires_catalog);
    }

    function getMissingListFromConfig(cfg: BotConfig | null, agenda = requiresSchedulingData()) {
      if (!cfg?.clinic_name?.trim()) return ['Nome do negócio'];
      const labels = {
        business_data: 'Horário, serviço ou oferta',
        business_hours: 'Dias e horários da equipe',
        bookable_offer: 'Ao menos um serviço com duração',
      };
      return businessDataBlockers(cfg, agenda).map(blocker => labels[blocker]);
    }

    function isCrucialTrainingComplete(channel?: SupportedChannel) {
      return (channel ? currentAccess?.channels?.[channel]?.readiness?.training : undefined)
        ?? currentAccess?.readiness?.training ?? getMissingListFromConfig(dashboardState.currentConfig).length === 0;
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
      const banner = document.getElementById('configCrucialStatusBanner');
      if (!banner) return;
      banner.hidden = true;
      banner.textContent = '';
    }

    function updateCrucialTrainingLockUI() {
      const missingSaved = getMissingListFromConfig(dashboardState.currentConfig, requiresSchedulingData(dashboardState.activeChannel));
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
      const kind = proc.kind || 'service';

      return `
        <div class="proc-row flex flex-col md:flex-row md:items-start gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700/60 hover:border-neutral-300 dark:hover:border-neutral-600 transition" data-category="${escapeHtml(cat)}">
          <!-- Checkbox + Nome + Categoria -->
          <div class="flex items-start gap-2 md:w-5/12 min-w-0 md:pt-1.5">
            <input type="checkbox" class="proc-checkbox rounded text-[var(--pazo-accent)] focus:ring-0 w-4 h-4 shrink-0 cursor-pointer mt-0.5" ${isChecked ? 'checked' : ''}>
            <div class="w-full space-y-1.5">
              <input type="text" class="proc-name w-full bg-transparent font-bold text-xs text-neutral-800 dark:text-neutral-100 border-b border-transparent hover:border-neutral-300 focus:border-[var(--pazo-accent)] focus:outline-none px-1" value="${escapeHtml(name)}" placeholder="Nome do serviço ou oferta">
              <select class="proc-kind" aria-label="Tipo da oferta">
                <option value="service"${kind === 'service' ? ' selected' : ''}>Serviço</option>
                <option value="physical"${kind === 'physical' ? ' selected' : ''}>Produto físico</option>
                <option value="digital"${kind === 'digital' ? ' selected' : ''}>Produto digital</option>
              </select>
              <input type="text" class="proc-category w-full px-2 py-1 text-[11px] bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-700 dark:text-neutral-300 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Categoria (opcional, ex: Odontologia)" value="${escapeHtml(cat)}">
            </div>
          </div>
          
          <!-- Duração e Preço -->
          <div class="md:w-3/12 flex flex-col gap-1.5 md:pt-0.5">
            <div class="${currentAccess?.modules?.agenda === false || kind !== 'service' ? 'hidden' : ''}" data-offer-duration>
              <select class="proc-duration" data-duration="${escapeHtml(duration)}" aria-label="Duração do serviço">${trainingOptions(TRAINING_DURATIONS,duration,'Selecione a duração')}</select>
            </div>
            <input type="text" class="proc-price w-full px-2.5 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Preço (ex: R$ 250 ou A partir de...)" value="${escapeHtml(price)}">
          </div>

          <!-- Observações (3 linhas) + Remover -->
          <div class="flex-1 flex items-start gap-2">
            <textarea rows="3" maxlength="500" aria-label="Descrição da oferta" class="proc-note w-full px-3 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)] leading-relaxed resize-none" placeholder="${offerDescriptionHint(kind)}">${escapeHtml(note)}</textarea>
            <button type="button" data-remove-offer class="p-1.5 text-neutral-400 hover:text-rose-500 rounded-lg transition shrink-0 md:mt-1" aria-label="Remover oferta">
              <i class="fa-regular fa-trash-can text-xs"></i>
            </button>
          </div>
        </div>
      `;
    }

    function offerDescriptionHint(kind: ProcedureItem['kind']) {
      if (kind === 'physical') return 'Descreva o produto, a entrega ou a retirada.';
      if (kind === 'digital') return 'Descreva o produto e como a pessoa recebe acesso.';
      return 'Descreva o serviço e como ele funciona.';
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

    let studioFunnels: ListedFunnel[] = [];
    let savedFunnel: string | null = null;
    const studioFunnel = document.getElementById('cfgFunnel') as unknown as HTMLSelectElement;

    function renderFunnelHint() {
      const selected = studioFunnels.find(funnel => funnel.id === studioFunnel?.value);
      const message = document.getElementById('studioFunnelHint');
      if (message) {
        const hint = selected ? funnelDescriptions[selected.objective_type].label : studioFunnels.length
          ? 'Selecione um funil para preparar o atendimento.' : 'Crie um funil para usar neste canal.';
        const changed = (studioFunnel?.value || null) !== savedFunnel;
        message.textContent = hint + (changed ? ' Salve os parâmetros para aplicar a seleção.' : '');
      }
      const priceHint = document.getElementById('studioPriceHint');
      if (priceHint) {
        const price = selected?.objective_type === 'schedule_paid' ? 'Neste funil, o valor do atendimento é definido no wizard.'
          : selected?.objective_type === 'schedule_free' ? 'Neste funil, a IA apresenta o atendimento como cortesia.' : '';
        priceHint.textContent = price;
        priceHint.hidden = !price;
      }
      const edit = document.querySelector('[data-studio-funnel="edit"]') as unknown as HTMLButtonElement;
      if (edit) {
        edit.hidden = !selected;
        edit.classList.toggle('hidden', !selected);
      }
    }

    function renderStudioFunnel(value: string | null) {
      if (!studioFunnel) return;
      studioFunnel.replaceChildren();
      for (const funnel of [{ id: '', name: 'Sem funil selecionado' }, ...studioFunnels]) {
        const option = document.createElement('option');
        option.value = funnel.id;
        option.textContent = funnel.name;
        studioFunnel.append(option);
      }
      studioFunnel.value = value && studioFunnels.some(funnel => funnel.id === value) ? value : '';
      renderFunnelHint();
    }

    studioFunnel?.addEventListener('change', renderFunnelHint);

    function renderStudioAttendance(attendance) {
      loadStudioChannel(attendance);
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

    async function loadChannelConfig(channel: SupportedChannel, funnelSelection?: string) {
      const workspace = funnelWorkspace();
      const revision = ++studioLoad;
      const button = document.getElementById('btnSaveConfig');
      const status = document.getElementById('studioChannelStatus');
      const form = document.getElementById('clinicConfigForm');
      button.disabled = true;
      form.hidden = true;
      status.hidden = false;
      status.textContent = 'Carregando atendimento…';
      try {
        const [response, funnels] = await Promise.all([configApi.channel(channel, workspace), funnelsApi.list(workspace)]);
        const data = await response.json();
        if (revision !== studioLoad || workspace !== funnelWorkspace()) return;
        if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
        studioChannel = channel;
        dashboardState.currentConfig = { ...dashboardState.currentConfig,
          channels: { ...dashboardState.currentConfig?.channels,[channel]:data.config } };
        studioFunnels = funnels.filter(funnel => funnel.active);
        savedFunnel = data.config.funnel_id ?? null;
        renderStudioAttendance(data.config);
        renderStudioFunnel(funnelSelection || savedFunnel);
        form.hidden = false;
        button.disabled = false;
        status.hidden = true;
      } catch {
        if (revision !== studioLoad || workspace !== funnelWorkspace()) return;
        status.textContent = 'Não foi possível carregar os parâmetros deste canal. Reabra a página para tentar novamente.';
      }
    }

    async function loadClinicConfig() {
      try {
        const response = await configApi.business();
        if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
        const data = await response.json();
        dashboardState.currentConfig = data.config || {};
        for (const [id, value] of Object.entries({
          cfgDoctorName: dashboardState.currentConfig.doctor_name,
          cfgDoctorCro: dashboardState.currentConfig.doctor_cro,
          cfgPaymentMethods: dashboardState.currentConfig.payment_methods,
          cfgInsurance: dashboardState.currentConfig.insurance,
          cfgDelayTolerance: dashboardState.currentConfig.delay_tolerance,
          cfgAddress: dashboardState.currentConfig.address,
          cfgParking: dashboardState.currentConfig.parking,
          cfgClinicalRules: dashboardState.currentConfig.clinical_rules,
        })) {
          const field = document.getElementById(id);
          if (field) field.value = value || '';
        }

        // Preenche campos
        if (dashboardState.currentConfig.clinic_name) {
          const topBadge = document.getElementById('topClinicNameBadge');
          if (topBadge) topBadge.innerText = dashboardState.currentConfig.clinic_name;
        }
        const cfgHoursEl = document.getElementById('cfgHours') as HTMLInputElement | null;
        if (cfgHoursEl) cfgHoursEl.value = dashboardState.currentConfig.hours || '';
        if (document.getElementById('cfgHolidayService')) {
          (document.getElementById('cfgHolidayService') as HTMLInputElement).checked = !!dashboardState.currentConfig.holiday_service;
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

    function readOfferRows(): ProcedureItem[] {
      return [...document.querySelectorAll('.proc-row')].flatMap(row => {
        const value = (selector: string) => {
          const field = row.querySelector(selector);
          return field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement
            ? field.value.trim() : '';
        };
        const name = value('.proc-name');
        if (!name) return [];
        const kind = value('.proc-kind') as ProcedureItem['kind'];
        const active = row.querySelector('.proc-checkbox');
        return [{
          name, kind, checked: active instanceof HTMLInputElement && active.checked,
          duration: kind === 'service' ? value('.proc-duration') || undefined : undefined,
          price: value('.proc-price') || undefined,
          note: value('.proc-note') || undefined,
          category: value('.proc-category') || undefined,
        }];
      });
    }

    async function saveBusinessConfig() {
      if(!unstructuredHours && trainingScheduleDays().some(d=>d.enabled&&(d.startHour+':'+d.startMinute)>=(d.endHour+':'+d.endMinute)))return showToast('Revise os horários: o término deve ser depois do início.','amber');
      const btn = document.getElementById('btnSaveBusinessConfig');
      const btnText = document.getElementById('btnSaveBusinessConfigText');

      if (btnText) btnText.innerText = "Salvando negócio...";
      if (btn) btn.disabled = true;

      const procedureItems = readOfferRows().length > 0 ? readOfferRows() : (dashboardState.currentConfig?.procedure_items || []);

      const holidayService = (document.getElementById('cfgHolidayService') as any)?.checked || false;

      const configPayload = {
        ...(unstructuredHours ? {} : { schedule_days: trainingScheduleDays() }),
        doctor_name: (document.getElementById('cfgDoctorName') as any)?.value.trim() || undefined,
        doctor_cro: (document.getElementById('cfgDoctorCro') as any)?.value.trim() || undefined,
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
      };

      try {
        const businessPayload = Object.fromEntries(
          Object.entries(configPayload).map(([key,value])=>[key,value===undefined?null:value])
        );
        const res = await configApi.saveBusiness(businessPayload);
        const data = await res.json();

        if (data.success) {
          const wsNameEl = document.getElementById('wsEditName') as HTMLInputElement | null;
          if (wsNameEl && wsNameEl.value.trim()) {
            try {
              const wsRes = await fetch('/api/workspace/settings', {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  name: wsNameEl.value.trim(),
                  modules: {
                    agenda: true,
                    tracking: true,
                    crm: true,
                    followup: true,
                    health: (document.getElementById('wsEditHealth') as HTMLInputElement)?.checked ?? false,
                  },
                })
              });
              if (wsRes.ok) {
                const topBadge = document.getElementById('topClinicNameBadge');
                if (topBadge) topBadge.innerText = wsNameEl.value.trim();
              }
            } catch (_) {}
          }
          await loadOnboarding();
          dashboardState.currentConfig = data.config;
          if (data.config.clinic_name) {
            document.getElementById('topClinicNameBadge').innerText = data.config.clinic_name;
          }
          updateCrucialTrainingLockUI();
          updateTrainingValidationHighlights();

          if (isCrucialTrainingComplete()) {
            showToast("Dados do negócio salvos.", "emerald");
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

    async function saveOffersConfig() {
      const btn = document.getElementById('btnSaveOffersConfig') as HTMLButtonElement | null;
      const btnText = document.getElementById('btnSaveOffersConfigText');

      if (btnText) btnText.innerText = "Salvando ofertas...";
      if (btn) btn.disabled = true;

      const procedureItems = readOfferRows();
      const payload = {
        procedure_items: procedureItems,
        procedures: procedureItems.filter(p => p.checked && p.name).map(p => p.name),
      };

      try {
        const res = await configApi.saveBusiness(payload);
        const data = await res.json();

        if (data.success) {
          await loadOnboarding();
          dashboardState.currentConfig = data.config;
          renderProceduresLists(dashboardState.currentConfig.procedure_items);
          updateCrucialTrainingLockUI();
          updateTrainingValidationHighlights();
          showToast("Ofertas e produtos salvos com sucesso.", "emerald");
        } else {
          alert("Erro ao salvar: " + (data.error || "Tente novamente"));
        }
      } catch (err: any) {
        showToast(err.message || "Não foi possível salvar as ofertas e produtos.", "rose");
      } finally {
        if (btnText) btnText.innerText = "Salvar ofertas e produtos";
        if (btn) btn.disabled = false;
      }
    }

    async function saveClinicConfig() {
      const btn=document.getElementById('btnSaveConfig');
      if (btn?.disabled) return;
      const channel = studioChannel;
      const revision = studioLoad;
      const workspace = funnelWorkspace();
      const current = () => revision === studioLoad && workspace === funnelWorkspace();
      if(btn)btn.disabled=true;
      const selected=name=>[...document.getElementsByName(name)].find(r=>r.checked)?.value;
      const patch: Record<string,unknown> = {
        ...readStudioChannel(),
        ...((studioFunnel?.value || null) !== savedFunnel ? { funnel_id: studioFunnel.value || null, previous_funnel_id: savedFunnel } : {}),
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
        let res = await configApi.saveChannel(channel,patch,workspace);
        let data = await res.json();
        if (!current()) return;
        if (data.code === 'FUNNEL_CONFIRMATION') {
          if (!await confirmFunnelImpact(data) || !current()) return;
          res = await configApi.saveChannel(channel,{ ...patch, confirmation: data.confirmation },workspace);
          data = await res.json();
        }
        if (!current()) return;
        if(!res.ok)throw new Error(data.error||'Não foi possível salvar os parâmetros.');
        savedFunnel = data.config.funnel_id ?? null;
        renderFunnelHint();
        dashboardState.currentConfig={...dashboardState.currentConfig,channels:{...dashboardState.currentConfig?.channels,[channel]:data.config}};
        await loadOnboarding();
        showToast('Parâmetros do canal salvos.','emerald');
      } catch(err) { if (current()) showToast(err.message,'rose'); }
      finally { if (btn && current()) btn.disabled=false; }
    }

// Structured training controls keep the textual BotConfig contract used by prompt.ts.
const TRAINING_DURATIONS=['15 min','20 min','30 min','40 min','45 min','50 min','1h','1h 15min','1h 30min','2h','2h 30min','3h','4h'];
const TRAINING_DAYS=[[1,'Segunda-feira'],[2,'Terça-feira'],[3,'Quarta-feira'],[4,'Quinta-feira'],[5,'Sexta-feira'],[6,'Sábado'],[0,'Domingo']];
let unstructuredHours=null;
function trainingOptions(values,current,empty='Não especificar') {
  return '<option value="">'+empty+'</option>'+[...new Set([...values,...(current&&!values.includes(current)?[current]:[])])].map(v=>'<option value="'+escapeHtml(v)+'"'+(v===current?' selected':'')+'>'+escapeHtml(v)+'</option>').join('');
}
function trainingScheduleDays(): any[]{return [...document.querySelectorAll('[data-training-day]')].map((row: any)=>({day:Number(row.dataset.trainingDay),enabled:row.querySelector('input')?.checked,...Object.fromEntries([...row.querySelectorAll('select')].map((el: any)=>[el.dataset.part,el.value]))}));}
function syncTrainingSchedule(){
  unstructuredHours=null;const days=trainingScheduleDays();let invalid=false;const text=[];
  for(const day of days){const row=document.querySelector('[data-training-day="'+day.day+'"]');if (!row) continue;row.classList.toggle('is-disabled',!day.enabled);const dt = row.querySelector('.pazo-day-times') as any; if (dt) dt.hidden=!day.enabled;
    for(const select of row.querySelectorAll('select'))(select as any).disabled=!day.enabled;
    if(day.enabled){const start=day.startHour+':'+day.startMinute,end=day.endHour+':'+day.endMinute;if(start>=end)invalid=true;text.push(TRAINING_DAYS.find(d=>d[0]===day.day)[1]+': '+start+' às '+end);}}
  const cfgHours = document.getElementById('cfgHours') as HTMLInputElement | null;
  if (cfgHours) cfgHours.value=invalid?'':text.join(' | ');
  const schedErr = document.getElementById('trainingScheduleError');
  if (schedErr) schedErr.textContent=invalid?'O horário final deve ser maior que o inicial em todos os dias marcados.':!text.length?'Marque pelo menos um dia de atendimento.':'';
  updateTrainingValidationHighlights();window.pazoUI?.refresh();
}
function renderTrainingSchedule(config){
  const schedEl = document.getElementById('trainingSchedule');
  if (!schedEl) return;
  const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0')),minutes=['00','10','20','30','40','50'];
  const stored=Array.isArray(config.schedule_days)?config.schedule_days:null;
  const hasStandardHours = /^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours || '');
  schedEl.innerHTML=TRAINING_DAYS.map(([day,label])=>{
    const value=stored?.find(d=>d.day===day)||{enabled:hasStandardHours&&Number(day)>0&&Number(day)<6,startHour:'08',startMinute:'00',endHour:'18',endMinute:'00'};
    const fields=['startHour','startMinute','endHour','endMinute'].map((part,i)=>'<label><span class="pazo-sr-only">'+label+' '+part+'</span><select data-part="'+part+'" aria-label="'+label+' '+part+'" onchange="syncTrainingSchedule()">'+(part.endsWith('Hour')?hours:minutes).map(v=>'<option value="'+v+'"'+(v===value[part]?' selected':'')+'>'+v+'</option>').join('')+'</select></label>');
    return '<div class="pazo-training-day" data-training-day="'+day+'"><label class="pazo-day-label"><input type="checkbox" onchange="syncTrainingSchedule()" '+(value.enabled?'checked':'')+'> '+label+'</label><div class="pazo-day-times"><span>Das</span>'+fields[0]+':'+fields[1]+'<span>às</span>'+fields[2]+':'+fields[3]+'</div></div>';
  }).join('');
  for(const row of document.querySelectorAll('[data-training-day]')){
    const d=stored?.find(d=>d.day===Number(row.dataset.trainingDay));
    for(const select of row.querySelectorAll('select'))select.value=d?.[select.dataset.part]||(select.dataset.part==='startHour'?'08':select.dataset.part==='endHour'?'18':'00');
  }
  syncTrainingSchedule();
  if(!stored&&config.hours&&!hasStandardHours){
    unstructuredHours=config.hours;
    const cfgH = document.getElementById('cfgHours') as HTMLInputElement | null;
    if (cfgH) cfgH.value=config.hours;
    const errEl = document.getElementById('trainingScheduleError');
    if (errEl) errEl.textContent='Texto anterior preservado: '+config.hours+'. Revise os dias abaixo para substituir pelos horários estruturados.';
  }
}
function renderTrainingChecks(container,options,current,target){
  const box = document.getElementById(container);
  if (!box) return;
  const saved=(current||'').split(' | ');const known=options.filter(v=>saved.includes(v));
  const extra=saved.filter(v=>v&&!options.includes(v));
  box.innerHTML=[...options,...extra].map(v=>'<label class="pazo-quick-choice"><input type="checkbox" value="'+escapeHtml(v)+'" '+(known.includes(v)||extra.includes(v)?'checked':'')+'> '+escapeHtml(v)+'</label>').join('');
  box.onchange=()=>{
    const targetEl = document.getElementById(target) as HTMLInputElement | null;
    if (targetEl) targetEl.value=[...box.querySelectorAll('input')].filter(e=>e.checked).map(e=>e.value).join(' | ');
  };
}
function loadStructuredTraining(config){
  const el = (id: string) => document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
  const payEl = el('cfgPaymentMethods'); if (payEl) payEl.value=config.payment_methods||'';
  const parkEl = el('cfgParking'); if (parkEl) parkEl.value=config.parking||'';
  const delayEl = el('cfgDelayTolerance');
  if (delayEl) {
    delayEl.innerHTML=trainingOptions(['Tolerância de 10 minutos','Tolerância de 15 minutos','Tolerância de 20 minutos','Tolerância de 30 minutos','Sem tolerância para atrasos (sujeito a reagendamento)'],config.delay_tolerance||'');
    delayEl.value=config.delay_tolerance||'';
  }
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
  if (document.getElementById('trainingPayments')) {
    const installments=['Até 2x','Até 3x','Até 6x','Até 10x','Até 12x','Até 18x','Até 24x'];
    const payment=config.payment_methods||'',install=installments.find(v=>payment.includes('Parcelamento no Cartão ('+v+')'));
    renderTrainingChecks('trainingPayments',['Pix','Dinheiro','Cartão de Débito','Cartão de Crédito à vista','Parcelamento no Cartão'],payment.replace(/Parcelamento no Cartão \(Até \d+x\)/,'Parcelamento no Cartão'),'cfgPaymentMethods');
    const paymentContainer: any=document.getElementById('trainingPayments');
    if (paymentContainer) {
      const label: any=document.createElement('label');label.textContent='Parcelas ';const select: any=document.createElement('select');select.id='trainingInstallments';select.innerHTML=installments.map(v=>'<option'+(v===(install||'Até 3x')?' selected':'')+'>'+v+'</option>').join('');select.value=install||'Até 3x';label.append(select);paymentContainer.append(label);
      const syncPayment=()=>{select.disabled=![...paymentContainer.querySelectorAll('input')].some(el=>el.checked&&el.value==='Parcelamento no Cartão');const cfgPay = document.getElementById('cfgPaymentMethods') as HTMLInputElement | null; if (cfgPay) cfgPay.value=[...paymentContainer.querySelectorAll('input')].filter(el=>el.checked).map(el=>el.value==='Parcelamento no Cartão'?el.value+' ('+select.value+')':el.value).join(' | ');window.pazoUI?.refresh();};paymentContainer.onchange=syncPayment;select.disabled=![...paymentContainer.querySelectorAll('input')].some(el=>el.checked&&el.value==='Parcelamento no Cartão');
    }
  }
  const insuranceEl = document.getElementById('trainingInsurance');
  if (insuranceEl) {
    const insuranceOptions=['Atendimento exclusivamente particular','Particular com emissão de recibo/nota para reembolso','Atendemos planos e convênios'];
    const insurance=config.insurance||'',mode=insuranceOptions.find(v=>insurance.startsWith(v))||insurance;
    insuranceEl.innerHTML='<label>Modalidade<select id="trainingInsuranceMode">'+trainingOptions(insuranceOptions,mode)+'</select></label><label id="trainingInsuranceNamesLabel">Nomes dos convênios<input id="trainingInsuranceNames" maxlength="500" value="'+escapeHtml(insurance.startsWith(insuranceOptions[2]+': ')?insurance.slice(insuranceOptions[2].length+2):'')+'"></label>';
    document.getElementById('trainingInsuranceMode').value=mode;
    const syncInsurance=()=>{const mode=(document.getElementById('trainingInsuranceMode') as any).value;(document.getElementById('trainingInsuranceNamesLabel') as any).hidden=mode!==insuranceOptions[2];const cfgIns: any = document.getElementById('cfgInsurance');if(cfgIns)cfgIns.value=mode+(mode===insuranceOptions[2]&&(document.getElementById('trainingInsuranceNames') as any).value.trim()?': '+(document.getElementById('trainingInsuranceNames') as any).value.trim():'');};insuranceEl.onchange=syncInsurance;insuranceEl.oninput=syncInsurance;syncInsurance();
  }
  if (document.getElementById('trainingParking')) {
    renderTrainingChecks('trainingParking',['Estacionamento próprio gratuito','Estacionamento conveniado','Serviço de Valet / Manobrista','Fácil estacionamento no local','Próximo a metrô / transporte público','Acessibilidade para mobilidade reduzida'],config.parking,'cfgParking');
  }
  window.pazoUI?.refresh();
}


function syncTrainingDurations(){for(const select of document.querySelectorAll('.proc-duration'))if(!select.dataset.initialized){select.value=select.dataset.duration||'';select.dataset.initialized='1';}}

document.getElementById('clinicConfigForm')?.addEventListener('submit', event => {
  event.preventDefault();
  saveClinicConfig();
});
document.getElementById('offersConfigForm')?.addEventListener('submit', event => {
  event.preventDefault();
  saveOffersConfig();
});
document.getElementById('viewConfig')?.addEventListener('click', event => {
  if (event.target.closest('[data-config-nav="simulation"]')) selectNavigationTab(simulationTab(studioChannel));
});
document.getElementById('addBusinessOffer')?.addEventListener('click', () => addNewProcedureRow());
document.getElementById('generalServicesList')?.addEventListener('click', event => {
  const button = event.target.closest('[data-remove-offer]');
  if (button) removeProcedureRow(button);
});
document.getElementById('generalServicesList')?.addEventListener('change', event => {
  if (!event.target.matches('.proc-kind')) return;
  const row = event.target.closest('.proc-row');
  const kind = event.target.value;
  row.querySelector('[data-offer-duration]').classList.toggle('hidden', kind !== 'service' || currentAccess?.modules?.agenda === false);
  row.querySelector('.proc-note').placeholder = offerDescriptionHint(kind);
});

Object.assign(window, { getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing, updateTrainingValidationHighlights, updateCrucialTrainingLockUI, renderProceduresLists, loadClinicConfig, loadChannelConfig, saveBusinessConfig, saveOffersConfig, saveClinicConfig, trainingScheduleDays, syncTrainingSchedule, renderTrainingSchedule, loadStructuredTraining, syncTrainingDurations });

(Array.from(document.querySelectorAll('[data-studio-funnel]')) as unknown as HTMLButtonElement[]).forEach(button => button.addEventListener('click', () => {
  const edit = button.dataset.studioFunnel === 'edit';
  const funnelId = studioFunnel?.value;
  if (edit && !funnelId) return;
  selectNavigationTab('funis', edit ? { funnelId, returnChannel: studioChannel } : { createFunnel: true, returnChannel: studioChannel });
}));

bindStudioChannelFields();
