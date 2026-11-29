import type { RuleDetail } from '../../rules/contract';

export const objectiveForm = document.getElementById('ruleObjectiveForm') as HTMLFormElement;
export const detailsForm = document.getElementById('ruleDetailsForm') as HTMLFormElement;
export const save = document.getElementById('saveRule') as HTMLButtonElement;
export const remove = document.getElementById('deleteRule') as HTMLButtonElement;
export const tabs = Array.from(
  detailsForm?.querySelectorAll('[role="tab"]') ?? [],
) as unknown as HTMLElement[];
const heading = document.getElementById('ruleEditorHeading');
const failure = document.getElementById('ruleEditorError');

export function showSection(id: string) {
  for (const tab of tabs) {
    const panelId = tab.getAttribute('aria-controls');
    const selected = panelId === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(panelId).hidden = !selected;
  }
}

export function showError(message: string) {
  failure.textContent = message;
  failure.hidden = !message;
  if (message) failure.focus();
}

export function showStep(step: 1 | 2, existing: Pick<RuleDetail, 'name'> | undefined) {
  objectiveForm.hidden = step !== 1;
  detailsForm.hidden = step !== 2;
  const progress = document.getElementById('ruleStep');
  progress.hidden = Boolean(existing);
  progress.textContent = 'Passo ' + step + ' de 2';
  heading.textContent =
    step === 1
      ? existing
        ? 'Alterar objetivo'
        : 'Escolha o objetivo da regra'
      : existing?.name || 'Configure a regra';
  remove.hidden = !existing || step !== 2;
  document.getElementById('cancelRuleObjective').textContent = existing ? 'Voltar' : 'Cancelar';
  document.getElementById('continueRuleObjective').textContent = existing
    ? 'Aplicar objetivo'
    : 'Continuar';
  document.getElementById('ruleBack').hidden = Boolean(existing);
  document.getElementById('changeRuleObjective').hidden = !existing;
  save.textContent = existing ? 'Salvar alterações' : 'Criar regra';
  window.syncAdaptiveTeamCopy?.();
  if (step === 2) showSection('ruleConfig');
  showError('');
  heading.scrollIntoView({ block: 'start' });
  heading.focus();
}
