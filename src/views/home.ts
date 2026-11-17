// Visual da Página Home Informacional (Multi-Workspace)
import { PAZO_STYLE_LINKS } from "./brand";
import type { WorkspaceSummary } from "../types";

interface HomeOptions {
  user: { name: string; email: string; slug: string; plan_tier?: string | null };
  workspaces: WorkspaceSummary[];
}

export function homeHtml({ user, workspaces }: HomeOptions): string {
  const planName = (user.plan_tier || "free").toUpperCase();

  const workspaceCards = workspaces.map((ws) => `
    <article class="pazo-card pazo-workspace-card flex flex-col justify-between p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] shadow-sm hover:shadow-md transition">
      <div>
        <div class="flex items-center justify-between gap-3 mb-3">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
            ws.is_owner
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
              : "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400"
          }">
            <i class="fa-solid ${ws.is_owner ? "fa-crown text-[10px]" : "fa-user-group text-[10px]"}"></i>
            <span>${ws.is_owner ? "Proprietário" : "Compartilhado"}</span>
          </span>
          <span class="text-[11px] text-neutral-400 font-mono" title="Slug do workspace">${ws.slug}</span>
        </div>
        <h3 class="text-lg font-bold text-neutral-900 dark:text-white mb-1.5">${ws.name}</h3>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mb-4 flex items-center gap-2">
          <i class="fa-brands fa-whatsapp text-neutral-400"></i>
          <span>${ws.wa_configured ? (ws.display_phone || "WhatsApp conectado") : "WhatsApp não conectado"}</span>
        </p>
      </div>
      <div class="pt-4 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
        <span class="text-[11px] text-neutral-400">Criado em ${ws.created_at ? ws.created_at.slice(0, 10) : "—"}</span>
        <a href="/${user.slug}/${ws.slug}" class="pazo-primary inline-flex items-center gap-2 text-xs py-2 px-3.5">
          <span>Acessar</span>
          <i class="fa-solid fa-arrow-right text-[11px]"></i>
        </a>
      </div>
    </article>
  `).join("");

  const emptyState = `
    <div class="pazo-card text-center py-14 px-6 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700">
      <div class="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto mb-4 text-neutral-400 text-2xl">
        <i class="fa-solid fa-cubes"></i>
      </div>
      <h3 class="text-base font-bold text-neutral-900 dark:text-white mb-1">Você ainda não possui nenhum workspace</h3>
      <p class="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto mb-6">
        Crie seu primeiro workspace para começar a automatizar seu atendimento no WhatsApp, organizar a agenda e treinar sua Inteligência Artificial.
      </p>
      <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary inline-flex items-center gap-2 text-sm py-2.5 px-5">
        <i class="fa-solid fa-plus"></i>
        <span>Criar meu primeiro workspace</span>
      </button>
    </div>
  `;

  return `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Workspaces | Pazo</title>
  <script>try{document.documentElement.classList.toggle('dark',localStorage.getItem('pazo_theme')!=='light');}catch{}</script>
  <script src="https://cdn.tailwindcss.com"></script>
  <script>tailwind.config = { darkMode: 'class' };</script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  ${PAZO_STYLE_LINKS}
  <style>
    .pazo-home-layout { max-width: 1040px; margin: 0 auto; padding: 32px 24px; }
  </style>
</head>
<body class="pazo-dashboard min-h-screen bg-neutral-50 dark:bg-[#0f1117] text-neutral-900 dark:text-white flex flex-col">
  <!-- Topbar informacional do Usuário -->
  <header class="border-b border-neutral-200 dark:border-neutral-800 bg-white/80 dark:bg-[#141721]/80 backdrop-blur sticky top-0 z-30 px-6 py-3.5 flex items-center justify-between">
    <div class="flex items-center gap-4">
      <a href="/${user.slug}/home" class="pazo-brand" aria-label="Pazo Home">
        <span class="pazo-brand-mark" aria-hidden="true"></span>
        <span class="pazo-brand-name">pazo</span>
      </a>
      <span class="hidden sm:inline-block text-xs text-neutral-400 border-l border-neutral-200 dark:border-neutral-800 pl-4">Workspaces</span>
    </div>
    <div class="flex items-center gap-3">
      <span class="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
        <i class="fa-solid fa-crown text-amber-500 text-[10px]"></i>
        <span>Plano ${planName}</span>
      </span>
      <div class="text-right hidden sm:block">
        <p class="text-xs font-bold leading-tight">${user.name}</p>
        <p class="text-[10px] text-neutral-400 font-mono">${user.slug}</p>
      </div>
      <button type="button" onclick="toggleTheme()" class="pazo-icon-button p-2 text-neutral-500 hover:text-neutral-900 dark:hover:text-white" title="Alternar tema" aria-label="Alternar tema">
        <i id="themeIcon" class="fa-solid fa-moon"></i>
      </button>
      <button type="button" onclick="handleLogout()" class="pazo-icon-button p-2 text-rose-500 hover:text-rose-600" title="Sair da conta" aria-label="Sair">
        <i class="fa-solid fa-arrow-right-from-bracket"></i>
      </button>
    </div>
  </header>

  <!-- Conteúdo Central -->
  <main class="pazo-home-layout flex-1 w-full space-y-8">
    <!-- Bloco Informativo de Boas-vindas -->
    <section class="pazo-card p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-white to-neutral-50 dark:from-[#171a26] dark:to-[#12141c] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-3">
      <p class="pazo-eyebrow text-emerald-500 dark:text-emerald-400 font-bold tracking-wider text-xs uppercase">Seus ambientes de automação</p>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-neutral-900 dark:text-white tracking-tight">Gerencie seus workspaces</h1>
      <p class="text-sm text-neutral-600 dark:text-neutral-300 max-w-2xl leading-relaxed">
        Cada workspace é vinculado a um sistema de automação independente. Monte e opere atendimentos separados para negócios, clínicas ou filiais diferentes. As cotas de mensagens e assinaturas são descontadas diretamente da sua conta de criador.
      </p>
    </section>

    <!-- Lista de Workspaces e Ações -->
    <section class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-bold text-neutral-900 dark:text-white">Workspaces disponíveis</h2>
          <p class="text-xs text-neutral-500 dark:text-neutral-400">Escolha o workspace que deseja operar ou inicie um novo ambiente.</p>
        </div>
        <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary inline-flex items-center gap-2 text-xs py-2 px-4 shadow-sm self-start sm:self-auto">
          <i class="fa-solid fa-plus text-[11px]"></i>
          <span>Novo Workspace</span>
        </button>
      </div>

      ${workspaces.length > 0 ? `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">${workspaceCards}</div>` : emptyState}
    </section>
  </main>

  <!-- Modal Criar Novo Workspace -->
  <div id="modalCreateWorkspace" class="hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
    <div class="bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-150">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-cube text-emerald-500"></i>
          <span>Criar novo workspace</span>
        </h3>
        <button type="button" onclick="closeCreateWorkspaceModal()" class="pazo-icon-button p-1.5 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <p class="text-xs text-neutral-500 dark:text-neutral-400">
        Um novo ambiente de automação independente será preparado com parâmetros próprios de IA, agenda e conexão WhatsApp.
      </p>
      <div id="wsCreateErrorAlert" class="hidden p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 text-xs">
        <span id="wsCreateErrorMessage"></span>
      </div>
      <form id="createWorkspaceForm" onsubmit="handleCreateWorkspace(event)" class="space-y-4">
        <div>
          <label class="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1" for="newWsName">Nome do Workspace *</label>
          <input type="text" id="newWsName" required minlength="2" maxlength="120" placeholder="Ex: Clínica Sorriso ou Odonto Jardins"
            class="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:border-emerald-500">
        </div>
        <div>
          <label class="block text-xs font-bold text-neutral-700 dark:text-neutral-300 mb-1" for="newWsSector">Área de Atuação</label>
          <select id="newWsSector" class="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 text-sm focus:outline-none focus:border-emerald-500">
            <option value="dentistry">Odontologia</option>
            <option value="aesthetics">Estética</option>
            <option value="both">Odontologia e Estética</option>
          </select>
        </div>
        <div class="flex items-center justify-end gap-3 pt-3 border-t border-neutral-100 dark:border-neutral-800">
          <button type="button" onclick="closeCreateWorkspaceModal()" class="pazo-secondary py-2 px-4 text-xs font-bold">Cancelar</button>
          <button type="submit" id="btnSubmitNewWs" class="pazo-primary py-2 px-4 text-xs font-bold inline-flex items-center gap-1.5">
            <span>Criar workspace</span>
            <i class="fa-solid fa-arrow-right text-[10px]"></i>
          </button>
        </div>
      </form>
    </div>
  </div>

  <footer class="mt-auto border-t border-neutral-200 dark:border-neutral-800 py-6 text-center text-xs text-neutral-400">
    <p>Pazo &middot; Automação e Inteligência Artificial para Atendimento</p>
  </footer>

  <script>
    function toggleTheme() {
      const isDark = document.documentElement.classList.toggle('dark');
      localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
      const icon = document.getElementById('themeIcon');
      if (icon) icon.className = isDark ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
    }
    async function handleLogout() {
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } finally {
        window.location.href = '/login';
      }
    }
    function openCreateWorkspaceModal() {
      const modal = document.getElementById('modalCreateWorkspace');
      if (modal) {
        modal.classList.remove('hidden');
        document.getElementById('newWsName').focus();
      }
    }
    function closeCreateWorkspaceModal() {
      const modal = document.getElementById('modalCreateWorkspace');
      if (modal) modal.classList.add('hidden');
      const err = document.getElementById('wsCreateErrorAlert');
      if (err) err.classList.add('hidden');
    }
    async function handleCreateWorkspace(event) {
      event.preventDefault();
      const btn = document.getElementById('btnSubmitNewWs');
      const nameInput = document.getElementById('newWsName');
      const sectorInput = document.getElementById('newWsSector');
      const errBox = document.getElementById('wsCreateErrorAlert');
      const errMsg = document.getElementById('wsCreateErrorMessage');
      
      btn.disabled = true;
      btn.textContent = 'Criando...';
      errBox.classList.add('hidden');

      try {
        const response = await fetch('/api/workspaces', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: nameInput.value.trim(),
            businessSector: sectorInput.value,
          })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Não foi possível criar o workspace.');
        // Redireciona para o novo workspace
        window.location.href = '/${user.slug}/' + data.workspace.slug;
      } catch (err) {
        errMsg.textContent = err.message;
        errBox.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Criar workspace';
      }
    }
  </script>
</body>
</html>`;
}
