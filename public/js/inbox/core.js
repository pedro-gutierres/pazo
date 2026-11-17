    // Interceptor para injetar X-Workspace-Slug quando disponível no contexto da URL
    if (window.__PAZO_CONTEXT__ && window.__PAZO_CONTEXT__.workspaceSlug) {
      const _pazoOrigFetch = window.fetch;
      window.fetch = function(input, init) {
        if (typeof input === 'string' && input.startsWith('/api/')) {
          init = init || {};
          const headers = new Headers(init.headers || {});
          if (!headers.has('X-Workspace-Slug')) {
            headers.set('X-Workspace-Slug', window.__PAZO_CONTEXT__.workspaceSlug);
          }
          init.headers = headers;
        }
        return _pazoOrigFetch.call(this, input, init);
      };
    }

    // ESTADO GLOBAL
    let conversations = [];
    let activePhone = null;
    let activeAiPaused = false;
    let appointments = [];
    let professionals = [];
    let selectedAgendaProfId = 'all';
    let currentConfig = null;
    let currentUser = null;

    // Otimização de polling
    let highestKnownMsgId = 0;
    let highestActiveMsgId = 0;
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
      onboarding: { title:'Início', view:'viewOnboarding' },
      chat: { title:'Conversas', view:'viewChat' },
      agenda: { title:'Agenda', view:'viewAgenda' },
      config: { title:'Parâmetros de atendimento', view:'viewConfig' },
      settings: { title:'Seu número', view:'viewSettings' },
      support: { title:'Suporte', view:'viewSupport' },
      account: { title:'Conta', view:'viewAccount' },
      'workspace-settings': { title:'Configurações do Workspace', view:'viewWorkspaceSettings' }
    };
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
        closeSelectWorkspaceModal();
      }
    });
    function selectNavigationTab(tabId) {
      const simulate = (tabId === 'simulator' || tabId === 'support-simular') && currentUser?.canManageClinic !== false;
      if (tabId === 'simulator' || tabId === 'support-simular') tabId = 'support';
      if (!Object.hasOwn(pazoPages, tabId)) return;
      if (currentUser?.canManageClinic === false && !['chat','agenda','support'].includes(tabId)) tabId = 'chat';
      const isHomeTab = tabId === 'home' || tabId === 'onboarding';
      const page = pazoPages[tabId];
      closeAccountMenu();closeVerticalMenu();closeWorkspaceDropdown(); window.pazoUI?.close();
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
      let hash = simulate ? '#support-simular' : (isHomeTab ? '' : '#' + tabId);
      if (location.hash !== hash) {
        history.replaceState(null, '', hash || location.pathname);
      }
      if (tabId==='plan') { if (isWorkspaceSelected()) loadBilling(); }
      else if (isHomeTab) { if (isWorkspaceSelected()) loadOnboarding(); }
      else if (tabId==='account') loadClinicSettingsView();
      else if (tabId==='agenda') { if (isWorkspaceSelected()) { loadProfessionals(); loadAppointments(); } }
      else if (tabId==='config') { if (isWorkspaceSelected()) { loadClinicConfig().then(updateTrainingValidationHighlights); loadClinicProfileAndWhatsapp(); } }
      else if (tabId==='settings') { if (isWorkspaceSelected()) loadClinicSettingsView(); }
      else if (tabId==='workspace-settings') { if (isWorkspaceSelected()) loadWorkspaceSettingsView(); }
      else if (tabId==='support') { if (isWorkspaceSelected()) initSupportView(simulate ? 'simulation' : 'support'); }
      else if (tabId==='chat') {
        if (!isWorkspaceSelected()) {
          // Gated: nenhum workspace ativo
        } else if (currentAccess?.can_read_history) {
          loadConversations(false);
        } else {
          const container=document.getElementById('conversationList');container.replaceChildren();
          const message=document.createElement('p');message.className='pazo-description p-5';message.textContent='As conversas aparecem aqui depois que você ativa o atendimento no WhatsApp.';container.append(message);
        }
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
        const data = await res.json();
        if (data && data.user) {
          currentUser = data.user;
          const staff = data.user.canManageClinic === false;
          document.body.classList.toggle('pazo-staff', staff);
          const profile = document.getElementById('accountMenuTrigger');
          if (profile) { profile.disabled = staff; profile.setAttribute('aria-label', staff ? (data.user.name || 'Perfil') : 'Conta e opções'); }
          const logout = document.getElementById('staffLogout'); if (logout) logout.hidden = !staff;
          const nameEl = document.getElementById('topUserName');
          const emailEl = document.getElementById('topUserEmail');

          if (nameEl) nameEl.innerText = data.user.name || 'Recepção';
          const accountName = document.getElementById('headerAccountName');
          if (accountName) accountName.textContent = (data.user.name || 'Recepção').trim().split(/\s+/).slice(0, 2).join(' ').toLocaleUpperCase('pt-BR');
          if (emailEl) emailEl.innerText = data.user.email || '';
          const accountEmail = document.getElementById('accountEmail');
          if (accountEmail) accountEmail.value = data.user.email || '';

        }
        return true;
      } catch (err) {
        console.error("Erro ao carregar usuário logado:", err);
        return true;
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
      selectNavigationTab(activeTab);

      const ok = await loadCurrentUser();
      if (!ok) return;
      startLiveBrasiliaSync();
      await loadSidebarWorkspaces();
      if (isWorkspaceSelected()) {
        await loadOnboarding();
        await loadProfessionals();
        await loadAppointments();
        if (currentUser?.canManageClinic !== false) await loadClinicConfig();
        if (currentUser?.canManageClinic !== false && typeof refreshWhatsappStatusIndicator === 'function') {
          refreshWhatsappStatusIndicator();
        }
        updateCrucialTrainingLockUI();
        if (currentAccess && currentAccess.can_read_history) startPolling();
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
      if (!currentAccess || !currentAccess.can_read_history) return;
      isPollingBusy = true;
      try {
        const p = activePhone || '';
        const url = `/api/sync-check?last_id=${highestKnownMsgId}&active_phone=${encodeURIComponent(p)}&active_msg_id=${highestActiveMsgId}`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.server_time) syncServerTime(data.server_time);

        if (activePhone && typeof data.active_ai_paused === 'boolean') {
          if (activeAiPaused !== data.active_ai_paused) {
            activeAiPaused = data.active_ai_paused;
            const target = conversations.find(c => c.contact_wa_id === activePhone);
            if (target) target.ai_paused = data.active_ai_paused ? 1 : 0;
            updateAiStatusUI();
            renderConversationList();
          }
        }

        if (data.has_new_global) {
          highestKnownMsgId = data.latest_id;
          await loadConversations(true);
        }

        if (data.has_new_active && activePhone) {
          highestActiveMsgId = data.active_latest_id;
          await loadActiveMessages();
        }
      } catch (err) {
        // Silêncio em polling
      } finally {
        isPollingBusy = false;
      }
    }

    // 10. UTILITÁRIOS
    function showToast(msg, color = "emerald") {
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
document.addEventListener('keydown',event=>{const menu=document.getElementById('accountQuickMenu');if(!menu||menu.classList.contains('hidden'))return;if(event.key==='Escape'){closeAccountMenu();document.getElementById('accountMenuTrigger').focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const items=[...menu.querySelectorAll('button')];let i=items.indexOf(document.activeElement);i=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[i].focus();}});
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
    renderHomeWorkspacesGrid();
    renderSelectWorkspaceModalList('');
    syncWorkspaceGatingUI();
  } catch (err) {
    console.debug('Falha ao carregar workspaces:', err);
  }
}

function renderSidebarWorkspaces() {
  const countEl = document.getElementById('sidebarWsCount');
  if (countEl) countEl.textContent = String(availableWorkspaces.length);

  const currentSlug = window.__PAZO_CONTEXT__?.workspaceSlug || '';
  if (isWorkspaceSelected()) {
    currentActiveWorkspace = availableWorkspaces.find(w => w.slug === currentSlug || w.id === currentSlug) || null;
  } else {
    currentActiveWorkspace = null;
  }

  const labelEl = document.getElementById('sidebarWsLabel');
  const roleEl = document.getElementById('sidebarWsRole');
  const iconEl = document.getElementById('sidebarWsIcon');

  if (labelEl) {
    if (currentActiveWorkspace) {
      labelEl.textContent = currentActiveWorkspace.name || 'Meu Workspace';
      if (roleEl) roleEl.textContent = currentActiveWorkspace.is_owner ? 'Criador' : 'Compartilhado';
      if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-cube text-[var(--pazo-accent)]"></i>';
    } else {
      labelEl.textContent = 'Selecione um workspace';
      if (roleEl) roleEl.textContent = 'Clique para escolher';
      if (iconEl) iconEl.innerHTML = '<i class="fa-solid fa-layer-group"></i>';
    }
  }

  const homeWsTitle = document.getElementById('homeWorkspaceTitle');
  if (homeWsTitle) {
    homeWsTitle.textContent = currentActiveWorkspace?.name ? currentActiveWorkspace.name : 'Painel do Workspace';
  }

  const listEl = document.getElementById('sidebarWorkspacesList');
  if (listEl) {
    if (!availableWorkspaces || availableWorkspaces.length === 0) {
      listEl.innerHTML = '<p class="p-2.5 text-center text-[11px] text-neutral-400">Nenhum workspace encontrado.</p>';
    } else {
      listEl.innerHTML = availableWorkspaces.map(ws => {
        const isCurrent = currentActiveWorkspace && (currentActiveWorkspace.id === ws.id || currentActiveWorkspace.slug === ws.slug);
        const roleBadge = ws.is_owner
          ? '<span class="text-amber-600 dark:text-amber-400 font-bold">Criador</span>'
          : '<span class="text-neutral-400 font-normal">Compartilhado</span>';
        const waBadge = ws.wa_configured ? '<span class="text-emerald-500 font-medium">· WhatsApp Conectado</span>' : '';
        return `
          <button type="button" class="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 transition ${isCurrent ? 'bg-neutral-100/90 dark:bg-neutral-800/90 font-bold border-l-2 border-[var(--pazo-accent)]' : 'text-neutral-700 dark:text-neutral-200'}" onclick="selectWorkspaceFromSidebar('${escapeHtml(ws.slug || ws.id)}')">
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs ${isCurrent ? 'text-neutral-900 dark:text-white font-bold' : 'text-neutral-800 dark:text-neutral-200'}">${escapeHtml(ws.name)}</div>
              <div class="text-[10px] text-neutral-400 flex items-center gap-1.5 mt-0.5">
                ${roleBadge}
                ${waBadge}
              </div>
            </div>
            ${isCurrent ? '<i class="fa-solid fa-check text-[var(--pazo-accent)] text-xs shrink-0"></i>' : ''}
          </button>
        `;
      }).join('');
    }
  }

  const gearBtn = document.getElementById('workspaceSettingsIconBtn');
  if (gearBtn) {
    gearBtn.classList.toggle('hidden', !currentActiveWorkspace || !currentActiveWorkspace.is_owner);
  }
}

function renderHomeWorkspacesGrid() {
  const section = document.getElementById('homeWorkspacesCardsSection');
  const grid = document.getElementById('homeWorkspacesCardsGrid');
  const badge = document.getElementById('homeWorkspacesBadgeCount');
  if (!section || !grid) return;

  if (!availableWorkspaces || availableWorkspaces.length === 0) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');
  if (badge) badge.textContent = `${availableWorkspaces.length} ${availableWorkspaces.length === 1 ? 'disponível' : 'disponíveis'}`;

  grid.innerHTML = availableWorkspaces.map(ws => {
    const roleBadge = ws.is_owner
      ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400"><i class="fa-solid fa-crown text-[9px]"></i> Criador</span>'
      : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400"><i class="fa-solid fa-user-group text-[9px]"></i> Compartilhado</span>';

    const waBadge = ws.wa_configured
      ? '<span class="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium"><i class="fa-brands fa-whatsapp"></i> WhatsApp ativo</span>'
      : '<span class="text-[11px] text-neutral-400">WhatsApp pendente</span>';

    return `
      <div class="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] hover:border-neutral-400 dark:hover:border-neutral-600 transition shadow-xs flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <h4 class="font-bold text-sm text-neutral-900 dark:text-white truncate">${escapeHtml(ws.name)}</h4>
            ${roleBadge}
          </div>
          <div class="mb-4">
            ${waBadge}
          </div>
        </div>
        <button type="button" onclick="selectWorkspaceFromSidebar('${escapeHtml(ws.slug || ws.id)}')" class="pazo-primary w-full inline-flex items-center justify-center gap-2 py-2 px-3 text-xs font-bold shadow-xs transition">
          <span>Acessar workspace</span>
          <i class="fa-solid fa-arrow-right text-[10px]"></i>
        </button>
      </div>
    `;
  }).join('');
}

function openSelectWorkspaceModal() {
  closeWorkspaceDropdown();
  closeCreateWorkspaceModal();
  const modal = document.getElementById('modalSelectWorkspace');
  if (modal) {
    modal.classList.remove('hidden');
    renderSelectWorkspaceModalList('');
    const input = document.getElementById('selectWsSearchInput');
    if (input) {
      input.value = '';
      setTimeout(() => input.focus(), 50);
    }
  }
}

function closeSelectWorkspaceModal() {
  const modal = document.getElementById('modalSelectWorkspace');
  if (modal) modal.classList.add('hidden');
}

function filterSelectWorkspaceModalList(query) {
  renderSelectWorkspaceModalList(query);
}

function renderSelectWorkspaceModalList(filterQuery = '') {
  const listEl = document.getElementById('selectWorkspaceModalList');
  if (!listEl) return;
  const q = (filterQuery || '').toLowerCase().trim();
  const filtered = availableWorkspaces.filter(ws => !q || (ws.name || '').toLowerCase().includes(q));

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="py-8 text-center text-neutral-400">
        <i class="fa-solid fa-layer-group text-2xl mb-2 block opacity-40"></i>
        <p class="text-xs">${q ? 'Nenhum workspace encontrado para a busca.' : 'Nenhum workspace disponível.'}</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered.map(ws => {
    const isCurrent = currentActiveWorkspace && (currentActiveWorkspace.id === ws.id || currentActiveWorkspace.slug === ws.slug);
    const roleBadge = ws.is_owner
      ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400"><i class="fa-solid fa-crown text-[9px]"></i> Criador</span>'
      : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400"><i class="fa-solid fa-user-group text-[9px]"></i> Compartilhado</span>';
    const waBadge = ws.wa_configured
      ? '<span class="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium inline-flex items-center gap-1"><i class="fa-brands fa-whatsapp"></i> WhatsApp ativo</span>'
      : '<span class="text-[10px] text-neutral-400 inline-flex items-center gap-1">WhatsApp pendente</span>';

    return `
      <button type="button" onclick="selectWorkspaceFromSidebar('${escapeHtml(ws.slug || ws.id)}')"
        class="w-full flex items-center justify-between p-3 rounded-xl border ${isCurrent ? 'border-[var(--pazo-accent)] bg-neutral-100/80 dark:bg-neutral-800/80 font-bold' : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 bg-white dark:bg-[#171717]'} text-left transition group">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-xs font-bold text-neutral-900 dark:text-white truncate">${escapeHtml(ws.name)}</span>
            ${roleBadge}
          </div>
          <div class="mt-1">${waBadge}</div>
        </div>
        <div class="shrink-0 ml-3 text-neutral-400 group-hover:text-[var(--pazo-accent)] group-hover:translate-x-0.5 transition">
          ${isCurrent ? '<i class="fa-solid fa-check text-[var(--pazo-accent)] text-xs"></i>' : '<i class="fa-solid fa-arrow-right text-xs"></i>'}
        </div>
      </button>
    `;
  }).join('');
}

function syncWorkspaceGatingUI() {
  const hasWs = isWorkspaceSelected();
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
    gearBtn.classList.toggle('hidden', !hasWs || !currentActiveWorkspace?.is_owner);
  }
}

function toggleWorkspaceDropdown(event) {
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

function switchWorkspace(targetSlug) {
  if (!targetSlug) return;
  if (!window.__PAZO_CONTEXT__) window.__PAZO_CONTEXT__ = {};
  window.__PAZO_CONTEXT__.workspaceSlug = targetSlug;

  const userSlug = window.__PAZO_CONTEXT__.userSlug || currentUser?.slug || '';
  const currentHash = (location.hash === '#home' || location.hash === '#onboarding') ? '' : (location.hash || '');
  const targetPath = userSlug ? `/${userSlug}/${targetSlug}${currentHash}` : `/${targetSlug}${currentHash}`;
  if (window.history && window.history.pushState) {
    window.history.pushState(null, '', targetPath);
  }

  currentActiveWorkspace = availableWorkspaces.find(w => w.slug === targetSlug || w.id === targetSlug) || null;
  renderSidebarWorkspaces();
  syncWorkspaceGatingUI();

  // Recarregar dados do novo workspace
  loadOnboarding();
  if (currentUser?.canManageClinic !== false) {
    loadClinicConfig();
    loadClinicProfileAndWhatsapp();
  }
  loadProfessionals();
  loadAppointments();

  const currentView = document.body.dataset.view;
  if (currentView === 'chat' && currentAccess?.can_read_history) {
    loadConversations(false);
  } else if (currentView === 'workspace-settings') {
    loadWorkspaceSettingsView();
  } else if (currentView === 'account' && typeof loadAccountWorkspaces === 'function') {
    loadAccountWorkspaces();
  }
  showToast('Workspace alterado com sucesso!', 'emerald');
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
  const sectorInput = document.getElementById('newWorkspaceSector');
  const kindInput = document.getElementById('newWorkspaceKind');
  const errorBox = document.getElementById('createWsErrorMessage');
  const errorText = document.getElementById('createWsErrorText');

  const name = (nameInput?.value || '').trim();
  const businessSector = sectorInput?.value || 'dentistry';
  const businessKind = kindInput?.value || 'solo';

  if (!name) {
    if (errorBox && errorText) {
      errorText.textContent = 'Por favor, informe o nome do workspace.';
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
      body: JSON.stringify({ name, businessSector, businessKind })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Não foi possível criar o workspace.');
    }
    closeCreateWorkspaceModal();
    showToast('Workspace criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace && data.workspace.slug) {
      switchWorkspace(data.workspace.slug);
    }
  } catch (err) {
    if (errorBox && errorText) {
      errorText.textContent = err.message || 'Erro ao criar workspace.';
      errorBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>Criar workspace</span><i class="fa-solid fa-arrow-right text-[10px]"></i>';
    }
  }
}

document.addEventListener('click', event => {
  if (!event.target.closest('#sidebarWorkspaceWrapper')) {
    closeWorkspaceDropdown();
  }
});

