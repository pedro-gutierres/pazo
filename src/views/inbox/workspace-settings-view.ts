import { escapeHtml } from '../../shared/http';
import { pz } from './pz-classes';

// Página de Configurações. As perguntas em cascata e as seções condicionais são mostradas
// ou escondidas por src/client/training/business-profile.ts, que também move alguns campos
// entre os blocos "Sobre você" e "Sobre o negócio"; por isso a moldura fica no servidor.
const HEALTH_HELP = escapeHtml(
  'Atendimentos na área da saúde (consultórios, clínicas, psicologia, odontologia, estética clínica etc.) exigem cuidados extras: a IA evita dar diagnósticos ou prescrições e solicita seu registro profissional e convênios.',
);
const PHYSICAL_ADDRESS_HELP = escapeHtml(
  'Informe se existe um local físico (consultório, loja, escritório ou sede). Se o atendimento presencial for a domicílio ou apenas online sem sede física, selecione Não.',
);
const SOLO_IDENTITY_HELP = escapeHtml(
  'Define como a IA se refere a você nas conversas — por exemplo, "Dra. Ana" (marca pessoal) ou "Estúdio Bela Forma" (marca comercial).',
);

const help = (label: string, text: string) =>
  `<button type="button" class="${pz.help}" aria-label="Ajuda sobre ${label}" data-pazo-help="${text}" data-pazo-help-hover>?</button>`;

/** Opção de rádio em forma de botão; `labelId` permite ao painel trocar o texto. */
const choice = (
  name: string,
  value: string,
  label: string,
  options: { labelId?: string; checked?: boolean } = {},
) =>
  `<label class="${pz.choice}"><input type="radio" name="${name}" value="${value}"${options.checked ? ' checked' : ''} class="${pz.checkbox}" data-business-flow-trigger><span${options.labelId ? ` id="${options.labelId}"` : ''}>${label}</span></label>`;

/** Pergunta da cascata: um grupo de opções com a pergunta como legenda. */
const step = (
  id: string,
  stepName: string,
  question: string,
  choices: string,
  extra = '',
  first = false,
) => `
            <fieldset id="${id}" class="${first ? '' : 'hidden border-t border-pz-line pt-5'} m-0 flex min-w-0 flex-col gap-3 border-0 p-0" data-business-step="${stepName}"${first ? '' : ' hidden'}>
              <legend class="float-left mb-3 flex w-full items-center gap-1.5 p-0 text-sm font-semibold text-pz-ink">${question}</legend>
              <div class="flex flex-wrap gap-2">${choices}</div>${extra}
            </fieldset>`;

const section = (id: string, titleId: string, title: string, body: string) => `
        <section id="${id}" class="hidden ${pz.panel} flex flex-col gap-5 p-5" hidden>
          <h3 id="${titleId}" class="m-0 border-b border-pz-line pb-3 text-base font-semibold text-pz-ink">${title}</h3>${body}
        </section>`;

export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <section id="businessConfiguration">
      <form id="businessConfigForm" class="flex flex-col gap-4">
        <section id="wsWorkspaceIdentityCard" class="${pz.panel} flex flex-col gap-3 p-5">
          <div class="flex flex-col gap-1">
            <h3 class="m-0 text-base font-semibold text-pz-ink">Nome no painel</h3>
            <p class="${pz.hint}">Como este negócio aparece no seletor e na Visão geral. Só você e sua equipe veem esse nome; para os clientes, a IA usa o nome do negócio informado abaixo.</p>
          </div>
          <label class="${pz.field}">
            <span class="sr-only">Nome no painel</span>
            <input id="wsEditName" required minlength="2" maxlength="120" placeholder="Ex: Atendimento Principal" class="${pz.control} max-w-md">
          </label>
        </section>

        <section class="${pz.panel} flex flex-col gap-5 p-5">
          <h3 class="m-0 border-b border-pz-line pb-3 text-base font-semibold text-pz-ink">Dados</h3>
          <div class="flex flex-col gap-5">${step(
            'wsStepTeam',
            'team',
            '<span>Você trabalha sozinho ou possui equipe?</span>',
            choice('wsTeamStructure', 'solo', 'Trabalho sozinho') +
              choice('wsTeamStructure', 'team', 'Possui equipe'),
            `
              <div id="wsSoloBlockedNotice" class="hidden ${pz.notice}" role="alert" hidden></div>`,
            true,
          )}${step(
            'wsStepHealth',
            'health',
            `<span id="wsHealthQuestionLabel">O negócio faz parte do nicho de saúde?</span>${help('nicho de saúde', HEALTH_HELP)}`,
            choice('wsHealthMode', 'yes', 'Sim, faz parte da área de saúde', {
              labelId: 'wsHealthYesLabel',
            }) + choice('wsHealthMode', 'no', 'Não'),
          )}${step(
            'wsStepService',
            'service',
            '<span id="wsServiceQuestionLabel">Como o negócio atende os clientes?</span>',
            choice('wsServiceMode', 'in_person', 'Presencial') +
              choice('wsServiceMode', 'online', 'Online') +
              choice('wsServiceMode', 'hybrid', 'Híbrido (presencial e online)'),
          )}${step(
            'wsStepPhysicalAddress',
            'physical_address',
            `<span id="wsPhysicalQuestionLabel">O negócio possui endereço físico?</span>${help('endereço físico', PHYSICAL_ADDRESS_HELP)}`,
            choice('wsHasPhysicalAddress', 'yes', 'Sim, possui endereço físico', {
              labelId: 'wsPhysicalYesLabel',
            }) +
              choice('wsHasPhysicalAddress', 'no', 'Não possui endereço físico', {
                labelId: 'wsPhysicalNoLabel',
              }),
          )}${step(
            'wsStepHours',
            'hours',
            '<span id="wsHoursQuestionLabel">Como funcionam os seus horários?</span>',
            choice('wsHoursMode', 'scheduled', 'Horários definidos') +
              choice('wsHoursMode', 'always', 'Todos os dias / 24 horas'),
            `
              <div id="wsHoursAlwaysWarning" class="hidden ${pz.notice}" role="status" hidden>
                <strong>Atenção:</strong> com o atendimento 24 horas ativado, a IA poderá agendar serviços e atendimentos presenciais ou online em qualquer dia e horário, inclusive de madrugada.
              </div>`,
          )}
          </div>
        </section>
${section(
  'businessSoloSection',
  'businessSoloTitle',
  'Sobre você',
  `
          <fieldset id="soloIdentityModeGroup" class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
            <legend class="float-left mb-3 flex w-full items-center gap-1.5 p-0 text-sm font-semibold text-pz-ink">
              <span>Como você se apresenta para os clientes?</span>${help('nome pessoal ou marca', SOLO_IDENTITY_HELP)}
            </legend>
            <div class="flex flex-wrap gap-2">${choice('wsSoloIdentityMode', 'personal', 'Com o meu próprio nome (marca pessoal)', { checked: true })}${choice('wsSoloIdentityMode', 'brand', 'Com uma marca / nome comercial')}</div>
          </fieldset>

          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div id="soloBrandNameSlot" class="hidden" hidden></div>
            <label class="${pz.field}">Seu nome *
              <input type="text" id="cfgSoloName" maxlength="120" placeholder="Ex: Ana Souza" class="${pz.control} max-w-md">
            </label>
            <div id="soloCouncilSlot" class="hidden" hidden></div>
          </div>

          <div id="soloScheduleSlot" class="hidden flex flex-col gap-4" hidden>
            <div id="businessScheduleBlock" class="hidden flex flex-col gap-2" hidden>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label id="lblCfgHours" class="text-sm font-semibold text-pz-ink">
                  <span>Seus horários de atendimento</span>
                </label>
                <div id="soloHolidaySlot">
                  <label id="holidayControlWrap" class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
                    <input type="checkbox" id="cfgHolidayService" class="${pz.checkbox}">
                    <span id="lblHolidayService">Atende em feriados</span>
                  </label>
                </div>
              </div>
              <p id="lblCfgHoursHint" class="${pz.hint}">Estes horários valem para a sua Agenda e para a IA agendar ou encaminhar conversas.</p>
              <input type="hidden" id="cfgHours"><div id="trainingSchedule" class="flex flex-col divide-y divide-pz-line"></div><p id="trainingScheduleError" class="m-0 text-[13px] text-pz-danger empty:hidden" role="status"></p>
            </div>
          </div>

          <div id="soloBreakBlock" class="hidden flex flex-col gap-3 border-t border-pz-line pt-4" hidden>
            <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
              <input type="checkbox" id="cfgSoloBreakEnabled" class="${pz.checkbox}" data-business-flow-trigger>
              <span>Você faz pausa para almoço?</span>
            </label>
            <div id="soloBreakFields" class="hidden grid max-w-xs grid-cols-2 gap-3" hidden>
              <label class="${pz.field}" for="cfgSoloBreakStart">Início do almoço
                <input type="time" id="cfgSoloBreakStart" value="12:00" disabled>
              </label>
              <label class="${pz.field}" for="cfgSoloBreakEnd">Fim do almoço
                <input type="time" id="cfgSoloBreakEnd" value="13:00" disabled>
              </label>
            </div>
          </div>`,
)}
${section(
  'businessTeamIdentitySection',
  'businessTeamIdentityTitle',
  'Sobre o negócio',
  `
          <div id="teamBusinessNameSlot">
            <div id="businessNameFieldWrap" class="${pz.field}">
              <label id="lblBusinessNameField" for="cfgBusinessName">Nome do negócio *</label>
              <input type="text" id="cfgBusinessName" maxlength="120" placeholder="Ex: Estúdio Sorriso" class="${pz.control} max-w-md">
            </div>
          </div>`,
)}
${section(
  'businessHealthSection',
  'businessHealthSummary',
  'Profissional responsável e saúde',
  `
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label id="healthDoctorNameWrap" class="${pz.field}">Doutor(a) / Responsável Técnico
              <input type="text" id="cfgDoctorName" maxlength="120" placeholder="Ex: Dr. Roberto Silva" class="${pz.control} max-w-md">
            </label>
            <div id="teamCouncilSlot">
              <div id="councilFieldWrap" class="${pz.field}">
                <label id="lblCouncilField">Registro profissional (CRO / CRM)</label>
                <input type="hidden" id="cfgDoctorCro"><div id="trainingCouncil"></div>
              </div>
            </div>
            <div class="${pz.field}">
              <label>Planos e convênios</label>
              <input type="hidden" id="cfgInsurance"><div id="trainingInsurance" class="flex flex-col gap-3"></div>
            </div>
            <div class="${pz.field}">
              <label for="cfgClinicalRules">Regras clínicas e biossegurança</label>
              <textarea id="cfgClinicalRules" rows="3" placeholder="Ex: obrigatório uso de máscara, trazer exames anteriores..." class="${pz.textarea}"></textarea>
            </div>
          </div>`,
)}
${section(
  'businessOperationSection',
  'businessOperationSummary',
  'Localização e atendimento',
  `
          <div id="businessLocationBlock" class="hidden grid grid-cols-1 gap-4 md:grid-cols-2" hidden>
            <div id="businessAddressBlock" class="hidden ${pz.field}" hidden>
              <label for="cfgAddress">Endereço completo e pontos de referência</label>
              <textarea id="cfgAddress" rows="3" placeholder="Endereço completo e uma referência, se necessário." class="${pz.textarea}"></textarea>
            </div>
            <div id="businessParkingBlock" class="hidden ${pz.field}" hidden>
              <label>Estacionamento, valet e logística de chegada</label>
              <input type="hidden" id="cfgParking"><div id="trainingParking" class="flex flex-wrap gap-2"></div>
            </div>
          </div>

          <div id="businessOnlineBlock" class="hidden" hidden>
            <div class="${pz.field}">
              <label for="cfgOnlineServiceDetails">Como funciona o atendimento online e região atendida (opcional)</label>
              <textarea id="cfgOnlineServiceDetails" rows="3" maxlength="600" placeholder="Ex: atendimento para todo o Brasil via Google Meet, Zoom ou WhatsApp." class="${pz.textarea}"></textarea>
            </div>
          </div>

          <div id="businessDelayBlock" class="hidden grid grid-cols-1 gap-4 md:grid-cols-2" hidden>
            <div class="${pz.field}">
              <label for="cfgDelayTolerance">Tolerância para atrasos e políticas de comparecimento (opcional)</label>
              <select id="cfgDelayTolerance" aria-label="Tolerância para atrasos"></select>
            </div>
          </div>

          <div id="teamHolidaySlot" class="hidden border-t border-pz-line pt-4" hidden></div>`,
)}

        <div id="businessSaveBar" class="hidden" hidden><button type="submit" id="btnSaveBusinessConfig" class="${pz.primary}"><span id="btnSaveBusinessConfigText">Salvar configurações</span></button></div>
      </form>
    </section>
  </div>
</main>
`;
