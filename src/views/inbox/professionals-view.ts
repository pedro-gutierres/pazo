export const INBOX_PROFESSIONALS_VIEW_HTML = `
<main id="viewProfessionals" class="hidden flex-1 overflow-y-auto" aria-labelledby="dashboardPageHeader">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <a href="#agenda" class="pazo-text-button"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Voltar à Agenda</a>
    <div class="pazo-page-heading flex-wrap">
      <h2 id="professionalsListHeading">Profissionais cadastrados</h2>
      <button id="createProfessional" type="button" onclick="openProfessionalsModal({ opener: this })" class="pazo-primary" disabled>
        <i class="fa-solid fa-plus" aria-hidden="true"></i> Cadastrar profissional
      </button>
    </div>
    <p id="professionalsStatus" class="pazo-description" role="status"></p>
    <div id="retryProfessionals" hidden><button type="button" onclick="loadProfessionals()" class="pazo-text-button">Tentar novamente</button></div>
    <section id="professionalsList" class="grid grid-cols-1 sm:grid-cols-2 gap-4" aria-labelledby="professionalsListHeading"></section>
  </div>
</main>
`;
