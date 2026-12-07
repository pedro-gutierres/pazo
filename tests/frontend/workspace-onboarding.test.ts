import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { classifyBusinessDescription } from '../../src/account/workspace-contract';
import { WorkspaceDialog } from '../../src/client/core/workspace-dialog-view';
import { BusinessToolsSection } from '../../src/client/business/business-tools-section';
import { preactDom } from '../helpers/preact-dom';

test('Classificador de descrição sugere tipo e nicho corretos para cada segmento', () => {
  assert.deepEqual(
    [
      classifyBusinessDescription('Tenho uma barbearia no centro').vertical,
      classifyBusinessDescription('Tenho uma barbearia no centro').niche_template,
    ],
    ['agenda', 'barbershop'],
  );
  assert.deepEqual(
    [
      classifyBusinessDescription('Sou corretor de imóveis de alto padrão').vertical,
      classifyBusinessDescription('Sou corretor de imóveis de alto padrão').niche_template,
    ],
    ['consultive', 'real_estate'],
  );
  assert.deepEqual(
    [
      classifyBusinessDescription('Vendo roupas femininas no Instagram').vertical,
      classifyBusinessDescription('Vendo roupas femininas no Instagram').niche_template,
    ],
    ['store', 'clothing_store'],
  );
  assert.deepEqual(
    [
      classifyBusinessDescription('Clínica odontológica e implantes').vertical,
      classifyBusinessDescription('Clínica odontológica e implantes').niche_template,
    ],
    ['agenda', 'health_clinic'],
  );
});

test('Janela de novo negócio sugere nicho pela frase, permite trocar com Não é isso e pergunta sozinho/equipe', () => {
  const dom = preactDom();
  try {
    let state = {
      open: true,
      name: '',
      description: '',
      vertical: 'agenda' as const,
      nicheTemplate: null as string | null,
      suggestionLabel: 'Agenda',
      pickingManual: false,
      teamChoice: 'solo' as const,
      suggesting: false,
      error: '',
      planUrl: '',
      pending: false,
    };
    const events: unknown[][] = [];
    const draw = () =>
      render(
        h(WorkspaceDialog, {
          state,
          close: () => events.push(['close']),
          changeName: (name) => {
            state = { ...state, name };
            draw();
          },
          changeDescription: (description) => {
            const guess = classifyBusinessDescription(description);
            state = {
              ...state,
              description,
              vertical: guess.vertical as 'agenda',
              nicheTemplate: guess.niche_template,
              suggestionLabel: guess.label,
            };
            draw();
          },
          suggest: () => events.push(['suggest']),
          toggleManualPicker: () => {
            state = { ...state, pickingManual: !state.pickingManual };
            draw();
          },
          selectVertical: (vertical, nicheTemplate) => {
            events.push(['selectVertical', vertical, nicheTemplate]);
            state = { ...state, vertical: vertical as 'agenda', nicheTemplate };
            draw();
          },
          changeTeamChoice: (teamChoice) => {
            state = { ...state, teamChoice: teamChoice as 'solo' };
            draw();
          },
          submit: () => events.push(['submit']),
        }),
        dom.container,
      );
    draw();

    const desc = dom.document.getElementById('newWorkspaceDescription') as HTMLInputElement;
    desc.value = 'Barbearia tradicional';
    desc.dispatchEvent(new dom.window.Event('input'));
    assert.match(
      dom.document.getElementById('workspaceVerticalSuggestion')!.textContent!,
      /Montamos o Pazo para Barbearia/,
    );
    assert.ok(dom.document.getElementById('workspaceSoloOrTeam'));

    dom.document.getElementById('btnChangeWorkspaceVertical')!.click();
    assert.ok(dom.document.getElementById('workspaceManualVerticalPicker'));
    const select = dom.document.querySelector<HTMLSelectElement>('select[name="vertical"]')!;
    select.value = 'store';
    select.dispatchEvent(new dom.window.Event('change'));
    assert.deepEqual(events[0], ['selectVertical', 'store', null]);
  } finally {
    dom.cleanup();
  }
});

test('Mais ferramentas liga/desliga ferramentas, troca tipo principal e expõe Zona de perigo', async () => {
  const dom = preactDom();
  try {
    const calls: unknown[][] = [];
    render(
      h(BusinessToolsSection, {
        vertical: 'agenda',
        nicheTemplate: 'barbershop',
        addons: ['crm'],
        busy: false,
        onToggleAddon: (addon, enabled) => calls.push(['addon', addon, enabled]),
        onChangeVertical: (vertical, niche) => calls.push(['vertical', vertical, niche]),
        onOpenAttendance: () => calls.push(['attendance']),
        onOpenConnections: () => calls.push(['connections']),
      }),
      dom.container,
    );

    assert.ok(dom.document.querySelector('[data-tool-card="crm"]'));
    assert.ok(dom.document.querySelector('[data-tool-card="followup"]'));
    assert.ok(dom.document.querySelector('[data-tool-card="tracking"]'));

    dom.document.getElementById('btnToggleTool-followup')!.click();
    dom.document.getElementById('btnToggleTool-crm')!.click();

    dom.document.getElementById('btnChangeBusinessVertical')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const select = dom.document.getElementById('selectBusinessVertical') as HTMLSelectElement;
    select.value = 'store';
    select.dispatchEvent(new dom.window.Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    dom.document.getElementById('btnConfirmBusinessVertical')!.click();

    dom.document.getElementById('btnDangerPauseAi')!.click();
    dom.document.getElementById('btnDangerConnections')!.click();

    assert.deepEqual(calls, [
      ['addon', 'followup', true],
      ['addon', 'crm', false],
      ['vertical', 'store', null],
      ['attendance'],
      ['connections'],
    ]);
  } finally {
    dom.cleanup();
  }
});
