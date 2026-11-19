type ChatChannel = import('../channels').SupportedChannel;
    // Interceptor para injetar X-Workspace-Slug dinamicamente sempre que houver um workspaceSlug ativo
    if (typeof window !== 'undefined' && window.fetch) {
      const _pazoOrigFetch = window.fetch;
      window.fetch = function(input, init) {
        const activeSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
        if (activeSlug && typeof input === 'string' && input.startsWith('/api/')) {
          init = init || {};
          const headers = new Headers(init.headers || {});
          if (!headers.has('X-Workspace-Slug')) {
            headers.set('X-Workspace-Slug', activeSlug);
          }
          init.headers = headers;
        }
        return _pazoOrigFetch.call(this, input, init);
      };
    }

    // ESTADO GLOBAL
    let conversations = [];
    let activePhone = null;
    let activeConversationId = null;
    let activeChannel: ChatChannel = 'whatsapp';
    let channelRevision = 0;
    let activeAiPaused = false;
    let appointments = [];
    let professionals = [];
    let selectedAgendaProfId = 'all';
    let currentConfig = null;
    let currentUser = null;

    // Explicit bridge while the remaining dashboard pages migrate to modules.
    window.pazoState = {
      get conversations() { return conversations; },
      set conversations(v) { conversations = v; },
      get activePhone() { return activePhone; },
      set activePhone(v) { activePhone = v; },
      get activeConversationId() { return activeConversationId; },
      set activeConversationId(v) { activeConversationId = v; },
      get activeChannel() { return activeChannel; },
      set activeChannel(v: ChatChannel) { if (v !== activeChannel) channelRevision++; activeChannel = v; },
      get channelRevision() { return channelRevision; },
      get activeAiPaused() { return activeAiPaused; },
      set activeAiPaused(v) { activeAiPaused = v; },
      get appointments() { return appointments; },
      set appointments(v) { appointments = v; },
      get professionals() { return professionals; },
      set professionals(v) { professionals = v; },
      get currentConfig() { return currentConfig; },
      set currentConfig(v) { currentConfig = v; },
      get currentUser() { return currentUser; },
      set currentUser(v) { currentUser = v; },
      get highestKnownMsgId() { return highestKnownMsgId; },
      set highestKnownMsgId(v) { highestKnownMsgId = v; },
      get highestActiveMsgId() { return highestActiveMsgId; },
      set highestActiveMsgId(v) { highestActiveMsgId = v; },
    };

    // Otimização de polling
    let highestKnownMsgId = 0;
    let highestActiveMsgId = 0;
    let polledMedia = { conversationId: null, ready: 0 };
    let isPollingBusy = false;
    let pollingInterval = null;
    let onboardingRefreshInterval = null;

    // PROCEDIMENTOS PRÉ-CONFIGURADOS (ODONTO & ESTÉTICA)
    const DEFAULT_ODONTO_SERVICES = [
      { name: "Limpeza & Profilaxia", duration: "30 min", note: "Remoção de tártaro e jato de bicarbonato" },
      { name: "Clareamento Dental a Laser", duration: "45 min", note: "Resultados nítidos na primeira sessão" },
      { name: "Clareamento Caseiro com Moldeira", duration: "30 min", note: "Moldeira personalizada para uso noturno" },
      { name: "Alinhadores Invisíveis / Ortodontia", duration: "45 min", note: "Escaneamento 3D inicial e planejamento digital" },
      { name: "Aparelho Fixo Estético / Metálico", duration: "45 min", note: "Manutenção mensal" },
      { name: "Lentes de Resina / Facetas", duration: "2h", note: "Transformação estética sem desgaste dental" },
      { name: "Lentes de Contato de Porcelana", duration: "1h30", note: "Lentes ultrafinas de alta durabilidade" },
      { name: "Implantes Dentários & Próteses", duration: "1h", note: "Cirurgia guiada com anestesia sem dor" },
      { name: "Tratamento de Canal (Endodontia)", duration: "1h", note: "Tecnologia mecanizada em sessão única" },
      { name: "Extração do Siso", duration: "45 min", note: "Avaliação radiográfica prévia obrigatória" },
      { name: "Restaurações Estéticas", duration: "40 min", note: "Resinas com a cor exata do dente" },
      { name: "Tratamento de Gengiva (Periodontia)", duration: "45 min", note: "Controle de sangramentos e inflamações" }
    ];

    const DEFAULT_ESTETICA_SERVICES = [
      { name: "Toxina Botulínica (Botox Facial)", duration: "30 min", note: "Prevenção e suavização de rugas dinâmicas" },
      { name: "Preenchimento Labial com Ácido Hialurônico", duration: "45 min", note: "Definição, contorno e volume natural" },
      { name: "Preenchimento de Malar / Olheiras", duration: "45 min", note: "Efeito lifting e rejuvenescimento do olhar" },
      { name: "Bioestimulador de Colágeno (Sculptra / Radiesse)", duration: "45 min", note: "Firmeza progressiva e combate à flacidez" },
      { name: "Fios de PDO de Sustentação", duration: "1h", note: "Tração tecidual imediata e estímulo de colágeno" },
      { name: "Fios de PDO de Estímulo de Colágeno", duration: "40 min", note: "Melhora da textura e linhas finas" },
      { name: "Lipoaspiração Enzimática de Papada", duration: "30 min", note: "Redução de gordura localizada submentoniana" },
      { name: "Rinomodelação sem Cirurgia", duration: "45 min", note: "Harmonização do dorso e ponta nasal" },
      { name: "Skinbooster / Hidratação Injetável", duration: "30 min", note: "Luminosidade e hidratação profunda da pele" },
      { name: "Microagulhamento com Drug Delivery", duration: "45 min", note: "Tratamento de manchas, poros e cicatrizes" },
      { name: "Peeling Químico Renovador", duration: "30 min", note: "Renovação celular e uniformização do tom" },
      { name: "Drenagem Linfática Facial Pós-Procedimento", duration: "40 min", note: "Redução de edema e recuperação acelerada" }
    ];

    // 1. TEMA (DARK / LIGHT)
    function initTheme() {
      const savedTheme = localStorage.getItem('pazo_theme');
      if (savedTheme === 'light') {
        document.documentElement.classList.remove('dark');
        document.getElementById('themeIcon').className = 'fa-solid fa-sun';
      } else {
        document.documentElement.classList.add('dark');
        document.getElementById('themeIcon').className = 'fa-solid fa-moon';
      }
    }

    function toggleTheme() {
      const isDark = document.documentElement.classList.toggle('dark');
      localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
      document.getElementById('themeIcon').className = isDark ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
    }

    // 2. SELETOR DE MÓDULOS (MENU VERTICAL)
    const pazoPages = {
      plan: { title:'Plano', view:'viewPlan' },
      home: { title:'Início', view:'viewOnboarding' },
      agency: { title:'Torre de Controle', view:'viewAgency' },
      reports: { title:'Relatórios', view:'viewReports' },
      onboarding: { title:'Início', view:'viewOnboarding' },
      chat: { title:'Conversas do WhatsApp', view:'viewChat' },
      agenda: { title:'Agenda', view:'viewAgenda' },
      crm: { title:'Funil', view:'viewCrm' },
      followup: { title:'Follow-up', view:'viewFollowup' },
      tracking: { title:'Tráfego & Integrações', view:'viewTracking' },
      config: { title:'Estúdio de IA', view:'viewConfig' },
      settings: { title:'Seu WhatsApp de atendimento', view:'viewSettings' },
      support: { title:'Suporte', view:'viewSupport' },
      account: { title:'Conta', view:'viewAccount' },
      'workspace-settings': { title:'Configurações do Negócio', view:'viewWorkspaceSettings' }
    };
    function toggleWhatsappMenu() {
      const toggle = document.getElementById('whatsappMenuToggle');
      const submenu = document.getElementById('whatsappSubmenu');
      if (!toggle || !submenu) return;
      submenu.hidden = !submenu.hidden;
      toggle.setAttribute('aria-expanded', String(!submenu.hidden));
    }
    function toggleSidebarCollapse() {
      const collapsed = document.body.classList.toggle('pazo-sidebar-collapsed');
      if (!collapsed) document.getElementById('verticalMenuContainer').classList.remove('pazo-sidebar-peek');
      const trigger = document.getElementById('sidebarCollapseTrigger');
      const label = collapsed ? 'Expandir menu' : 'Recolher menu';
      trigger.setAttribute('aria-expanded', String(!collapsed));
      trigger.setAttribute('aria-label', label);
      trigger.title = label;
      closeAccountMenu();
    }
    const sidebar = document.getElementById('verticalMenuContainer');
    sidebar?.addEventListener('pointerover', event => {
      if (event.pointerType === 'mouse' && document.body.classList.contains('pazo-sidebar-collapsed')) {
        sidebar.classList.toggle('pazo-sidebar-peek', !event.target.closest('#sidebarCollapseTrigger'));
      }
    });
    sidebar?.addEventListener('pointerleave', event => {
      if (event.pointerType === 'mouse') sidebar.classList.remove('pazo-sidebar-peek');
    });
    function toggleVerticalMenu(event) {
      event.stopPropagation();
      const open = document.body.classList.toggle('pazo-nav-open');
      document.getElementById('verticalMenuTrigger').setAttribute('aria-expanded',String(open));
    }
    function closeVerticalMenu() {
      document.body.classList.remove('pazo-nav-open');
      document.getElementById('verticalMenuTrigger')?.setAttribute('aria-expanded','false');
    }
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (document.body.classList.contains('pazo-nav-open')) {
          closeVerticalMenu();
          document.getElementById('verticalMenuTrigger')?.focus();
        }
        closeWorkspaceDropdown();
        closeCreateWorkspaceModal();
        const homeList = document.getElementById('homeWorkspaceList');
        if (homeList && !homeList.classList.contains('hidden')) {
          closeSelectWorkspaceModal();
          document.getElementById('homeWorkspacePickerButton')?.focus();
        }
      }
    });
    function selectNavigationTab(tabId: string, ..._rest: any[]) {
      const simulate = (tabId === 'simulator' || tabId === 'support-simular') && currentUser?.canManageWorkspace === true;
      if (tabId === 'simulator' || tabId === 'support-simular') tabId = 'support';
      if (!Object.hasOwn(pazoPages, tabId)) return;
      const hasWorkspace = isWorkspaceSelected();
      if (tabId === 'plan' && !currentUser?.canManageBilling) tabId = hasWorkspace ? 'chat' : 'home';
      if (tabId==='reports' && (!hasWorkspace || !currentUser?.canManageWorkspace)) tabId=hasWorkspace?'chat':'home';
      if (hasWorkspace && !currentUser?.canManageWorkspace && !['chat','agenda','support','account','crm','agency'].includes(tabId)) tabId = 'chat';
      if (hasWorkspace && tabId === 'agenda' && window.currentAccess?.modules?.agenda !== true) tabId = 'chat';
      if (tabId === 'tracking' && (!hasWorkspace || !currentUser?.canManageWorkspace || !window.currentAccess?.modules?.tracking)) {
        tabId = hasWorkspace ? 'chat' : 'home';
      }
      if ((tabId==='crm' && (!hasWorkspace || !window.currentAccess?.modules?.crm))
        || (tabId==='followup' && (!hasWorkspace || !currentUser?.canManageWorkspace || !window.currentAccess?.modules?.followup))) tabId=hasWorkspace?'chat':'home';
      const isHomeTab = tabId === 'home' || tabId === 'onboarding';
      const page = pazoPages[tabId];
      closeAccountMenu();closeVerticalMenu();closeWorkspaceDropdown();closeSelectWorkspaceModal(); window.pazoUI?.close();
      document.getElementById('selectedMenuLabel').textContent=page.title;
      const pageHeader = document.getElementById('dashboardPageHeader');
      if (pageHeader) pageHeader.textContent = page.title;
      document.title=page.title+' | Pazo'; document.body.dataset.view=tabId;
      for (const [id,item] of Object.entries(pazoPages)) {
        const el = document.getElementById(item.view);
        if (el) {
          if (isHomeTab && item.view === 'viewOnboarding') el.classList.remove('hidden');
          else if (!isHomeTab && item.view === 'viewOnboarding') el.classList.add('hidden');
          else el.classList.toggle('hidden', id !== tabId);
        }
      }
      for (const item of document.querySelectorAll('[data-nav-tab]')) {
        const isCurrent = item.dataset.navTab === tabId || (isHomeTab && item.dataset.navTab === 'onboarding');
        if (isCurrent) item.setAttribute('aria-current','page'); else item.removeAttribute('aria-current');
      }
      const whatsappSubmenu = document.getElementById('whatsappSubmenu');
      const whatsappToggle = document.getElementById('whatsappMenuToggle');
      if (whatsappSubmenu && whatsappToggle) {
        const isWhatsappPage = ['settings', 'config', 'chat'].includes(tabId);
        if (isWhatsappPage) whatsappSubmenu.hidden = false;
        whatsappToggle.setAttribute('aria-expanded', String(!whatsappSubmenu.hidden));
        whatsappToggle.classList.toggle('pazo-nav-group-current', isWhatsappPage);
      }
      let hash = simulate ? '#support-simular' : (isHomeTab ? '' : '#' + tabId);
      if (location.hash !== hash) {
        history.replaceState(null, '', hash || location.pathname);
      }
      if (tabId==='plan') { if (isWorkspaceSelected()) loadBilling(); }
      else if (isHomeTab) { if (isWorkspaceSelected()) loadOnboarding(); }
      else if (tabId==='account') { loadAccountWorkspaces(); loadAccountInvites(); window.loadAccountTemplates?.(); }
      else if (tabId==='agenda') { if (isWorkspaceSelected()) { loadProfessionals(); loadAppointments(); } }
      else if (tabId==='agency') { void window.loadAgencyView?.(); }
      else if (tabId==='reports') { void window.loadReportsView?.(); }
      else if (tabId==='tracking') { void window.loadTrackingView?.(); }
      else if (tabId==='crm') { void window.loadCrmView?.(); }
      else if (tabId==='followup') { void window.loadFollowupView?.(); }
      else if (tabId==='config') { if (isWorkspaceSelected()) { loadClinicConfig().then(updateTrainingValidationHighlights); loadClinicProfileAndWhatsapp(); } }
      else if (tabId==='settings') { if (isWorkspaceSelected()) loadClinicSettingsView(); }
      else if (tabId==='workspace-settings') {
        if (isWorkspaceSelected()) {
          loadWorkspaceSettingsView();
          loadClinicConfig();
          loadClinicProfileAndWhatsapp();
        }
      }
      else if (tabId==='support') { if (isWorkspaceSelected()) initSupportView(simulate ? 'simulation' : 'support'); }
      else if (tabId==='chat') {
        if (hasWorkspace && window.currentAccess?.can_read_history) loadConversations(false);
      }
      syncWorkspaceGatingUI();
      window.pazoUI?.refresh();
    }

    // 3. INICIALIZAÇÃO GERAL
    async function loadCurrentUser() {
      try {
        const res = await fetch('/api/auth/me');
        if (res.status === 401) {
          window.location.href = '/login';
          return false;
        }
        if (!res.ok) throw new Error('Falha ao consultar a conta (' + res.status + ').');
        const data = await res.json();
        if (data && data.user) {
          currentUser = data.user;
          window.currentAccess = data.access || null;
          if (data.access && typeof window.renderOnboarding === 'function') window.renderOnboarding();
          syncWorkspaceGatingUI();
          const nameEl = document.getElementById('topUserName');
          const emailEl = document.getElementById('topUserEmail');

          if (nameEl) nameEl.innerText = data.user.name || 'Sua conta';
          const accountName = document.getElementById('headerAccountName');
          if (accountName) accountName.textContent = (data.user.name || 'Sua conta').trim().split(/\s+/).slice(0, 2).join(' ').toLocaleUpperCase('pt-BR');
          if (emailEl) emailEl.innerText = data.user.email || '';
          const accountEmail = document.getElementById('accountEmail');
          if (accountEmail) accountEmail.value = data.user.email || '';
          return true;
        }
        throw new Error('Resposta inválida ao consultar a conta.');
      } catch (err) {
        currentUser = null;
        console.error("Erro ao carregar usuário logado:", err);
        showToast('Não foi possível carregar sua conta. Recarregue a página para tentar novamente.', 'amber');
        return false;
      }
    }

    async function init() {
      initTheme();

      // Determina a aba ativa e sincroniza imediatamente para evitar flash visual
      const rawHash = location.hash.slice(1);
      const requestedTab = (rawHash === 'home' || rawHash === 'onboarding') ? 'home' : rawHash;
      const route = Object.hasOwn(pazoPages, requestedTab) || ['simulator', 'support-simular'].includes(requestedTab);
      const isWorkspaceContext = Boolean(window.__PAZO_CONTEXT__?.workspaceSlug);
      const isHomePath = typeof window !== 'undefined' && window.location && window.location.pathname.endsWith('/home');
      const defaultTab = (isWorkspaceContext || isHomePath) ? 'home' : 'chat';
      const activeTab = route ? requestedTab : defaultTab;
      const ok = await loadCurrentUser();
      if (!ok) return;
      startLiveBrasiliaSync();
      await loadSidebarWorkspaces();
      if (isWorkspaceSelected()) {
        if (currentUser?.canManageWorkspace) await refreshWhatsappStatusIndicator();
        if (window.currentAccess?.can_read_history) startPolling();
      }
      selectNavigationTab(activeTab);
      revealAccountEntry();
      syncWorkspaceGatingUI();
      if (onboardingRefreshInterval) clearInterval(onboardingRefreshInterval);
      onboardingRefreshInterval = setInterval(() => { if (!document.hidden && isWorkspaceSelected()) loadOnboarding({ background: true }); }, 30000);
    }

    // 7. LOGOUT
    async function handleLogout() {
      if (confirm("Sair da sua conta?")) {
        try {
          await fetch('/api/auth/logout', { method: 'POST' });
        } finally {
          window.location.href = '/login';
        }
      }
    }

    // 9. POLLING DE SINCRONIZAÇÃO EM SEGUNDO PLANO (1 ROW READ)
    function startPolling() {
      if (pollingInterval) clearInterval(pollingInterval);
      pollingInterval = setInterval(checkSync, 3500);
    }

    async function checkSync() {
      if (isPollingBusy || document.hidden) return;
      if (!window.currentAccess?.can_read_history) return;
      isPollingBusy = true;
      try {
        const conversationId = activeConversationId;
        const channel = activeChannel;
        const revision = channelRevision;
        const res = await window.pazoData.chat.sync({ conversationId, lastId: highestKnownMsgId, activeMessageId: highestActiveMsgId },channel);
        if (!res.ok) return;
        const data = await res.json();
        if (revision !== channelRevision) return;
        if (data.server_time) syncServerTime(data.server_time);

        if (data.has_new_global) {
          highestKnownMsgId = data.latest_id;
          await loadConversations(true);
        }
        if (revision !== channelRevision || !conversationId || conversationId !== activeConversationId) return;

        const target = conversations.find(c => c.id === conversationId);
        if (target && channel === 'instagram' && typeof data.active_can_send === 'boolean' && Boolean(target.can_send) !== data.active_can_send) {
          target.can_send = data.active_can_send;
          window.updateChatComposer?.();
          updateAiStatusUI();
          renderConversationList();
        }
        const reason = data.active_handoff_reason ?? null;
        if (typeof data.active_ai_paused === 'boolean' &&
            (activeAiPaused !== data.active_ai_paused || (target?.handoff_reason ?? null) !== reason)) {
          activeAiPaused = data.active_ai_paused;
          if (target) {
            target.ai_paused = activeAiPaused ? 1 : 0;
            target.handoff_reason = reason;
            target.handoff_at = data.active_handoff_at ?? null;
          }
          updateAiStatusUI();
          renderConversationList();
        }

        const previousMedia = polledMedia.conversationId === conversationId ? polledMedia.ready : 0;
        const ready = data.active_media_ready ?? 0;
        if (data.has_new_active || previousMedia !== ready) {
          await loadActiveMessages();
        }
        polledMedia = { conversationId, ready };
      } catch (err) {
        // Silêncio em polling
      } finally {
        isPollingBusy = false;
      }
    }

    // 10. UTILITÁRIOS
    function showToast(msg, color = "emerald") {
      if (typeof window !== 'undefined' && window.showToast && window.showToast !== showToast) {
        return window.showToast(msg, color);
      }
      const toast = document.getElementById('toastNotification');
      const toastMsg = document.getElementById('toastMsg');
      const toastIcon = document.getElementById('toastIcon');

      if (!toast || !toastMsg) return;

      toastMsg.innerText = msg;
      if (color === "purple") {
        toastIcon.className = "fa-solid fa-wand-magic-sparkles text-neutral-400";
      } else if (color === "amber") {
        toastIcon.className = "fa-solid fa-triangle-exclamation text-amber-400";
      } else if (color === "rose") {
        toastIcon.className = "fa-solid fa-circle-exclamation text-rose-400";
      } else {
        toastIcon.className = "fa-solid fa-circle-check text-neutral-400";
      }

      toast.classList.remove('translate-y-20', 'opacity-0');
      setTimeout(() => {
        toast.classList.add('translate-y-20', 'opacity-0');
      }, 3000);
    }

    // -------------------------------------------------------------------------
    // 10. SINCRONIZAÇÃO E FORMATAÇÃO DE DATA E HORA (ESTILO WHATSAPP 24H BRASÍLIA)
    // -------------------------------------------------------------------------
    let serverClockDelta = 0;
    let liveClockInterval = null;

    function syncServerTime(serverIsoString) {
      if (!serverIsoString) return;
      const srv = new Date(serverIsoString).getTime();
      if (!isNaN(srv)) {
        serverClockDelta = srv - Date.now();
        updateLiveBrasiliaClock();
      }
    }

    function getNowBrasilia() {
      return new Date(Date.now() + serverClockDelta);
    }

    function parseIsoDate(isoString) {
      if (!isoString) return null;
      let s = String(isoString).trim();
      if (!s) return null;
      if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T');
      if (!s.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
      const d = new Date(s);
      return isNaN(d.getTime()) ? null : d;
    }

    function getBrasiliaDateParts(d) {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      const ymd = formatter.format(d);
      const [year, month, day] = ymd.split('-').map(Number);
      return { key: ymd, dateObj: new Date(year, month - 1, day) };
    }

    function getBrasiliaDateKey(d) {
      return getBrasiliaDateParts(d).key;
    }

    function capitalizeFirst(str) {
      if (!str) return '';
      return str.charAt(0).toUpperCase() + str.slice(1);
    }

    function formatMessageTime(isoString) {
      const d = parseIsoDate(isoString);
      if (!d) return '';
      return d.toLocaleTimeString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }

    function formatConversationItemTime(isoString) {
      const d = parseIsoDate(isoString);
      if (!d) return '';
      const now = getNowBrasilia();
      const bMsgDate = getBrasiliaDateParts(d);
      const bNowDate = getBrasiliaDateParts(now);

      const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

      if (diffDays <= 0) {
        return d.toLocaleTimeString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      } else if (diffDays === 1) {
        return 'Ontem';
      } else if (diffDays > 1 && diffDays < 7) {
        const weekday = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
        return capitalizeFirst(weekday.replace('.', ''));
      } else {
        return d.toLocaleDateString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
        });
      }
    }

    function getWhatsAppDateDividerLabel(d) {
      if (!d || isNaN(d.getTime())) return '';
      const now = getNowBrasilia();
      const bMsgDate = getBrasiliaDateParts(d);
      const bNowDate = getBrasiliaDateParts(now);

      const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

      if (diffDays <= 0) {
        return 'Hoje';
      } else if (diffDays === 1) {
        return 'Ontem';
      } else if (diffDays > 1 && diffDays < 7) {
        const weekday = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long' });
        return capitalizeFirst(weekday);
      } else {
        return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long', year: 'numeric' });
      }
    }

    function updateLiveBrasiliaClock() {
      const now = getNowBrasilia();

      const timeStr = now.toLocaleTimeString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });

      const shortTimeStr = now.toLocaleTimeString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });

      const weekday = now.toLocaleDateString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        weekday: 'short',
      }).replace('.', '');
      const dayMonth = now.toLocaleDateString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
      });
      const fullDateStr = `${capitalizeFirst(weekday)}, ${dayMonth}`;

      const elClock = document.getElementById('liveBrasiliaClock');
      if (elClock) elClock.innerText = timeStr;

      const elDate = document.getElementById('liveBrasiliaDate');
      if (elDate) elDate.innerText = fullDateStr;
    }

    function startLiveBrasiliaSync() {
      updateLiveBrasiliaClock();
      if (!liveClockInterval) {
        liveClockInterval = setInterval(updateLiveBrasiliaClock, 1000);
      }
      fetchServerTime();
    }

    async function fetchServerTime() {
      try {
        const res = await fetch('/api/time');
        const data = await res.json();
        if (data.server_time) {
          syncServerTime(data.server_time);
        }
      } catch (e) {
        // Fallback para relógio local com timezone America/Sao_Paulo
      }
    }

    const formatTime = formatMessageTime;

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

function revealAccountEntry() {
  const root=document.documentElement;
  const finish=()=>{root.classList.remove('pazo-entry-pending','pazo-entry-revealing');try{sessionStorage.removeItem('pazo_entry_reveal');}catch{}};
  if(!root.classList.contains('pazo-entry-pending') || (typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches)){finish();return;}
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    root.classList.remove('pazo-entry-pending');root.classList.add('pazo-entry-revealing');
    setTimeout(finish,550);
  }));
}

function closeAccountMenu(){document.getElementById('accountQuickMenu')?.classList.add('hidden');document.getElementById('accountMenuTrigger')?.setAttribute('aria-expanded','false');}
function toggleAccountMenu(){
 const menu=document.getElementById('accountQuickMenu'),trigger=document.getElementById('accountMenuTrigger');
 if(!menu.classList.contains('hidden')){closeAccountMenu();return;}
 updateAccountThemeLabel();
 const rect=trigger.getBoundingClientRect();menu.classList.remove('hidden');
 const top=rect.bottom+8;
 menu.style.maxHeight=Math.max(0,innerHeight-top-8)+'px';
 menu.style.right=Math.max(8,innerWidth-rect.right)+'px';
 menu.style.top=top+'px';
 trigger.setAttribute('aria-expanded','true');menu.querySelector('button').focus({preventScroll:true});
}
function accountMenuNavigate(tab,plan=false){selectNavigationTab(tab);if(plan)document.getElementById('plano').scrollIntoView({behavior:'smooth',block:'start'});}
document.addEventListener('click',event=>{if(!event.target.closest('#accountQuickMenu,#accountMenuTrigger'))closeAccountMenu();});
document.addEventListener('keydown',event=>{const menu=document.getElementById('accountQuickMenu');if(!menu||menu.classList.contains('hidden'))return;if(event.key==='Escape'){closeAccountMenu();document.getElementById('accountMenuTrigger').focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const items=[...menu.querySelectorAll('button')] as any[];let i=items.indexOf(document.activeElement);i=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[i].focus();}});
window.addEventListener('resize',closeAccountMenu);

function updateAccountThemeLabel(){const label=document.getElementById('accountThemeLabel');if(label)label.textContent=document.documentElement.classList.contains('dark')?'Modo claro':'Modo escuro';}

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
let availableWorkspaces = [];
let currentActiveWorkspace = null;

function isWorkspaceSelected() {
  const user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : (window.currentUser || null);
  if (window.__PAZO_CONTEXT__ && typeof window.__PAZO_CONTEXT__.workspaceSlug === 'string') {
    if (window.__PAZO_CONTEXT__.workspaceSlug !== '') return true;
    if (!window.__PAZO_CONTEXT__.userSlug && user?.tenantId) return true;
    return false;
  }
  return Boolean(user?.activeWorkspaceSlug || user?.tenantId);
}

async function loadSidebarWorkspaces() {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) return;
    const data = await res.json();
    availableWorkspaces = data.workspaces || [];
    if (data.userSlug && window.__PAZO_CONTEXT__) {
      window.__PAZO_CONTEXT__.userSlug = data.userSlug;
    }
    renderSidebarWorkspaces();
    renderHomeWorkspaceList();
    syncWorkspaceGatingUI();
  } catch (err) {
    console.debug('Falha ao carregar workspaces:', err);
  }
}

function renderSidebarWorkspaces() {
  const currentSlug = window.__PAZO_CONTEXT__?.workspaceSlug || '';
  if (isWorkspaceSelected()) {
    currentActiveWorkspace = availableWorkspaces.find(w => w.slug === currentSlug || w.id === currentSlug) || null;
  } else {
    currentActiveWorkspace = null;
  }

  const labelEl = document.getElementById('sidebarWsLabel');
  const iconEl = document.getElementById('sidebarWsIcon');

  if (labelEl) {
    if (currentActiveWorkspace) {
      labelEl.textContent = currentActiveWorkspace.name || 'Meu Negócio';
      if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-cube text-[var(--pazo-accent)]"></i>';
    } else {
      labelEl.textContent = 'Selecione um negócio';
      if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-layer-group"></i>';
    }
  }

  const homeWsTitle = document.getElementById('homeWorkspaceTitle');
  if (homeWsTitle) {
    homeWsTitle.textContent = currentActiveWorkspace?.name ? currentActiveWorkspace.name : 'Painel do Negócio';
  }

  const listEl = document.getElementById('sidebarWorkspacesList');
  if (listEl) {
    if (!availableWorkspaces || availableWorkspaces.length === 0) {
      listEl.innerHTML = '<p class="p-2.5 text-center text-[11px] text-neutral-400">Nenhum negócio encontrado.</p>';
    } else {
      listEl.innerHTML = availableWorkspaces.map(ws => {
        const isCurrent = currentActiveWorkspace && (currentActiveWorkspace.id === ws.id || currentActiveWorkspace.slug === ws.slug);
        return `
          <button type="button" class="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 transition ${isCurrent ? 'bg-neutral-100/90 dark:bg-neutral-800/90 font-bold border-l-2 border-[var(--pazo-accent)]' : 'text-neutral-700 dark:text-neutral-200'}" onclick="selectWorkspaceFromSidebar('${escapeHtml(ws.slug || ws.id)}')">
            <span class="min-w-0 flex-1 truncate text-xs ${isCurrent ? 'text-neutral-900 dark:text-white font-bold' : 'text-neutral-800 dark:text-neutral-200'}">${escapeHtml(ws.name)}</span>
            ${isCurrent ? '<i class="fa-solid fa-check text-[var(--pazo-accent)] text-xs shrink-0"></i>' : ''}
          </button>
        `;
      }).join('');
    }
  }

  const gearBtn = document.getElementById('workspaceSettingsIconBtn');
  if (gearBtn) {
    gearBtn.classList.toggle('hidden', !currentUser?.canManageWorkspace);
  }
}

function openSelectWorkspaceModal() {
  closeWorkspaceDropdown();
  closeCreateWorkspaceModal();
  selectNavigationTab('home');
  // O clique no atalho termina antes de abrir a lista, para não fechá-la no listener global.
  setTimeout(() => {
    if (document.body.dataset.view === 'home') openHomeWorkspaceList();
    else toggleWorkspaceDropdown();
  }, 0);
}

function toggleHomeWorkspaceList() {
  const list = document.getElementById('homeWorkspaceList');
  if (!list) return;
  if (list.classList.contains('hidden')) openHomeWorkspaceList();
  else closeSelectWorkspaceModal();
}

function openHomeWorkspaceList() {
  const list = document.getElementById('homeWorkspaceList');
  const button = document.getElementById('homeWorkspacePickerButton');
  if (!list || !button) return;
  const search = document.getElementById('homeWorkspaceSearch');
  if (search) search.value = '';
  renderHomeWorkspaceList();
  list.classList.remove('hidden');
  button.setAttribute('aria-expanded', 'true');
  search?.focus();
}

function closeSelectWorkspaceModal() {
  const list = document.getElementById('homeWorkspaceList');
  if (list) list.classList.add('hidden');
  document.getElementById('homeWorkspacePickerButton')?.setAttribute('aria-expanded', 'false');
}

function renderHomeWorkspaceList(query = '') {
  const list = document.getElementById('homeWorkspaceListItems');
  if (!list) return;
  const normalized = query.toLocaleLowerCase('pt-BR').trim();
  const workspaces = availableWorkspaces.filter(ws => !normalized || (ws.name || '').toLocaleLowerCase('pt-BR').includes(normalized));
  if (!workspaces.length) {
    list.innerHTML = `<p class="px-2 py-4 text-center text-xs text-neutral-400">${normalized ? 'Nenhum negócio encontrado para a busca.' : 'Nenhum negócio disponível.'}</p>`;
    return;
  }
  list.innerHTML = workspaces.map(ws => {
    const isCurrent = currentActiveWorkspace && (currentActiveWorkspace.id === ws.id || currentActiveWorkspace.slug === ws.slug);
    const role = ws.is_owner || ws.role === 'admin' ? 'Adm' : 'Membro';
    return `<button type="button" onclick="selectWorkspaceFromSidebar('${escapeHtml(ws.slug || ws.id)}')" class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200">
      <span class="min-w-0"><span class="block truncate text-xs font-bold">${escapeHtml(ws.name)}</span><span class="block text-[10px] text-neutral-400">${role}</span></span>
      ${isCurrent ? '<i class="fa-solid fa-check text-[var(--pazo-accent)] text-xs" aria-hidden="true"></i>' : ''}
    </button>`;
  }).join('');
}

function syncWorkspaceGatingUI() {
  const hasWs = isWorkspaceSelected();
  const canManage = hasWs && currentUser?.canManageWorkspace === true;
  const trackingEnabled = hasWs && window.currentAccess?.modules?.tracking === true;
  const crmEnabled=hasWs && window.currentAccess?.modules?.crm===true;
  const managedCount = availableWorkspaces.filter(workspace => workspace.is_owner || workspace.role==='admin').length;
  const shortcut = document.getElementById('homeAgencyShortcut');
  if (shortcut) shortcut.hidden = managedCount<2;
  const followupEnabled=canManage && window.currentAccess?.modules?.followup===true;
  for (const item of document.querySelectorAll('[data-nav-tab]')) {
    if (item.dataset.navTab === 'agency') item.hidden = !managedCount;
    if (item.dataset.navTab === 'reports') item.hidden = !canManage;
    if (item.dataset.navTab === 'plan') item.hidden = !currentUser?.canManageBilling;
    if (['config','settings'].includes(item.dataset.navTab)) item.hidden = !canManage;
    if (item.dataset.navTab === 'agenda') item.hidden = !hasWs || window.currentAccess?.modules?.agenda !== true;
    if (item.dataset.navTab === 'tracking') item.hidden = !canManage || !trackingEnabled;
    if (item.dataset.navTab === 'crm') item.hidden=!crmEnabled;
    if (item.dataset.navTab === 'followup') item.hidden=!followupEnabled;
    if (item.dataset.navTab === 'onboarding') item.hidden = hasWs && !canManage;
  }
  if (document.body.dataset.view === 'tracking' && (!canManage || !trackingEnabled)) selectNavigationTab(hasWs ? 'chat' : 'home');
  if ((document.body.dataset.view==='crm' && !crmEnabled) || (document.body.dataset.view==='followup' && !followupEnabled)) selectNavigationTab(hasWs?'chat':'home');
  window.syncChatTrackingView?.();
  for (const item of document.querySelectorAll('.pazo-simulation-shortcut,[data-manage-workspace]')) {
    item.classList.toggle('hidden', !canManage);
  }
  const homeNoWs = document.getElementById('homeNoWorkspaceState');
  const homeActiveWs = document.getElementById('homeWorkspaceActiveContainer');
  if (homeNoWs && homeActiveWs) {
    homeNoWs.classList.toggle('hidden', hasWs);
    homeActiveWs.classList.toggle('hidden', !hasWs);
  }

  const operationalViewIds = ['viewChat', 'viewAgenda', 'viewConfig', 'viewSettings', 'viewSupport', 'viewPlan', 'viewWorkspaceSettings'];
  for (const viewId of operationalViewIds) {
    const view = document.getElementById(viewId);
    const gate = document.getElementById(viewId + 'NoWsGate');
    if (gate) gate.classList.toggle('hidden', hasWs);
    if (view) {
      const content = view.querySelector('.pazo-view-content');
      if (content) content.classList.toggle('hidden', !hasWs);
    }
  }

  const gearBtn = document.getElementById('workspaceSettingsIconBtn');
  if (gearBtn) {
    gearBtn.classList.toggle('hidden', !canManage);
  }
}

function toggleWorkspaceDropdown(event?: any) {
  if (event) event.stopPropagation();
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  const chevron = document.getElementById('sidebarWsChevron');
  if (!dropdown) return;
  const isCurrentlyOpen = !dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden', isCurrentlyOpen);
  if (chevron) chevron.style.transform = isCurrentlyOpen ? 'rotate(0deg)' : 'rotate(180deg)';
  document.getElementById('sidebarWorkspaceBtn')?.setAttribute('aria-expanded', String(!isCurrentlyOpen));
}

function closeWorkspaceDropdown() {
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  if (dropdown && !dropdown.classList.contains('hidden')) {
    dropdown.classList.add('hidden');
    const chevron = document.getElementById('sidebarWsChevron');
    if (chevron) chevron.style.transform = 'rotate(0deg)';
    document.getElementById('sidebarWorkspaceBtn')?.setAttribute('aria-expanded', 'false');
  }
}

function selectWorkspaceFromSidebar(targetSlug) {
  closeWorkspaceDropdown();
  closeSelectWorkspaceModal();
  switchWorkspace(targetSlug);
}

function workspacePage(slug, hash = '') {
  const userSlug = window.__PAZO_CONTEXT__?.userSlug || currentUser?.slug;
  return userSlug && slug ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}` : '';
}

function switchWorkspace(targetSlug) {
  const target = workspacePage(targetSlug, location.hash);
  if (target) location.assign(target);
}

function triggerCreateWorkspaceFromSidebar(event) {
  if (event) event.stopPropagation();
  closeWorkspaceDropdown();
  selectNavigationTab('home');
  openCreateWorkspaceModal();
}

function openCreateWorkspaceModal() {
  const modal = document.getElementById('modalCreateWorkspace');
  if (!modal) return;
  modal.classList.remove('hidden');
  const errorBox = document.getElementById('createWsErrorMessage');
  if (errorBox) errorBox.classList.add('hidden');
  document.getElementById('createWsPlanLink')?.classList.add('hidden');
  const niche = document.getElementById('newWorkspaceNiche');
  const agenda = document.getElementById('newWorkspaceAgenda');
  if (niche) niche.value = 'general';
  if (agenda) agenda.checked = true;
  void window.loadTemplatePicker?.(document.getElementById('createWorkspaceTemplate'), document.getElementById('createWorkspaceTemplateStatus'));
  const nameInput = document.getElementById('newWorkspaceName');
  if (nameInput) {
    nameInput.value = '';
    setTimeout(() => nameInput.focus(), 80);
  }
}

function closeCreateWorkspaceModal() {
  document.getElementById('modalCreateWorkspace')?.classList.add('hidden');
}

async function handleCreateWorkspaceSubmit(event) {
  if (event) event.preventDefault();
  const btn = document.getElementById('btnSubmitCreateWorkspace');
  const nameInput = document.getElementById('newWorkspaceName');
  const nicheInput = document.getElementById('newWorkspaceNiche');
  const agendaInput = document.getElementById('newWorkspaceAgenda');
  const planLink = document.getElementById('createWsPlanLink');
  const errorBox = document.getElementById('createWsErrorMessage');
  const errorText = document.getElementById('createWsErrorText');

  const name = (nameInput?.value || '').trim();
  const businessNiche = nicheInput?.value || 'general';
  const modules = { agenda: agendaInput?.checked ?? true };
  const templateId = document.getElementById('createWorkspaceTemplate')?.value;
  planLink?.classList.add('hidden');

  if (name.length < 2 || name.length > 120) {
    if (errorBox && errorText) {
      errorText.textContent = 'O nome do negócio deve ter entre 2 e 120 caracteres.';
      errorBox.classList.remove('hidden');
    }
    return;
  }

  if (errorBox) errorBox.classList.add('hidden');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>Criando...</span>';
  }

  try {
    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, businessNiche, modules, ...(templateId ? { templateId } : {}) })
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 403 && data.code === 'WORKSPACE_LIMIT_REACHED') {
        await loadSidebarWorkspaces();
        const ownWorkspace = currentActiveWorkspace?.is_owner ? currentActiveWorkspace : availableWorkspaces.find(ws => ws.is_owner);
        const destination = workspacePage(ownWorkspace?.slug, '#plan');
        if (planLink && destination) {
          planLink.href = destination;
          planLink.classList.remove('hidden');
        }
      }
      throw new Error(data.error || 'Não foi possível criar o negócio.');
    }
    closeCreateWorkspaceModal();
    showToast('Negócio criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace && data.workspace.slug) {
      switchWorkspace(data.workspace.slug);
    }
  } catch (err) {
    if (errorBox && errorText) {
      errorText.textContent = err.message || 'Erro ao criar negócio.';
      errorBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>Criar negócio</span><i class="fa-solid fa-arrow-right text-[10px]"></i>';
    }
  }
}

document.addEventListener('click', event => {
  if (!event.target.closest('#sidebarWorkspaceWrapper')) {
    closeWorkspaceDropdown();
  }
  if (!event.target.closest('#homeWorkspacePicker')) {
    closeSelectWorkspaceModal();
  }
});

Object.defineProperty(window, "currentUser", { configurable: true, get: () => currentUser, set: value => { currentUser = value; } });

Object.assign(window, {
  get conversations() { return conversations; },
  set conversations(v) { conversations = v; },
  get activePhone() { return activePhone; },
  set activePhone(v) { activePhone = v; },
  get activeConversationId() { return activeConversationId; },
  set activeConversationId(v) { activeConversationId = v; },
  get activeAiPaused() { return activeAiPaused; },
  set activeAiPaused(v) { activeAiPaused = v; },
  get appointments() { return appointments; },
  set appointments(v) { appointments = v; },
  get professionals() { return professionals; },
  set professionals(v) { professionals = v; },
  get selectedAgendaProfId() { return selectedAgendaProfId; },
  set selectedAgendaProfId(v) { selectedAgendaProfId = v; },
  get currentConfig() { return currentConfig; },
  set currentConfig(v) { currentConfig = v; },
  get highestKnownMsgId() { return highestKnownMsgId; },
  set highestKnownMsgId(v) { highestKnownMsgId = v; },
  get highestActiveMsgId() { return highestActiveMsgId; },
  set highestActiveMsgId(v) { highestActiveMsgId = v; },
  get isPollingBusy() { return isPollingBusy; },
  set isPollingBusy(v) { isPollingBusy = v; },
  get pollingInterval() { return pollingInterval; },
  set pollingInterval(v) { pollingInterval = v; },
  get onboardingRefreshInterval() { return onboardingRefreshInterval; },
  set onboardingRefreshInterval(v) { onboardingRefreshInterval = v; },
  get availableWorkspaces() { return availableWorkspaces; },
  set availableWorkspaces(v) { availableWorkspaces = v; },
  get currentActiveWorkspace() { return currentActiveWorkspace; },
  set currentActiveWorkspace(v) { currentActiveWorkspace = v; },
  DEFAULT_ODONTO_SERVICES,
  DEFAULT_ESTETICA_SERVICES,
  initTheme,
  toggleTheme,
  toggleWhatsappMenu,
  toggleSidebarCollapse,
  toggleVerticalMenu,
  closeVerticalMenu,
  selectNavigationTab,
  loadCurrentUser,
  init,
  handleLogout,
  startPolling,
  checkSync,
  showToast,
  syncServerTime,
  getNowBrasilia,
  parseIsoDate,
  getBrasiliaDateParts,
  getBrasiliaDateKey,
  capitalizeFirst,
  formatMessageTime,
  formatConversationItemTime,
  getWhatsAppDateDividerLabel,
  updateLiveBrasiliaClock,
  startLiveBrasiliaSync,
  fetchServerTime,
  escapeHtml,
  revealAccountEntry,
  closeAccountMenu,
  toggleAccountMenu,
  accountMenuNavigate,
  updateAccountThemeLabel,
  isWorkspaceSelected,
  loadSidebarWorkspaces,
  renderSidebarWorkspaces,
  openSelectWorkspaceModal,
  toggleHomeWorkspaceList,
  openHomeWorkspaceList,
  closeSelectWorkspaceModal,
  renderHomeWorkspaceList,
  syncWorkspaceGatingUI,
  toggleWorkspaceDropdown,
  closeWorkspaceDropdown,
  selectWorkspaceFromSidebar,
  switchWorkspace,
  triggerCreateWorkspaceFromSidebar,
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
});

if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
      void init();
    });
  } else if (!(window as any).happyDOM) {
    void init();
  }
}

