import { planCards } from '../plan-cards';
import type { PlanOffer } from '../../plans';
export function inboxPlanView(offers?:Record<string,PlanOffer>) { return `
<main id="viewPlan" class="hidden flex-1 overflow-y-auto relative">
  <!-- GATE QUANDO NENHUM WORKSPACE ESTÁ SELECIONADO -->
  <div id="viewPlanNoWsGate" class="hidden absolute inset-0 z-30 bg-white/95 dark:bg-[#171717]/95 backdrop-blur-xs flex items-center justify-center p-8 text-center min-h-[400px]">
    <div class="max-w-md space-y-3">
      <div class="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-xl text-neutral-400 mx-auto mb-2"><i class="fa-solid fa-cubes-stacked"></i></div>
      <h2 class="text-xl font-bold text-neutral-900 dark:text-white">Selecione ou crie um workspace para começar</h2>
      <p class="text-xs text-neutral-500 dark:text-neutral-400">As cotas de atendimento e cobrança estão vinculadas à sua conta e workspaces.</p>
      <div class="pt-2 flex items-center justify-center gap-2">
        <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-plus mr-1"></i> Criar novo workspace</button>
        <button type="button" onclick="toggleWorkspaceDropdown(event)" class="pazo-secondary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-layer-group mr-1"></i> Escolher workspace</button>
      </div>
    </div>
  </div>
  <div class="max-w-6xl mx-auto space-y-6">
  <div class="pazo-page-heading"><h2>Seu plano</h2></div>
  <section class="pazo-card pazo-plan-status" aria-label="Plano atual">
    <div><p class="pazo-field-label" id="billingCurrentPlan">Plano atual</p><p id="billingValidity" class="pazo-description">Consultando...</p></div>
    <div id="billingNext" class="hidden"><p class="pazo-field-label" id="billingNextLabel"></p><p id="billingNextDetails" class="pazo-description" role="status"></p></div>
    <div id="billingPortalActions" class="hidden"><button id="billingPortal" type="button" class="pazo-text-button" disabled onclick="openBillingPortal()">Gerenciar cobrança na Paddle</button></div>
  </section>
  <section id="billingChangeActions" class="hidden"><button type="button" class="pazo-text-button" onclick="undoPlanChange(this)">Desfazer troca agendada</button></section>
  <section id="billingReview" class="pazo-note hidden" role="status">Há uma alteração de cobrança em análise. Confira os detalhes na Paddle ou fale com o suporte.</section>
  <section id="billingMigration" class="pazo-card hidden" aria-labelledby="billingMigrationTitle">
    <h3 id="billingMigrationTitle">Nova oferta na próxima renovação</h3><p id="billingMigrationDates" class="pazo-description"></p>
    <p id="billingMigrationOld" class="pazo-description"></p><p id="billingMigrationNew" class="pazo-description"></p>
    <button id="billingMigrationAccept" class="pazo-primary hidden" type="button" onclick="acceptPlanOffer(this)">Aceitar nova oferta</button>
    <a id="billingMigrationPayment" class="pazo-text-button hidden" target="_blank" rel="noopener noreferrer">Atualizar meio de pagamento na Paddle</a>
  </section>
  <section id="billingQuota" class="pazo-card hidden" aria-labelledby="billingQuotaTitle">
    <h3 id="billingQuotaTitle">Cotas de uso</h3><p id="billingQuotaReset" class="pazo-description"></p>
    <dl id="billingQuotaList" class="pazo-plan-quota-list"></dl>
    <div id="billingAgendaPriority" class="hidden">
      <p class="pazo-field-label">Prioridade das agendas</p>
      <p class="pazo-description">Ordene as agendas que devem ficar disponíveis se seu plano tiver menos vagas.</p>
      <ol id="billingAgendaList"></ol>
      <button id="billingAgendaSave" class="pazo-secondary hidden" type="button" onclick="savePlanAgendas(this)">Salvar prioridade</button>
    </div>
  </section>
  <section id="plano" aria-label="Planos disponíveis">
    <fieldset class="pazo-plan-cycle" aria-label="Frequência de cobrança">
      <label><input type="radio" name="planCycle" value="yearly" checked onchange="setPlanCycle(this.value)"><span>Anual</span></label>
      <label><input type="radio" name="planCycle" value="monthly" onchange="setPlanCycle(this.value)"><span>Mensal</span></label>
    </fieldset>
    ${planCards(true,offers)}
    <p id="billingAvailability" class="pazo-field-hint mt-3" role="status"></p>
    <p class="pazo-field-hint mt-3">O saldo expira na reposição. Ao trocar de plano, o uso já registrado no ciclo conta no novo limite.</p>
  </section>
</div></main>`; }
