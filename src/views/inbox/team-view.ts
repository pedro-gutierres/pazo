import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

// As linhas das tabelas e as caixas de workspaces são desenhadas pelo Preact (src/client/team/).
const heading = (title: string, extra = '') =>
  `<h3 class="m-0 flex items-center gap-2 text-base font-semibold text-pz-ink"><span>${title}</span>${extra}</h3>`;
const count = (id: string) =>
  `<span id="${id}" class="inline-flex h-[22px] items-center rounded bg-pz-soft px-2 text-xs font-medium tabular-nums text-pz-muted">0</span>`;

/** Papel na equipe em forma de opção grande, com título e descrição. */
export const roleOption = (
  name: string,
  value: string,
  title: string,
  description: string,
  checked = false,
) =>
  `<label class="flex cursor-pointer items-start gap-3 rounded-lg border border-pz-control bg-pz-panel p-3.5 hover:bg-pz-soft has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent">
              <input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''} class="${pz.checkbox} mt-0.5">
              <div>
                <span class="block text-sm font-semibold text-pz-ink">${title}</span>
                <span class="mt-0.5 block text-[13px] text-pz-muted">${description}</span>
              </div>
            </label>`;

const table = (bodyId: string, first: string, loading = '') => `
        <div class="custom-scroll overflow-x-auto rounded-lg border border-pz-line">
          <table class="w-full border-collapse text-left text-[13px]">
            <thead class="border-b border-pz-line bg-pz-soft text-[12px] text-pz-muted">
              <tr>
                <th class="px-4 py-2.5 font-medium">${first}</th>
                <th class="px-4 py-2.5 font-medium">Papel</th>
                <th class="px-4 py-2.5 font-medium">Workspaces liberados</th>
                <th class="px-4 py-2.5 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody id="${bodyId}" class="divide-y divide-pz-line text-pz-ink">${loading}</tbody>
          </table>
        </div>`;

export const INBOX_TEAM_VIEW_HTML = `
<main id="viewTeam" class="hidden flex-1 overflow-y-auto" aria-labelledby="dashboardPageHeader">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <section id="teamPortalCard" class="${pz.panel} flex flex-col gap-5 p-5">
      <div class="flex flex-col gap-1 border-b border-pz-line pb-3">
        ${heading('Portal da equipe')}
        <p class="${pz.hint}">Defina o nome da equipe e o endereço exclusivo onde seus atendentes e gestores farão login.</p>
      </div>

      <form id="teamPortalForm" class="flex flex-col gap-4">
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label class="${pz.field}" for="teamNameInput">
            <span>Nome da equipe *</span>
            <input id="teamNameInput" type="text" required minlength="2" maxlength="80" placeholder="Ex: Equipe Viva" class="${pz.control}">
          </label>

          <div class="${pz.field}">
            <label for="teamSlugInput">Endereço do portal *</label>
            <div class="flex h-11 items-stretch overflow-hidden rounded-lg border border-pz-control bg-pz-panel focus-within:border-pz-accent focus-within:ring-[3px] focus-within:ring-pz-accent-soft">
              <input id="teamSlugInput" type="text" required minlength="3" maxlength="40" pattern="[a-z0-9-]+" placeholder="equipe-viva" autocomplete="off" spellcheck="false" class="min-w-0 flex-1 border-0 bg-transparent px-3 text-[15px] font-normal text-pz-ink placeholder:text-pz-muted focus:outline-none">
              <span id="teamDomainSuffix" class="inline-flex items-center border-l border-pz-line bg-pz-soft px-3 text-[13px] font-normal text-pz-muted">.pazo.dev</span>
            </div>
            <p id="teamSlugStatus" class="m-0 text-[13px] font-normal text-pz-muted empty:hidden" role="status" aria-live="polite"></p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button type="submit" id="btnSaveTeamPortal" class="${pz.primary}">
            <span id="btnSaveTeamPortalText">Salvar portal da equipe</span>
          </button>
        </div>
      </form>

      <div id="teamPortalLinkBar" class="hidden flex flex-col justify-between gap-3 rounded-lg border border-pz-line bg-pz-soft p-3.5 sm:flex-row sm:items-center">
        <div class="min-w-0">
          <p class="m-0 text-[12px] font-medium text-pz-muted">Endereço de acesso da equipe</p>
          <p id="teamPortalUrlText" class="m-0 mt-0.5 truncate text-sm font-semibold text-pz-ink"></p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button type="button" id="btnCopyTeamPortalUrl" class="${pz.secondary}">${icon('link', 'h-4 w-4')}<span>Copiar link</span></button>
          <a id="teamPortalOpenLink" href="#" target="_blank" rel="noopener noreferrer" class="${pz.secondary} no-underline"><span>Abrir</span></a>
        </div>
      </div>
    </section>

    <section id="teamInviteCard" class="${pz.panel} flex flex-col gap-5 p-5">
      <div class="flex flex-col gap-1 border-b border-pz-line pb-3">
        ${heading('Convidar membro')}
        <p class="${pz.hint}">Enviaremos um link de convite por e-mail para o convidado criar sua senha e acessar apenas o que você liberar.</p>
      </div>

      <div id="teamInviteLockNotice" class="rounded-lg border border-pz-line bg-pz-soft p-3.5 text-[13px] text-pz-muted">
        Configure e salve o <strong class="font-semibold text-pz-ink">Portal da equipe</strong> acima para começar a enviar convites.
      </div>

      <form id="teamInviteForm" class="hidden flex flex-col gap-5">
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label class="${pz.field}" for="teamInviteName">
            <span>Nome *</span>
            <input id="teamInviteName" type="text" required minlength="2" maxlength="80" placeholder="Ex: Marina Costa" class="${pz.control}">
          </label>
          <label class="${pz.field}" for="teamInviteEmail">
            <span>E-mail *</span>
            <input id="teamInviteEmail" type="email" required placeholder="marina@empresa.com" class="${pz.control}">
          </label>
        </div>

        <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
          <legend class="float-left mb-3 w-full p-0 text-sm font-semibold text-pz-ink">Papel na equipe *</legend>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            ${roleOption('teamInviteRole', 'member', 'Atendente', 'Acessa apenas Conversas, Funil e Agenda dos workspaces liberados.', true)}
            ${roleOption('teamInviteRole', 'admin', 'Gestor', 'Configura e opera os workspaces liberados + Visão geral filtrada. Sem Equipe ou Plano.')}
          </div>
        </fieldset>

        <fieldset class="m-0 flex flex-col gap-3 border-0 border-t border-pz-line p-0 pt-4">
          <legend class="float-left mb-3 w-full p-0 text-sm font-semibold text-pz-ink">Workspaces liberados *</legend>
          <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input type="checkbox" id="teamInviteAllWorkspaces" checked class="${pz.checkbox}">
            <span>Todos os workspaces (inclui novos workspaces criados no futuro)</span>
          </label>
          <div id="teamInviteWorkspacesList" class="hidden grid grid-cols-1 gap-2 sm:grid-cols-2"></div>
        </fieldset>

        <div class="flex flex-wrap items-center gap-3">
          <button type="submit" id="btnSendTeamInvite" class="${pz.primary}">${icon('send', 'h-4 w-4')}<span>Enviar convite</span></button>
        </div>
      </form>

      <div id="teamInviteLinkBanner" class="hidden flex flex-col gap-2 rounded-lg border border-pz-line bg-pz-soft p-3.5" role="status" aria-live="polite">
        <div class="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <p id="teamInviteLinkMessage" class="m-0 text-sm font-semibold text-pz-ink"></p>
          <button type="button" id="btnCopyLastInviteLink" class="${pz.secondary} shrink-0">${icon('link', 'h-4 w-4')}<span>Copiar link do convite</span></button>
        </div>
        <p id="teamInviteLinkValue" class="m-0 break-all text-[12px] text-pz-muted"></p>
      </div>
    </section>

    <section id="teamDirectoryCard" class="${pz.panel} flex flex-col gap-6 p-5">
      <div class="flex flex-col gap-3">
        <div class="border-b border-pz-line pb-3">${heading('Membros da equipe', count('teamMembersCount'))}</div>
${table('teamMembersTableBody', 'Membro', '<tr><td colspan="4" class="p-6 text-center text-pz-muted">Carregando equipe…</td></tr>')}
      </div>

      <div id="teamInvitesSection" class="hidden flex flex-col gap-3">
        <div class="border-b border-pz-line pb-3">${heading('Convites pendentes', count('teamInvitesCount'))}</div>
${table('teamInvitesTableBody', 'Convidado')}
      </div>
    </section>
  </div>
</main>
`;
