export const INBOX_OFFERS_VIEW_HTML = `
<main id="viewOffers" class="hidden flex-1 overflow-y-auto">
  <div class="max-w-4xl mx-auto space-y-6">
    <div class="pazo-page-heading">
      <div>
        <h2>Ofertas / Produtos</h2>
        <p class="pazo-description">Cadastre e gerencie os serviços, produtos físicos e produtos digitais oferecidos pelo negócio.</p>
      </div>
    </div>

    <form id="offersConfigForm" onsubmit="event.preventDefault(); saveOffersConfig();" oninput="updateTrainingValidationHighlights()" onchange="updateTrainingValidationHighlights()" class="space-y-6">
      <section class="pazo-card space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-sm font-bold text-neutral-900 dark:text-white">Catálogo de Serviços e Produtos</h3>
            <p class="pazo-field-hint">Defina nomes, valores, duração e descrição para que a IA apresente e conduza o atendimento.</p>
          </div>
          <button type="button" id="addBusinessOffer" class="pazo-secondary">
            <i class="fa-solid fa-plus text-xs" aria-hidden="true"></i>
            <span>Adicionar oferta</span>
          </button>
        </div>

        <div id="generalServicesList" class="space-y-2"></div>
      </section>

      <div class="pazo-save-bar">
        <button type="submit" id="btnSaveOffersConfig" class="pazo-primary">
          <span id="btnSaveOffersConfigText">Salvar ofertas e produtos</span>
        </button>
      </div>
    </form>
  </div>
</main>`;
