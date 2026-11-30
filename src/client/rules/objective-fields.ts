import { type TrustedHtml, html, emptyHtml } from '../html';
import {
  playbookLimits,
  type AttendanceObjective,
  ruleTextLimits as limits,
} from '../../rules/contract';
import { isSoloMeeting } from './meeting-fields';

export const cardClasses = 'rounded-xl border border-[var(--pazo-line)] bg-[var(--pazo-panel)] p-4';

function helpButton(title: string, text: string): TrustedHtml {
  return html`<button
    type="button"
    class="pazo-inline-help shrink-0"
    aria-label="Ajuda sobre ${title.toLocaleLowerCase('pt-BR')}"
    data-pazo-help="${text}"
    data-pazo-help-hover
  >?</button>`;
}

export function block(
  title: string,
  content: TrustedHtml,
  options: { help?: string; card?: boolean } = {},
): TrustedHtml {
  return html`<section class="pazo-rule-section space-y-3${options.card ? ' ' + cardClasses : ''}">
    <h3 class="flex items-center gap-1.5">${title}${options.help ? helpButton(title, options.help) : ''}</h3>
    ${content}
  </section>`;
}

export function group(
  key: keyof typeof playbookLimits,
  title: string,
  action: string,
  required = false,
  help?: string,
  card = false,
): TrustedHtml {
  const helpBtn = help ? helpButton(title, help) : '';
  const cls = `pazo-rule-section space-y-3${card ? ' ' + cardClasses : ''}`;
  return html`<section data-playbook-group="${key}" data-required="${String(required)}" class="${cls}">
    <h3 class="flex items-center gap-1.5">${title}${helpBtn}</h3>
    <p class="pazo-field-hint">${required ? 'De 1 a' : 'Até'} ${playbookLimits[key]} itens.</p>
    <div data-playbook-list class="space-y-2"></div>
    <button type="button" class="pazo-secondary" data-playbook-add>${action}</button>
  </section>`;
}

function teamCopyMode(): 'solo' | 'team' | 'neutral' {
  const raw = window.workspaceTeamStructure?.() ?? (isSoloMeeting ? 'solo' : null);
  return raw === 'solo' ? 'solo' : raw === 'team' ? 'team' : 'neutral';
}

export function fieldsFor(key: AttendanceObjective): TrustedHtml {
  const mode = teamCopyMode();
  switch (key) {
    case 'schedule_service':
    case 'sell_link':
      return emptyHtml();
    case 'qualify_handoff': {
      const phoneBlankHint =
        mode === 'solo'
          ? 'Com o número em branco, você assume neste mesmo chat.'
          : mode === 'team'
            ? 'Com o número em branco, a equipe assume neste mesmo chat.'
            : 'Com o número em branco, você ou sua equipe assumem neste mesmo chat.';
      const roomLinkHelp =
        'A IA só envia este link para o cliente depois que a reunião for confirmada na agenda.';
      return html`${group(
        'qualification_questions',
        'Perguntas de qualificação',
        'Adicionar pergunta',
        false,
        'Adicione pelo menos uma pergunta. A IA usa as respostas para decidir se o lead está pronto para seguir com o atendimento.',
        true,
      )}${block(
        'Encaminhamento',
        html`<div class="pazo-field">
            <select
              id="ruleAttendanceMode"
              name="attendance_mode"
              aria-label="Tipo de encaminhamento"
              required
            >
              <option value="">Selecione</option>
              <option value="chat">
                Transferir atendimento enviando um contato e pedindo para o lead enviar mensagem
              </option>
              <option value="local_agenda_with_room_link">
                Agendar reunião no Google Meet ou no Zoom
              </option>
            </select>
          </div>
          <div data-qualification-phone-field hidden>
            <label class="pazo-field"
              >WhatsApp para encaminhamento
              <input
                type="tel"
                name="whatsapp_phone"
                inputmode="numeric"
                pattern="[0-9]{10,13}"
                maxlength="16"
                autocomplete="off"
                class="w-full max-w-[15rem]"
                disabled
              />
            </label>
            <p data-qualification-phone-hint class="pazo-field-hint mt-1" hidden>
              ${phoneBlankHint}
            </p>
          </div>
          <div data-meeting-fields class="space-y-3" hidden>
            <div class="pazo-field" data-room-link hidden>
              <div class="flex items-center gap-1.5">
                <label for="ruleRoomLink">Link da sala de reunião</label
                >${helpButton('Link da sala de reunião', roomLinkHelp)}
              </div>
              <p id="ruleRoomLinkHint" class="pazo-field-hint">
                Cole o link da sua sala pessoal do Zoom ou o link de uma reunião futura do Google
                Meet que ainda estará válido na data do atendimento.
              </p>
              <input
                id="ruleRoomLink"
                type="url"
                name="room_link"
                maxlength="${limits.roomUrl}"
                placeholder="https://"
                aria-describedby="ruleRoomLinkHint"
                required
              />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="pazo-field">
                <div class="flex items-center gap-1.5">
                  <label for="ruleMeetingService">Serviço</label
                  >${helpButton(
                    'Serviço',
                    'Cadastre a reunião como um serviço no catálogo e inclua os detalhes de como ela funciona. A IA usa essas informações para explicar a reunião ao lead.',
                  )}
                </div>
                <select id="ruleMeetingService" name="service_id" required>
                  <option value="">Selecione o serviço</option>
                </select>
              </div>
              <div class="pazo-field" data-meeting-closers-field hidden>
                <span class="flex items-center gap-1.5"
                >Responsável pela reunião (closer)${helpButton(
                  'Responsável pela reunião',
                  'Selecione uma ou mais pessoas para realizar as reuniões. Cadastre cada pessoa como profissional na Agenda do Pazo. A IA usa a disponibilidade de cada agenda para marcar a reunião.',
                )}</span
                >
                <details class="pazo-rule-closers" data-meeting-closers>
                  <summary class="pazo-control-trigger">
                  <span data-closer-summary>Selecione quem faz a reunião</span
                    ><span aria-hidden="true">⌄</span>
                  </summary>
                  <div data-closer-options class="space-y-2">
                  <p class="pazo-field-hint">Carregando profissionais…</p>
                  </div>
                </details>
              </div>
            </div>
            <p data-professionals-status class="pazo-field-hint" role="status"></p>
            <button type="button" class="pazo-text-button" data-refresh-professionals>
              ${mode === 'solo' ? 'Atualizar serviços' : 'Atualizar serviços e profissionais'}
            </button>
          </div>`,
        { card: true },
      )}
      <div data-meeting-schedule hidden>
        ${block(
          'Como definir o dia e o horário da reunião?',
          html`<div class="pazo-field">
            <select
              id="ruleMeetingPolicy"
              name="scheduling_policy"
              aria-label="Como definir o dia e o horário da reunião?"
              required
            >
              <option value="">Selecione</option>
              <option value="customer_preference">
                Perguntar o dia e o horário de preferência do lead e sugerir o próximo horário livre
                se estiver ocupado
              </option>
              <option value="earliest_available">
                Oferecer o horário livre mais próximo, pelo menos 3 horas após o lead concordar em
                prosseguir
              </option>
            </select>
          </div>`,
          { card: true },
        )}
      </div>`;
    }
    case 'support_triage': {
      return html`${group(
        'faq_items',
        'Perguntas frequentes',
        'Adicionar pergunta',
        true,
        undefined,
        true,
      )}${block(
        'Encaminhamento',
        html`<div class="pazo-field">
          <textarea
            name="escalation_rule"
            rows="3"
            maxlength="${limits.long}"
            aria-label="Situações de encaminhamento (opcional)"
            placeholder="Ex.: quando o cliente pedir reembolso, relatar um problema ou solicitar orçamento personalizado."
          ></textarea>
        </div>`,
        { card: true },
      )}`;
    }
  }
}
