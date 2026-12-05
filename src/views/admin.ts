import { assetPath } from './assets';
import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead } from './public-page';

const th = 'border-b border-pz-line px-4 py-2.5 text-left text-[12px] font-medium text-pz-muted';

export const ADMIN_HTML = `${publicHead('Monitoramento da Plataforma | Pazo')}<body class="${pub.body}">
<div class="sticky top-0 z-30 border-b border-pz-line bg-pz-bg"><header class="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-8"><a href="/admin" class="flex items-center gap-2.5 text-pz-ink" aria-label="Pazo, início"><span class="pz-logo-mark" aria-hidden="true"></span><span class="pz-logo-name" aria-hidden="true"></span></a><button type="button" id="adminLogoutBtn" class="${pub.secondary}">Sair</button></header></div>
<main class="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-16 pt-8 sm:px-8">
<div class="flex flex-col gap-2"><h1 class="${pub.title}">Monitoramento da Plataforma</h1><p class="${pub.lead}">Monitoramento somente leitura. Titulares e operações, sem acesso a conversas de contatos.</p><p id="adminStatus" role="status" class="${pub.hint}">Carregando indicadores...</p></div>
<div id="stats" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"></div>
<section aria-labelledby="adminDeadLettersHeading" class="${pub.card}"><h2 id="adminDeadLettersHeading" class="m-0 text-base font-semibold">Falhas recentes nas filas</h2><p class="${pub.hint}">Até 10 ocorrências, sem conteúdo das mensagens. Horário de Brasília.</p><ul id="adminDeadLetters" class="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] tabular-nums"></ul></section>
<label class="${pub.field} max-w-md" for="search">Buscar titular, negócio ou etapa<input id="search" type="search" autocomplete="off" class="${pub.control}"></label>
<div class="overflow-auto rounded-xl border border-pz-line bg-pz-panel"><table class="w-full border-collapse text-[13px]"><thead class="bg-pz-soft"><tr><th class="${th}">Titular da conta</th><th class="${th}">Operação</th><th class="${th}">Etapa</th><th class="${th}">Prontidão</th><th class="${th}">Agendamentos</th><th class="${th}">Cadastro</th></tr></thead><tbody id="registrations"></tbody></table></div>
</main>${PAZO_UI_SCRIPT}<script src="${assetPath('js/admin.js')}"></script></body></html>`;
