export const INBOX_MODALS_HTML = `
  <!-- ======================================================================= -->
  <!-- MODAL: LIGHTBOX DE VISUALIZAÇÃO & DOWNLOAD DE FOTO                      -->
  <!-- ======================================================================= -->
  <div id="imageLightboxModal" onclick="if (event.target === this) closeImageLightbox()" class="fixed inset-0 bg-black/85 backdrop-blur-sm z-[60] flex items-center justify-center p-4 hidden">
    <div class="relative max-w-4xl w-full flex flex-col items-center gap-3">
      <div class="w-full flex items-center justify-between text-white text-xs px-1">
        <span class="font-semibold flex items-center gap-2"><i class="fa-regular fa-image text-pazo-accent" aria-hidden="true"></i> Imagem da conversa</span>
        <div class="flex items-center gap-2">
          <a id="lightboxDownloadBtn" href="#" download class="px-3 py-1.5 rounded-lg pazo-filled font-semibold flex items-center gap-1.5 transition">
            <i class="fa-solid fa-download text-[11px]" aria-hidden="true"></i> Baixar foto
          </a>
          <button type="button" onclick="closeImageLightbox()" aria-label="Fechar imagem" class="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <img id="lightboxImg" src="" alt="Foto ampliada" class="max-h-[80vh] max-w-full rounded-xl shadow-2xl object-contain bg-neutral-950">
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL: NOVO AGENDAMENTO DE CONSULTA                                     -->
  <!-- ======================================================================= -->
  <div id="appointmentModal" role="dialog" aria-modal="true" aria-labelledby="appointmentModalTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-50 flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="appointmentModalTitle" class="text-sm font-semibold flex items-center gap-2">
          <i class="fa-solid fa-calendar-plus text-pazo-muted" aria-hidden="true"></i>
          <span>Registrar agendamento</span>
        </h3>
        <button type="button" onclick="closeAppointmentModal()" aria-label="Fechar modal de agendamento" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>

      <form id="appointmentForm" onsubmit="handleSaveAppointment(event)" class="pazo-modal-body overflow-y-auto custom-scroll space-y-3.5 text-xs">
        <div class="pazo-field">
          <label for="appPatientName">Nome do contato</label>
          <input type="text" id="appPatientName" required placeholder="Ex: Mariana Silveira" class="w-full">
        </div>
        <div class="pazo-field">
          <label for="appPatientPhone">WhatsApp</label>
          <input type="text" id="appPatientPhone" required placeholder="Ex: 5511988881234" class="w-full max-w-[16rem]">
        </div>
        <div class="pazo-field">
          <label for="appProcedure">Serviço</label>
          <select id="appProcedure" required onchange="onAppointmentServiceChange()" class="w-full"></select>
          <p id="appointmentServicesEmpty" class="pazo-field-hint mt-1" hidden>
            <span id="appointmentServicesManager">Cadastre um serviço com duração em <a href="#catalogo/servicos" onclick="closeAppointmentModal()" class="underline">Serviços</a>.</span>
            <span id="appointmentServicesMember" hidden>Peça à administração do negócio para cadastrar um serviço com duração.</span>
          </p>
        </div>

        <div id="appProfessionalField" data-team-only class="pazo-field">
          <label for="appProfessional">Profissional</label>
          <select id="appProfessional" required onchange="onAppointmentTimeOrProcChange()" class="w-full">
            <option value="">Selecione o profissional</option>
          </select>
        </div>

        <div>
          <div class="grid grid-cols-2 gap-3">
            <label class="pazo-field col-span-2" for="appDate">Dia da consulta<input type="date" id="appDate" required onchange="onAppointmentTimeOrProcChange()"></label>
            <label class="pazo-field" for="appHourSelect">Hora<select id="appHourSelect" onchange="onAppointmentTimeOrProcChange()"></select></label>
            <label class="pazo-field" for="appMinuteSelect">Minutos<select id="appMinuteSelect" onchange="onAppointmentTimeOrProcChange()"><option value="00">00</option><option value="10">10</option><option value="20">20</option><option value="30">30</option><option value="40">40</option><option value="50">50</option></select></label>
          </div>
          <!-- FEEDBACK DE CONSUMO DE TEMPO & VERIFICAÇÃO DE CONFLITO EM TEMPO REAL -->
          <div id="appTimeSlotFeedback" class="mt-2 p-2.5 rounded-xl border border-pazo-line bg-pazo-soft text-[11px] transition-all">
            <!-- Preenchido dinamicamente por onAppointmentTimeOrProcChange() -->
          </div>
        </div>

        <div class="pazo-field">
          <label for="appStatus">Status</label>
          <select id="appStatus" class="w-full">
            <option value="agendado">Agendado</option>
            <option value="confirmado">Confirmado</option>
            <option value="concluido">Concluído</option>
            <option value="cancelado">Cancelado</option>
          </select>
        </div>
        <div class="pazo-field">
          <label for="appNotes">Observações e preferências</label>
          <textarea id="appNotes" rows="4" placeholder="Ex: preferência por horário matutino, observações ou regras específicas..." class="w-full leading-relaxed resize-none"></textarea>
        </div>

        <div class="pazo-modal-foot">
          <button type="button" onclick="closeAppointmentModal()" class="pazo-secondary">Cancelar</button>
          <button type="submit" id="btnSaveAppointmentModal" class="pazo-primary">Salvar consulta</button>
        </div>
      </form>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 3: DETALHES COMPLETOS & EDIÇÃO DO AGENDAMENTO (VER MAIS / EDITAR) -->
  <!-- ======================================================================= -->
  <div id="appointmentDetailsModal" role="dialog" aria-modal="true" aria-labelledby="appointmentDetailsTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-50 flex items-center justify-center p-4 hidden">
    <div id="appointmentDetailsModalContent" class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="appointmentDetailsTitle" class="text-sm font-semibold flex items-center gap-2">
          <i class="fa-solid fa-notes-medical text-pazo-muted" aria-hidden="true"></i>
          <span>Informações do atendimento</span>
        </h3>
        <button type="button" onclick="closeAppointmentDetailsModal()" aria-label="Fechar detalhes do atendimento" class="pazo-icon-button">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <div class="pazo-modal-body overflow-y-auto custom-scroll space-y-4">
        <input type="hidden" id="detAppId">

        <!-- CARDS DE INFORMAÇÕES RESUMIDAS -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="p-3 rounded-xl bg-pazo-soft border border-pazo-line space-y-1">
            <span class="text-[11px] font-medium text-pazo-muted block">Contato</span>
            <div class="font-semibold text-sm text-pazo-text truncate" id="detPatientName">-</div>
            <div class="flex items-center justify-between pt-1">
              <span class="text-[11px] font-mono text-pazo-muted" id="detPatientPhone">-</span>
              <button id="detBtnOpenChat" type="button" onclick="handleDetailOpenChat()" class="pazo-text-button !min-h-0 !py-0 text-[11px] font-semibold flex items-center gap-1">
                <i class="fa-brands fa-whatsapp" aria-hidden="true"></i> Conversar
              </button>
            </div>
          </div>

          <div class="p-3 rounded-xl bg-pazo-soft border border-pazo-line space-y-1">
            <span class="text-[11px] font-medium text-pazo-muted block">Serviço e duração</span>
            <div class="font-semibold text-sm text-pazo-text truncate" id="detProcedure">-</div>
            <div class="text-[11px] text-pazo-muted flex items-center gap-1.5 pt-1">
              <i class="fa-regular fa-clock text-pazo-muted" aria-hidden="true"></i>
              <span id="detDuration">-</span>
            </div>
          </div>

          <div class="p-3 rounded-xl bg-pazo-soft border border-pazo-line space-y-1 sm:col-span-2">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-medium text-pazo-muted block">Data e horário agendado</span>
              <span id="detConfirmationBadge" class="text-[11px] font-semibold"></span>
            </div>
            <div class="font-semibold text-sm text-pazo-text flex items-center gap-2">
              <i class="fa-regular fa-calendar-check text-pazo-accent" aria-hidden="true"></i>
              <span id="detScheduledAt">-</span>
            </div>
          </div>
        </div>

        <!-- CAMPOS EDITÁVEIS: PROFISSIONAL, STATUS & OBSERVAÇÕES -->
        <div class="space-y-3 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div id="detProfessionalField" data-team-only class="pazo-field">
              <label for="detProfessional">Profissional responsável</label>
              <select id="detProfessional" class="w-full">
                <option value="">Selecione o profissional</option>
              </select>
            </div>
            <div class="pazo-field">
              <label for="detStatus">Status da consulta</label>
              <select id="detStatus" class="w-full">
                <option value="agendado">Agendado</option>
                <option value="confirmado">Confirmado</option>
                <option value="concluido">Concluído</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
          </div>

          <div class="pazo-field">
            <label for="detNotes">Observações, histórico e anotações</label>
            <textarea id="detNotes" rows="5" placeholder="Registre aqui observações do atendimento, preferências de horário ou materiais necessários..." class="w-full leading-relaxed resize-y"></textarea>
          </div>
        </div>

        <!-- RODAPÉ DE AÇÕES -->
        <div class="pazo-modal-foot justify-between">
          <button type="button" onclick="handleDeleteDetailAppointment()" class="px-3 py-2 text-pazo-danger hover:bg-pazo-soft rounded-lg text-xs font-semibold transition flex items-center gap-1.5">
            <i class="fa-regular fa-trash-can" aria-hidden="true"></i>
            <span>Excluir</span>
          </button>
          <div class="flex items-center gap-2">
            <button type="button" onclick="closeAppointmentDetailsModal()" class="pazo-secondary">Fechar</button>
            <button type="button" onclick="handleSaveAppointmentDetails()" id="btnSaveAppointmentDetails" class="pazo-primary">
              <span>Salvar alterações</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 4: CADASTRAR / EDITAR PROFISSIONAL                                -->
  <!-- ======================================================================= -->
  <div id="professionalsModal" role="dialog" aria-modal="true" aria-labelledby="professionalsModalHeading" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-50 flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="professionalsModalHeading" class="text-sm font-semibold">Cadastrar profissional</h3>
        <button type="button" aria-label="Fechar cadastro de profissional" data-dismiss-professional onclick="closeProfessionalsModal()" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>

      <form id="professionalForm" onsubmit="handleSaveProfessional(event)" class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-sm">
        <div class="flex items-center justify-between pb-3 border-b border-pazo-line">
          <span id="profColorLabel" class="text-xs font-semibold text-pazo-text">Cor na agenda</span>
          <div class="flex items-center gap-1.5" id="profColorSwatches" role="group" aria-labelledby="profColorLabel">
            <button type="button" onclick="selectProfColor('#10b981')" data-color="#10b981" aria-label="Tom de cinza 1 de 6" aria-pressed="true" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-900 border border-neutral-500"></button>
            <button type="button" onclick="selectProfColor('#0ea5e9')" data-color="#0ea5e9" aria-label="Tom de cinza 2 de 6" aria-pressed="false" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-700 border border-neutral-500"></button>
            <button type="button" onclick="selectProfColor('#8b5cf6')" data-color="#8b5cf6" aria-label="Tom de cinza 3 de 6" aria-pressed="false" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-600 border border-neutral-500"></button>
            <button type="button" onclick="selectProfColor('#f59e0b')" data-color="#f59e0b" aria-label="Tom de cinza 4 de 6" aria-pressed="false" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-500 border border-neutral-500"></button>
            <button type="button" onclick="selectProfColor('#ec4899')" data-color="#ec4899" aria-label="Tom de cinza 5 de 6" aria-pressed="false" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-400 border border-neutral-500"></button>
            <button type="button" onclick="selectProfColor('#14b8a6')" data-color="#14b8a6" aria-label="Tom de cinza 6 de 6" aria-pressed="false" class="prof-color-btn w-5 h-5 rounded-full bg-neutral-300 border border-neutral-500"></button>
          </div>
          <input type="hidden" id="profColor" value="#10b981">
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="pazo-field sm:col-span-2">
            <label for="profName">Nome *</label>
            <input type="text" id="profName" required data-required-message="Informe o nome do profissional." placeholder="Ex: Dra. Ana" class="w-full max-w-md">
          </div>
          <div data-module="health" class="pazo-field hidden">
            <label for="profCro">CRO / CRM</label>
            <input type="text" id="profCro" placeholder="Ex: CRO-SP 123456" class="w-full">
          </div>
        </div>

        <div>
          <label id="profWorkingDaysLabel" class="block text-xs font-semibold mb-1.5 text-pazo-text">Dias de atendimento *</label>
          <div class="flex flex-wrap gap-1.5 text-xs" role="group" aria-labelledby="profWorkingDaysLabel" data-pazo-field-group>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" id="profFirstWorkDay" name="profWorkDay" value="0"><span>Dom</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="1" checked><span>Seg</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="2" checked><span>Ter</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="3" checked><span>Qua</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="4" checked><span>Qui</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="5" checked><span>Sex</span></label>
            <label class="px-2.5 py-1.5 rounded-lg border border-pazo-control-line bg-pazo-panel cursor-pointer flex items-center gap-1.5"><input type="checkbox" name="profWorkDay" value="6"><span>Sáb</span></label>
          </div>
        </div>

        <fieldset class="space-y-2.5">
          <legend class="text-xs font-semibold text-pazo-text">Horário de atendimento</legend>
          <div class="grid grid-cols-2 gap-2.5 max-w-xs">
            <div class="pazo-field">
              <label for="profStartHour">Início *</label>
              <input type="time" id="profStartHour" value="08:00" required>
            </div>
            <div class="pazo-field">
              <label for="profEndHour">Fim *</label>
              <input type="time" id="profEndHour" value="18:00" required>
            </div>
          </div>
          <label class="pazo-checkbox-line">
            <input type="checkbox" id="profHasBreak" aria-controls="profBreakFields">
            O profissional faz pausa para almoço?
          </label>
          <fieldset id="profBreakFields" hidden disabled>
            <div class="grid grid-cols-2 gap-2.5 max-w-xs">
              <div class="pazo-field">
                <label for="profBreakStart">Início do almoço *</label>
                <input type="time" id="profBreakStart" required data-required-message="Informe o início do almoço.">
              </div>
              <div class="pazo-field">
                <label for="profBreakEnd">Fim do almoço *</label>
                <input type="time" id="profBreakEnd" required data-required-message="Informe o fim do almoço.">
              </div>
            </div>
          </fieldset>
        </fieldset>

        <div>
          <div class="flex items-center mb-1.5">
            <p id="profServicesLabel" class="text-xs font-semibold text-pazo-text">Serviços</p>
            <button type="button" class="pazo-inline-help" aria-label="Ajuda sobre serviços do profissional" data-pazo-help="Marque apenas os serviços que este profissional realiza. Deixe todos marcados se ele atende qualquer serviço do catálogo." data-pazo-help-hover>?</button>
          </div>
          <div id="profProceduresCheckboxes" role="group" aria-labelledby="profServicesLabel" class="max-h-32 overflow-y-auto custom-scroll p-2.5 bg-pazo-soft border border-pazo-line rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs"></div>
        </div>

        <div class="pazo-modal-foot">
          <button type="button" data-dismiss-professional onclick="closeProfessionalsModal()" class="pazo-secondary">Cancelar</button>
          <button type="submit" id="btnSaveProfessional" class="pazo-primary">Salvar profissional</button>
        </div>
      </form>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 5: CRIAR NOVO WORKSPACE                                           -->
  <!-- ======================================================================= -->
  <div id="modalCreateWorkspace" role="dialog" aria-modal="true" aria-labelledby="createWorkspaceTitle" onclick="if (event.target === this) closeCreateWorkspaceModal()" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-md overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="createWorkspaceTitle" class="text-sm font-semibold flex items-center gap-2">
          <i class="fa-solid fa-cube text-pazo-accent" aria-hidden="true"></i>
          <span>Criar novo workspace</span>
        </h3>
        <button type="button" onclick="closeCreateWorkspaceModal()" class="pazo-icon-button" aria-label="Fechar"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>

      <div class="pazo-modal-body space-y-4">
        <p class="text-xs text-pazo-muted leading-relaxed">
          Cada workspace possui sua própria IA, conversas, agenda e conexões independentes de WhatsApp e Instagram.
        </p>

        <div id="createWsErrorMessage" class="hidden pazo-note pazo-error flex items-center gap-2 text-xs">
          <i class="fa-solid fa-circle-exclamation shrink-0" aria-hidden="true"></i>
          <span id="createWsErrorText" role="alert"></span>
          <a id="createWsPlanLink" class="hidden font-semibold underline" href="#plan">Ver meu plano</a>
        </div>

        <form id="formCreateWorkspace" onsubmit="handleCreateWorkspaceSubmit(event)" class="space-y-4 text-xs">
          <div class="pazo-field">
            <label for="newWorkspaceName">Nome do workspace *</label>
            <input type="text" id="newWorkspaceName" required minlength="2" maxlength="120" placeholder="Ex: Atendimento Principal" class="w-full">
            <p class="pazo-field-hint mt-1">Esse nome serve apenas para identificar este espaço de trabalho no menu. Você definirá seu nome ou o nome do negócio em Configurações.</p>
          </div>

          <div class="pazo-modal-foot">
            <button type="button" onclick="closeCreateWorkspaceModal()" class="pazo-secondary">Cancelar</button>
            <button type="submit" id="btnSubmitCreateWorkspace" class="pazo-primary">Criar workspace</button>
          </div>
        </form>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 6: CHECKOUT FLUTUANTE DO PLANO (STRIPE ELEMENTS)                  -->
  <!-- ======================================================================= -->
  <div id="billingCheckoutModal" onclick="if (event.target === this) closeBillingCheckoutModal()" role="dialog" aria-modal="true" aria-labelledby="billingCheckoutTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <div class="flex items-center gap-2.5 min-w-0">
          <h3 id="billingCheckoutTitle" class="text-sm font-semibold truncate">Confirmar plano</h3>
          <span id="billingCheckoutCycleBadge" class="hidden px-2 py-0.5 rounded-full text-[11px] font-semibold bg-pazo-soft text-pazo-muted border border-pazo-line shrink-0"></span>
        </div>
        <button type="button" aria-label="Fechar pagamento" onclick="closeBillingCheckoutModal()" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <div class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-sm">
        <div id="billingCheckoutSummaryBox" class="p-3.5 rounded-xl bg-pazo-soft border border-pazo-line space-y-1 hidden">
          <p id="billingCheckoutSummary" class="font-semibold text-pazo-text"></p>
          <p id="billingCheckoutEffective" class="text-xs text-pazo-muted"></p>
        </div>
        <p id="billingCheckoutStatus" class="text-xs text-pazo-muted" role="status"></p>
        <div id="billingPaymentElementWrap" class="hidden">
          <div id="billingPaymentElement" class="pazo-stripe-element"></div>
        </div>
        <div class="pazo-modal-foot">
          <button type="button" onclick="closeBillingCheckoutModal()" class="pazo-secondary">Cancelar</button>
          <button type="button" id="billingCheckoutSubmit" onclick="submitBillingCheckout()" class="pazo-primary" disabled>Concluir pagamento</button>
        </div>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 7: ATUALIZAR MEIO DE PAGAMENTO (STRIPE SETUP INTENT)              -->
  <!-- ======================================================================= -->
  <div id="billingPaymentMethodModal" onclick="if (event.target === this) closePaymentMethodModal()" role="dialog" aria-modal="true" aria-labelledby="billingPaymentMethodTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="billingPaymentMethodTitle" class="text-sm font-semibold">Atualizar meio de pagamento</h3>
        <button type="button" aria-label="Fechar atualização de cartão" onclick="closePaymentMethodModal()" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <div class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-sm">
        <p id="billingPaymentMethodStatus" class="text-xs text-pazo-muted" role="status">Carregando formulário seguro da Stripe…</p>
        <div id="billingSetupElementWrap" class="hidden">
          <div id="billingSetupElement" class="pazo-stripe-element"></div>
        </div>
        <div class="pazo-modal-foot">
          <button type="button" onclick="closePaymentMethodModal()" class="pazo-secondary">Cancelar</button>
          <button type="button" id="billingPaymentMethodSubmit" onclick="submitPaymentMethodModal()" class="pazo-primary" disabled>Salvar cartão</button>
        </div>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 8: EDITAR ACESSO DO MEMBRO DA EQUIPE                              -->
  <!-- ======================================================================= -->
  <div id="teamEditMemberModal" onclick="if (event.target === this) closeTeamEditMemberModal()" role="dialog" aria-modal="true" aria-labelledby="teamEditMemberTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <div class="min-w-0">
          <h3 id="teamEditMemberTitle" class="text-sm font-semibold text-pazo-text m-0">Editar acesso do membro</h3>
          <p id="teamEditMemberSubtitle" class="text-[11px] text-pazo-muted mt-0.5 mb-0 truncate"></p>
        </div>
        <button type="button" class="pazo-icon-button shrink-0" aria-label="Fechar" onclick="closeTeamEditMemberModal()">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <form id="teamEditMemberForm" onsubmit="handleSaveTeamMemberEdit(event)" class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-xs">
        <input type="hidden" id="teamEditMemberId">

        <fieldset class="space-y-2 border-0 p-0 m-0">
          <legend class="font-semibold text-pazo-text mb-2">Papel</legend>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label class="pazo-team-role-option cursor-pointer">
              <input type="radio" name="teamEditRole" value="member">
              <div>
                <span class="font-semibold text-pazo-text block">Atendente</span>
                <span class="text-[11px] text-pazo-muted block mt-0.5">Conversas, Funil e Agenda</span>
              </div>
            </label>
            <label class="pazo-team-role-option cursor-pointer">
              <input type="radio" name="teamEditRole" value="admin">
              <div>
                <span class="font-semibold text-pazo-text block">Gestor</span>
                <span class="text-[11px] text-pazo-muted block mt-0.5">Gestão + Visão geral filtrada</span>
              </div>
            </label>
          </div>
        </fieldset>

        <div class="pt-3 border-t border-pazo-line/60">
          <fieldset class="space-y-2 border-0 p-0 m-0">
            <legend class="font-semibold text-pazo-text mb-1">Negócios liberados</legend>
            <label class="pazo-checkbox-line cursor-pointer text-pazo-text">
              <input type="checkbox" id="teamEditAllWorkspaces" onchange="syncTeamEditWorkspaceScope()">
              <span>Todos os negócios (inclui futuros)</span>
            </label>
            <div id="teamEditWorkspacesList" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-48 overflow-y-auto custom-scroll"></div>
          </fieldset>
        </div>

        <div class="pazo-modal-foot">
          <button type="button" class="pazo-secondary" onclick="closeTeamEditMemberModal()">Cancelar</button>
          <button type="submit" id="btnSaveTeamMemberEdit" class="pazo-primary">Salvar alterações</button>
        </div>
      </form>
    </div>
  </div>

  <!-- TOAST DE NOTIFICAÇÃO FLUTUANTE -->
  <div id="toastNotification" class="pazo-toast fixed bottom-6 right-6 z-50 transform translate-y-20 opacity-0 transition-all duration-200 px-4 py-3 flex items-center gap-3 text-xs font-semibold">
    <i id="toastIcon" class="fa-solid fa-circle-check" aria-hidden="true"></i>
    <span id="toastMsg" role="status"></span>
  </div>
`;
