import { fields, workspace } from '../rules-page';
import { catalogApi } from '../catalog-api';
import { ruleWorkspace } from '../rules-api';
import { renderHtml, html } from '../html';

export let isSoloMeeting = false;
let soloMeetingProfessionalIds: number[] = [];

function meetingOption(label: string, value: string) {
  const option = document.createElement('option');
  option.textContent = label;
  option.value = value;
  return option;
}

export function selectedMeetingClosers() {
  if (isSoloMeeting) return [...soloMeetingProfessionalIds];
  return Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map((input) =>
    Number(input.value),
  );
}

export function syncCloserSummary() {
  const names = Array.from(fields.querySelectorAll('[name="professional_ids"]:checked')).map(
    (input) => input.closest('label').textContent.trim(),
  );
  fields.querySelector('[data-closer-summary]').textContent =
    names.join(', ') || 'Selecione quem faz a reunião';
}

export async function refreshMeetingOptions(
  initialService?: string,
  initialClosers?: number[] | null,
) {
  const service = fields.querySelector('[name="service_id"]') as unknown as HTMLSelectElement;
  const closerOptions = fields.querySelector('[data-closer-options]');
  const hint = fields.querySelector('[data-professionals-status]');
  const refresh = fields.querySelector('[data-refresh-professionals]');
  const activeWorkspace = workspace;
  const selectedService = initialService ?? service.value;
  const preferredClosers = initialClosers === undefined ? selectedMeetingClosers() : initialClosers;
  refresh.disabled = true;
  hint.textContent =
    isSoloMeeting || window.isSoloWorkspace?.() === true
      ? 'Carregando serviços…'
      : 'Carregando serviços e profissionais…';
  try {
    const data = await catalogApi.list(activeWorkspace);
    if (ruleWorkspace() !== activeWorkspace || !service.isConnected) return;
    isSoloMeeting = data.team_structure === 'solo';
    const closersField = fields.querySelector(
      '[data-meeting-closers-field]',
    ) as unknown as HTMLElement | null;
    if (closersField) closersField.hidden = isSoloMeeting;
    if (refresh)
      refresh.textContent = isSoloMeeting
        ? 'Atualizar serviços'
        : 'Atualizar serviços e profissionais';
    const choices = data.items.filter((item) => item.kind === 'service' && item.eligible);
    service.replaceChildren(
      meetingOption(choices.length ? 'Selecione o serviço' : 'Nenhum serviço disponível', ''),
      ...choices.map((item) => meetingOption(item.name + ' · ' + item.duration, item.id)),
    );
    service.value = choices.some((item) => item.id === selectedService) ? selectedService : '';
    service.onchange = () => renderProfessionals(selectedMeetingClosers());
    function renderProfessionals(selected: number[] | null) {
      const item = choices.find((option) => option.id === service.value);
      const options = data.professionals.filter(
        (pro) => !item || item.professional_ids.includes(pro.id),
      );
      soloMeetingProfessionalIds = isSoloMeeting ? options.map((pro) => pro.id) : [];
      renderHtml(
        closerOptions,
        options.length
          ? html`${options.map((pro) => {
              const checked = isSoloMeeting || selected === null || selected.includes(pro.id);
              return html`<label class="pazo-checkbox-line"
                >${
                  checked
                    ? html`<input
                      type="checkbox"
                      name="professional_ids"
                      value="${pro.id}"
                      checked
                    />`
                    : html`<input type="checkbox" name="professional_ids" value="${pro.id}" />`
                }<span
                  >${pro.name}</span
                ></label
              >`;
            })}`
          : html`<p class="pazo-field-hint">Não há profissionais disponíveis.</p>`,
      );
      const hidden = Boolean(fields.querySelector('[data-meeting-closers-field]')?.hidden);
      for (const checkbox of closerOptions.querySelectorAll('input')) checkbox.disabled = hidden;
      syncCloserSummary();
      hint.textContent = !choices.length
        ? 'A reunião precisa de um serviço cadastrado.'
        : item && !options.length
          ? isSoloMeeting
            ? 'Configure seus horários em Configurações para agendar reuniões.'
            : 'Vincule pelo menos um profissional ao serviço no catálogo.'
          : '';
      window.pazoUI?.refresh();
    }
    renderProfessionals(preferredClosers);
  } catch (error) {
    if (service.isConnected && ruleWorkspace() === activeWorkspace)
      hint.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}
