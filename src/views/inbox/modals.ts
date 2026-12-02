import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

export const INBOX_MODALS_HTML = `
  <!-- ======================================================================= -->
  <!-- MODAL: LIGHTBOX DE VISUALIZAÇÃO & DOWNLOAD DE FOTO                      -->
  <!-- ======================================================================= -->
  <dialog id="imageLightboxModal" aria-label="Imagem da conversa" class="pazo-native-modal">
    <div class="relative max-w-4xl w-full flex flex-col items-center gap-3">
      <div class="w-full flex items-center justify-between text-white text-xs px-1">
        <span class="font-semibold flex items-center gap-2"><i class="fa-regular fa-image text-pazo-accent" aria-hidden="true"></i> Imagem da conversa</span>
        <div class="flex items-center gap-2">
          <a id="lightboxDownloadBtn" href="#" download class="px-3 py-1.5 rounded-lg pazo-filled font-semibold flex items-center gap-1.5 transition">
            <i class="fa-solid fa-download text-[11px]" aria-hidden="true"></i> Baixar foto
          </a>
          <button type="button" data-close-image-lightbox autofocus aria-label="Fechar imagem" class="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <img id="lightboxImg" src="" alt="Foto ampliada" class="max-h-[80vh] max-w-full rounded-xl shadow-2xl object-contain bg-neutral-950">
    </div>
  </dialog>

  <!-- Novo agendamento -->
  <dialog id="appointmentModal" aria-labelledby="appointmentModalTitle" class="pazo-native-modal">
    <div class="${pz.dialogCard} max-w-md">
      <div class="${pz.dialogHead}">
        <h3 id="appointmentModalTitle" class="${pz.dialogTitle}">Registrar agendamento</h3>
        <button type="button" data-close-appointment-modal aria-label="Fechar modal de agendamento" class="${pz.iconButton}">${icon('close', 'h-4 w-4')}</button>
      </div>

      <form id="appointmentForm" class="${pz.dialogBody}">
        <div class="${pz.field}">
          <label for="appPatientName">Nome do contato</label>
          <input type="text" id="appPatientName" autofocus required placeholder="Ex: Mariana Silveira" class="${pz.control}">
        </div>
        <div class="${pz.field}">
          <label for="appPatientPhone">WhatsApp</label>
          <input type="text" id="appPatientPhone" required placeholder="Ex: 5511988881234" inputmode="tel" class="${pz.control} max-w-[16rem]">
        </div>
        <div class="${pz.field}">
          <label for="appProcedure">Serviço</label>
          <select id="appProcedure" required></select>
          <p id="appointmentServicesEmpty" class="${pz.hint}" hidden>
            <span id="appointmentServicesManager">Cadastre um serviço com duração em <a href="#catalogo/servicos" data-close-appointment-modal class="font-medium text-pz-ink underline underline-offset-2">Serviços</a>.</span>
            <span id="appointmentServicesMember" hidden>Peça à administração do negócio para cadastrar um serviço com duração.</span>
          </p>
        </div>

        <div id="appProfessionalField" data-team-only class="${pz.field}">
          <label for="appProfessional">Profissional</label>
          <select id="appProfessional" required>
            <option value="">Selecione o profissional</option>
          </select>
        </div>

        <div class="flex flex-col gap-2">
          <div class="grid grid-cols-2 gap-3">
            <label class="${pz.field} col-span-2" for="appDate">Dia do atendimento<input type="date" id="appDate" required></label>
            <label class="${pz.field}" for="appHourSelect">Hora<select id="appHourSelect"></select></label>
            <label class="${pz.field}" for="appMinuteSelect">Minutos<select id="appMinuteSelect"><option value="00">00</option><option value="10">10</option><option value="20">20</option><option value="30">30</option><option value="40">40</option><option value="50">50</option></select></label>
          </div>
          <!-- Duração prevista e conflito em tempo real (onAppointmentTimeOrProcChange). -->
          <div id="appTimeSlotFeedback" class="rounded-lg border border-pz-line bg-pz-soft p-3 text-[13px] text-pz-muted"></div>
        </div>

        <div class="${pz.field}">
          <label for="appStatus">Situação</label>
          <select id="appStatus">
            <option value="agendado">Agendado</option>
            <option value="confirmado">Confirmado</option>
            <option value="concluido">Concluído</option>
            <option value="cancelado">Cancelado</option>
          </select>
        </div>
        <div class="${pz.field}">
          <label for="appNotes">Observações e preferências</label>
          <textarea id="appNotes" rows="4" placeholder="Ex: preferência por horário matutino, observações ou regras específicas..." class="${pz.textarea} resize-none"></textarea>
        </div>

        <div class="${pz.dialogFoot}">
          <button type="button" data-close-appointment-modal class="${pz.secondary}">Cancelar</button>
          <button type="submit" id="btnSaveAppointmentModal" class="${pz.primary}">Salvar agendamento</button>
        </div>
      </form>
    </div>
  </dialog>

  <!-- Detalhes e edição do agendamento -->
  <dialog id="appointmentDetailsModal" aria-labelledby="appointmentDetailsTitle" class="pazo-native-modal">
    <div id="appointmentDetailsModalContent" class="${pz.dialogCard} max-w-lg">
      <div class="${pz.dialogHead}">
        <h3 id="appointmentDetailsTitle" class="${pz.dialogTitle}">Informações do atendimento</h3>
        <button type="button" data-close-appointment-details autofocus aria-label="Fechar detalhes do atendimento" class="${pz.iconButton}">${icon('close', 'h-4 w-4')}</button>
      </div>

      <div class="${pz.dialogBody}">
        <input type="hidden" id="detAppId">

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="flex min-w-0 flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3">
            <span class="text-[12px] font-medium text-pz-muted">Contato</span>
            <div class="truncate text-sm font-semibold text-pz-ink" id="detPatientName">-</div>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-[12px] tabular-nums text-pz-muted" id="detPatientPhone">-</span>
              <button id="detBtnOpenChat" type="button" class="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold text-pz-ink hover:bg-pz-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent">${icon('chat', 'h-3.5 w-3.5')}Conversar</button>
            </div>
          </div>

          <div class="flex min-w-0 flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3">
            <span class="text-[12px] font-medium text-pz-muted">Serviço e duração</span>
            <div class="truncate text-sm font-semibold text-pz-ink" id="detProcedure">-</div>
            <span id="detDuration" class="text-[12px] text-pz-muted">-</span>
          </div>

          <div class="flex flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3 sm:col-span-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[12px] font-medium text-pz-muted">Data e horário agendado</span>
              <span id="detConfirmationBadge"></span>
            </div>
            <div class="flex items-center gap-2 text-sm font-semibold text-pz-ink">
              ${icon('calendar', 'h-4 w-4 text-pz-muted')}
              <span id="detScheduledAt" class="tabular-nums">-</span>
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-3">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div id="detProfessionalField" data-team-only class="${pz.field}">
              <label for="detProfessional">Profissional responsável</label>
              <select id="detProfessional">
                <option value="">Selecione o profissional</option>
              </select>
            </div>
            <div class="${pz.field}">
              <label for="detStatus">Situação do agendamento</label>
              <select id="detStatus">
                <option value="agendado">Agendado</option>
                <option value="confirmado">Confirmado</option>
                <option value="concluido">Concluído</option>
                <option value="cancelado">Cancelado</option>
              </select>
            </div>
          </div>

          <div class="${pz.field}">
            <label for="detNotes">Observações, histórico e anotações</label>
            <textarea id="detNotes" rows="5" placeholder="Registre aqui observações do atendimento, preferências de horário ou materiais necessários..." class="${pz.textarea} resize-y"></textarea>
          </div>
        </div>

        <div class="${pz.dialogFoot} justify-between">
          <button id="btnDeleteAppointmentDetails" type="button" class="${pz.danger} px-3">${icon('trash', 'h-4 w-4')}<span>Excluir</span></button>
          <div class="flex items-center gap-2">
            <button type="button" data-close-appointment-details class="${pz.secondary}">Fechar</button>
            <button type="button" id="btnSaveAppointmentDetails" class="${pz.primary}"><span>Salvar alterações</span></button>
          </div>
        </div>
      </div>
    </div>
  </dialog>

  <!-- Cadastrar ou editar profissional -->
  <div id="professionalsModal" role="dialog" aria-modal="true" aria-labelledby="professionalsModalHeading" class="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs hidden">
    <div class="${pz.dialogCard} max-w-2xl">
      <div class="${pz.dialogHead}">
        <h3 id="professionalsModalHeading" class="${pz.dialogTitle}">Cadastrar profissional</h3>
        <button type="button" aria-label="Fechar cadastro de profissional" data-dismiss-professional class="${pz.iconButton}">${icon('close', 'h-4 w-4')}</button>
      </div>

      <form id="professionalForm" class="${pz.dialogBody}">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div class="${pz.field} sm:col-span-2">
            <label for="profName">Nome *</label>
            <input type="text" id="profName" required data-required-message="Informe o nome do profissional." placeholder="Ex: Dra. Ana" class="${pz.control} max-w-md">
          </div>
          <div data-module="health" class="${pz.field} hidden">
            <label for="profCro">CRO / CRM</label>
            <input type="text" id="profCro" placeholder="Ex: CRO-SP 123456" class="${pz.control}">
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-y border-pz-line py-3">
          <span id="profColorLabel" class="text-sm font-medium text-pz-ink">Cor na agenda</span>
          <div class="flex items-center gap-3 px-1" id="profColorSwatches" role="group" aria-labelledby="profColorLabel">
            <button type="button" data-color="#10b981" aria-label="Verde" title="Verde" aria-pressed="true" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#10b981"></button>
            <button type="button" data-color="#0ea5e9" aria-label="Azul" title="Azul" aria-pressed="false" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#0ea5e9"></button>
            <button type="button" data-color="#8b5cf6" aria-label="Roxo" title="Roxo" aria-pressed="false" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#8b5cf6"></button>
            <button type="button" data-color="#f59e0b" aria-label="Âmbar" title="Âmbar" aria-pressed="false" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#f59e0b"></button>
            <button type="button" data-color="#ec4899" aria-label="Rosa" title="Rosa" aria-pressed="false" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#ec4899"></button>
            <button type="button" data-color="#14b8a6" aria-label="Turquesa" title="Turquesa" aria-pressed="false" class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" style="background-color:#14b8a6"></button>
          </div>
          <input type="hidden" id="profColor" value="#10b981">
        </div>

        <div class="flex flex-col gap-2">
          <label id="profWorkingDaysLabel" class="text-sm font-medium text-pz-ink">Dias de atendimento *</label>
          <div class="flex flex-wrap gap-1.5" role="group" aria-labelledby="profWorkingDaysLabel" data-pazo-field-group>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" id="profFirstWorkDay" name="profWorkDay" value="0" class="sr-only"><span>Dom</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="1" checked class="sr-only"><span>Seg</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="2" checked class="sr-only"><span>Ter</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="3" checked class="sr-only"><span>Qua</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="4" checked class="sr-only"><span>Qui</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="5" checked class="sr-only"><span>Sex</span></label>
            <label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"><input type="checkbox" name="profWorkDay" value="6" class="sr-only"><span>Sáb</span></label>
          </div>
        </div>

        <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
          <legend class="mb-2 p-0 text-sm font-medium text-pz-ink">Horário de atendimento</legend>
          <div class="grid max-w-xs grid-cols-2 gap-3">
            <div class="${pz.field}">
              <label for="profStartHour">Início *</label>
              <input type="time" id="profStartHour" value="08:00" required>
            </div>
            <div class="${pz.field}">
              <label for="profEndHour">Fim *</label>
              <input type="time" id="profEndHour" value="18:00" required>
            </div>
          </div>
          <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input type="checkbox" id="profHasBreak" aria-controls="profBreakFields" class="${pz.checkbox}">
            O profissional faz pausa para almoço?
          </label>
          <fieldset id="profBreakFields" class="m-0 border-0 p-0" hidden disabled>
            <div class="grid max-w-xs grid-cols-2 gap-3">
              <div class="${pz.field}">
                <label for="profBreakStart">Início do almoço *</label>
                <input type="time" id="profBreakStart" required data-required-message="Informe o início do almoço.">
              </div>
              <div class="${pz.field}">
                <label for="profBreakEnd">Fim do almoço *</label>
                <input type="time" id="profBreakEnd" required data-required-message="Informe o fim do almoço.">
              </div>
            </div>
          </fieldset>
        </fieldset>

        <div class="flex flex-col gap-2">
          <div class="flex items-center gap-1.5">
            <p id="profServicesLabel" class="m-0 text-sm font-medium text-pz-ink">Serviços</p>
            <button type="button" class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-pz-control text-[11px] font-semibold leading-none text-pz-muted hover:border-pz-accent hover:text-pz-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent" aria-label="Ajuda sobre serviços do profissional" data-pazo-help="Marque apenas os serviços que este profissional realiza. Deixe todos marcados se ele atende qualquer serviço do catálogo." data-pazo-help-hover>?</button>
          </div>
          <div id="profProceduresCheckboxes" role="group" aria-labelledby="profServicesLabel" class="custom-scroll grid max-h-40 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-pz-line p-2 sm:grid-cols-2"></div>
        </div>

        <div class="${pz.dialogFoot}">
          <button type="button" data-dismiss-professional class="${pz.secondary}">Cancelar</button>
          <button type="submit" id="btnSaveProfessional" class="${pz.primary}">Salvar profissional</button>
        </div>
      </form>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 5: CRIAR NOVO WORKSPACE                                           -->
  <!-- ======================================================================= -->
  <dialog id="modalCreateWorkspace" aria-labelledby="createWorkspaceTitle" class="pazo-native-modal">
    <div class="pazo-modal-card w-full max-w-md overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="createWorkspaceTitle" class="text-sm font-semibold flex items-center gap-2">
          <i class="fa-solid fa-cube text-pazo-accent" aria-hidden="true"></i>
          <span>Criar novo workspace</span>
        </h3>
        <button type="button" data-close-create-workspace class="pazo-icon-button" aria-label="Fechar"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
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

        <form id="formCreateWorkspace" class="space-y-4 text-xs">
          <div class="pazo-field">
            <label for="newWorkspaceName">Nome do workspace *</label>
            <input type="text" id="newWorkspaceName" autofocus required minlength="2" maxlength="120" placeholder="Ex: Atendimento Principal" class="w-full">
            <p class="pazo-field-hint mt-1">Esse nome serve apenas para identificar este espaço de trabalho no menu. Você definirá seu nome ou o nome do negócio em Configurações.</p>
          </div>

          <div class="pazo-modal-foot">
            <button type="button" data-close-create-workspace class="pazo-secondary">Cancelar</button>
            <button type="submit" id="btnSubmitCreateWorkspace" class="pazo-primary">Criar workspace</button>
          </div>
        </form>
      </div>
    </div>
  </dialog>

  <!-- ======================================================================= -->
  <!-- MODAL 6: CHECKOUT FLUTUANTE DO PLANO (STRIPE ELEMENTS)                  -->
  <!-- ======================================================================= -->
  <div id="billingCheckoutModal" role="dialog" aria-modal="true" aria-labelledby="billingCheckoutTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <div class="flex items-center gap-2.5 min-w-0">
          <h3 id="billingCheckoutTitle" class="text-sm font-semibold truncate">Confirmar plano</h3>
          <span id="billingCheckoutCycleBadge" class="hidden px-2 py-0.5 rounded-full text-[11px] font-semibold bg-pazo-soft text-pazo-muted border border-pazo-line shrink-0"></span>
        </div>
        <button type="button" aria-label="Fechar pagamento" data-billing-close="checkout" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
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
          <button type="button" data-billing-close="checkout" class="pazo-secondary">Cancelar</button>
          <button type="button" id="billingCheckoutSubmit" class="pazo-primary" disabled>Concluir pagamento</button>
        </div>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 7: ATUALIZAR MEIO DE PAGAMENTO (STRIPE SETUP INTENT)              -->
  <!-- ======================================================================= -->
  <div id="billingPaymentMethodModal" role="dialog" aria-modal="true" aria-labelledby="billingPaymentMethodTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <h3 id="billingPaymentMethodTitle" class="text-sm font-semibold">Atualizar meio de pagamento</h3>
        <button type="button" aria-label="Fechar atualização de cartão" data-billing-close="payment-method" class="pazo-icon-button"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <div class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-sm">
        <p id="billingPaymentMethodStatus" class="text-xs text-pazo-muted" role="status">Carregando formulário seguro da Stripe…</p>
        <div id="billingSetupElementWrap" class="hidden">
          <div id="billingSetupElement" class="pazo-stripe-element"></div>
        </div>
        <div class="pazo-modal-foot">
          <button type="button" data-billing-close="payment-method" class="pazo-secondary">Cancelar</button>
          <button type="button" id="billingPaymentMethodSubmit" class="pazo-primary" disabled>Salvar cartão</button>
        </div>
      </div>
    </div>
  </div>

  <!-- ======================================================================= -->
  <!-- MODAL 8: EDITAR ACESSO DO MEMBRO DA EQUIPE                              -->
  <!-- ======================================================================= -->
  <div id="teamEditMemberModal" role="dialog" aria-modal="true" aria-labelledby="teamEditMemberTitle" class="fixed inset-0 bg-black/55 backdrop-blur-xs z-[70] flex items-center justify-center p-4 hidden">
    <div class="pazo-modal-card w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
      <div class="pazo-modal-head">
        <div class="min-w-0">
          <h3 id="teamEditMemberTitle" class="text-sm font-semibold text-pazo-text m-0">Editar acesso do membro</h3>
          <p id="teamEditMemberSubtitle" class="text-[11px] text-pazo-muted mt-0.5 mb-0 truncate"></p>
        </div>
        <button type="button" class="pazo-icon-button shrink-0" aria-label="Fechar" data-close-team-edit-modal>
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <form id="teamEditMemberForm" class="pazo-modal-body overflow-y-auto custom-scroll space-y-4 text-xs">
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
            <legend class="font-semibold text-pazo-text mb-1">Workspaces liberados</legend>
            <label class="pazo-checkbox-line cursor-pointer text-pazo-text">
              <input type="checkbox" id="teamEditAllWorkspaces">
              <span>Todos os workspaces (inclui futuros)</span>
            </label>
            <div id="teamEditWorkspacesList" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-48 overflow-y-auto custom-scroll"></div>
          </fieldset>
        </div>

        <div class="pazo-modal-foot">
          <button type="button" class="pazo-secondary" data-close-team-edit-modal>Cancelar</button>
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
