import { channelNames } from '../../shared/dashboard-navigation';
import { SIMULATION_ATTACHMENT_ACCEPT } from '../../attendance/simulation-media';
import {
  CHAT_AVATAR_CLASS,
  CHAT_HEADER_CLASS,
  CHAT_LOG_CLASS,
  chatComposerHtml,
} from './chat-surface';

export const INBOX_SIMULATION_VIEW_HTML = `
  <section id="attendanceSimulation" class="pazo-simulation-chat" data-channel-theme="whatsapp" aria-labelledby="simulationHeading" hidden>
    <header class="${CHAT_HEADER_CLASS}">
      <div class="flex items-center gap-3 min-w-0">
        <div class="${CHAT_AVATAR_CLASS} shrink-0"><i id="simulationChannelIcon" class="fa-brands fa-whatsapp" aria-hidden="true"></i></div>
        <div class="min-w-0">
          <h3 id="simulationHeading" class="text-xs sm:text-sm font-bold text-neutral-900 dark:text-white">Simulador de atendimento</h3>
          <p id="simulationRule" class="pazo-field-hint"></p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <select id="simulationRuleSelect" aria-label="Regra da simulação"><option value="">Selecione uma regra</option></select>
        <div class="pazo-simulation-channel">
          <select id="simulationChannel" aria-label="Canal da simulação">
            ${Object.entries(channelNames)
              .map(([channel, name]) => `<option value="${channel}">${name}</option>`)
              .join('')}
          </select>
          <p class="pazo-field-hint">O canal escolhido apenas contextualiza a simulação e não indica qual regra está em uso no atendimento real.</p>
        </div>
        <label class="pazo-checkbox-line"><input type="checkbox" id="simulationReturningCustomer"> Simular como cliente antigo</label>
        <button type="button" id="simulationReset" class="pazo-text-button" hidden>Reiniciar conversa</button>
      </div>
    </header>
    <div id="simulationMessages" class="${CHAT_LOG_CLASS}" role="log" aria-label="Mensagens da simulação"></div>
    ${chatComposerHtml({
      bar: 'simulationComposer',
      form: 'simulationForm',
      input: 'simulationInput',
      attach: 'simulationAttach',
      file: 'simulationFile',
      send: 'simulationSend',
      status: 'simulationNotice',
      maxLength: 2000,
      accept: SIMULATION_ATTACHMENT_ACCEPT,
      attachmentLabel: 'Anexar arquivo',
      extraControls:
        '<button type="button" id="simulationRecord" disabled class="pazo-secondary" aria-label="Gravar áudio"><i class="fa-solid fa-microphone" aria-hidden="true"></i></button>',
      footer: `<div id="simulationAttachment" class="pazo-simulation-attachment" hidden></div>
        <div class="pazo-simulation-actions">
          <button type="button" id="simulationCancelRecording" class="pazo-text-button" hidden>Descartar gravação</button>
          <button type="button" id="simulationRetry" class="pazo-text-button" hidden>Tentar novamente</button>
        </div>`,
    })}
  </section>`;
