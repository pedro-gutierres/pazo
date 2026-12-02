import { renderHtml, html } from '../html';
import { trainingOptions, renderTrainingSchedule, renderTrainingChecks } from './schedule';
import { getSelect, getInput, byId, getTrimmedValue } from '../dom';
import { controlClass } from '../components';

// Campos gerados dentro da página de Configurações, já no visual novo.
const subField = 'flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-pz-muted';
const textControl = controlClass + ' h-11';

export function loadStructuredTraining(config) {
  const el = (id: string) =>
    document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
  const parkEl = el('cfgParking');
  if (parkEl) parkEl.value = config.parking || '';
  const delayEl = el('cfgDelayTolerance');
  if (delayEl) {
    renderHtml(
      delayEl,
      trainingOptions(
        [
          'Tolerância de 10 minutos',
          'Tolerância de 15 minutos',
          'Tolerância de 20 minutos',
          'Tolerância de 30 minutos',
          'Sem tolerância para atrasos (sujeito a reagendamento)',
        ],
        config.delay_tolerance || '',
      ),
    );
    delayEl.value = config.delay_tolerance || '';
  }
  renderTrainingSchedule(config);
  const councilEl = document.getElementById('trainingCouncil');
  if (councilEl) {
    const cro = config.doctor_cro || '',
      match = cro.match(/^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/);
    renderHtml(
      councilEl,
      html`<div class="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3 sm:grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1.2fr)]">
          <label class="${subField}"
            >Conselho<select id="trainingCouncilType">
              ${trainingOptions(
                ['CRO', 'CRM', 'CRBM', 'COREN', 'COFFITO'],
                match?.[1] || '',
                'Não informar',
              )}
            </select></label
          ><label class="${subField}"
            >UF<select id="trainingCouncilState">
              ${trainingOptions(
                'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(
                  ' ',
                ),
                match?.[2] || 'SP',
              )}
            </select></label
          ><label class="${subField} col-span-2 sm:col-span-1"
            >Número<input
              id="trainingCouncilNumber"
              maxlength="30"
              value="${match?.[3] || ''}"
              class="${textControl}"
          /></label>
        </div>
        <p id="unstructuredCouncil" class="m-0 text-[13px] font-normal text-pz-muted empty:hidden"></p>`,
    );
    document.getElementById('trainingCouncilType').value = match?.[1] || '';
    document.getElementById('trainingCouncilState').value = match?.[2] || 'SP';
    const cfgDocCro = document.getElementById('cfgDoctorCro') as HTMLInputElement | null;
    if (cfgDocCro) cfgDocCro.value = cro;
    if (cro && !match)
      document.getElementById('unstructuredCouncil').textContent =
        'Registro anterior preservado: ' + cro;
    const syncCouncil = () => {
      const councilTypeEl = getSelect('trainingCouncilType');
      const councilStateEl = getSelect('trainingCouncilState');
      const councilNumberEl = getInput('trainingCouncilNumber');
      const type = councilTypeEl?.value || '';
      const uf = councilStateEl?.value || '';
      const num = (councilNumberEl?.value || '').trim();
      if (cfgDocCro) cfgDocCro.value = type && uf && num ? type + '-' + uf + ' ' + num : '';
      const unstructured = byId('unstructuredCouncil');
      if (unstructured) unstructured.textContent = '';
      if (councilStateEl) {
        councilStateEl.disabled = !type;
        if (councilStateEl.parentElement) councilStateEl.parentElement.hidden = !type;
      }
      if (councilNumberEl) {
        councilNumberEl.disabled = !type;
        if (councilNumberEl.parentElement) councilNumberEl.parentElement.hidden = !type;
      }
      window.pazoUI?.refresh();
    };
    councilEl.oninput = syncCouncil;
    councilEl.onchange = syncCouncil;
    document.getElementById('trainingCouncilState').parentElement.hidden = !match;
    document.getElementById('trainingCouncilNumber').parentElement.hidden = !match;
    document.getElementById('trainingCouncilState').disabled = !match;
    document.getElementById('trainingCouncilNumber').disabled = !match;
  }
  const insuranceEl = document.getElementById('trainingInsurance');
  if (insuranceEl) {
    const insuranceOptions = [
      'Atendimento exclusivamente particular',
      'Particular com emissão de recibo/nota para reembolso',
      'Atendemos planos e convênios',
    ];
    const insurance = config.insurance || '',
      mode = insuranceOptions.find((v) => insurance.startsWith(v)) || insurance;
    renderHtml(
      insuranceEl,
      html`<label class="${subField}"
          >Modalidade<select id="trainingInsuranceMode">
            ${trainingOptions(insuranceOptions, mode)}
          </select></label
        ><label id="trainingInsuranceNamesLabel" class="${subField}"
          >Nomes dos convênios<input
            id="trainingInsuranceNames"
            maxlength="500"
            class="${textControl}"
            value="${
              insurance.startsWith(insuranceOptions[2] + ': ')
                ? insurance.slice(insuranceOptions[2].length + 2)
                : ''
            }"
        /></label>`,
    );
    document.getElementById('trainingInsuranceMode').value = mode;
    const syncInsurance = () => {
      const selectedMode = getSelect('trainingInsuranceMode')?.value || '';
      const namesLabel = byId('trainingInsuranceNamesLabel');
      if (namesLabel) namesLabel.hidden = selectedMode !== insuranceOptions[2];
      const cfgIns = getInput('cfgInsurance');
      const insuranceNames = getTrimmedValue('trainingInsuranceNames');
      if (cfgIns)
        cfgIns.value =
          selectedMode +
          (selectedMode === insuranceOptions[2] && insuranceNames ? ': ' + insuranceNames : '');
    };
    insuranceEl.onchange = syncInsurance;
    insuranceEl.oninput = syncInsurance;
    syncInsurance();
  }
  if (document.getElementById('trainingParking')) {
    renderTrainingChecks(
      'trainingParking',
      [
        'Estacionamento próprio gratuito',
        'Estacionamento conveniado',
        'Serviço de Valet / Manobrista',
        'Fácil estacionamento no local',
        'Próximo a metrô / transporte público',
        'Acessibilidade para mobilidade reduzida',
      ],
      config.parking,
      'cfgParking',
    );
  }
  window.pazoUI?.refresh();
}
