import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { BusinessToolsSection } from '../../src/client/business/business-tools-section';
import { preactDom } from '../helpers/preact-dom';

test('Mais ferramentas liga/desliga ferramentas, não troca o tipo do negócio e só mostra Arquivar a quem é dono', async () => {
  const dom = preactDom();
  try {
    const calls: unknown[][] = [];
    render(
      h(BusinessToolsSection, {
        addons: ['crm'],
        busy: false,
        onToggleAddon: (addon, enabled) => calls.push(['addon', addon, enabled]),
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

    // O tipo é escolhido na criação e não muda depois.
    assert.equal(dom.document.getElementById('btnChangeBusinessVertical'), null);

    dom.document.getElementById('btnDangerPauseAi')!.click();
    dom.document.getElementById('btnDangerConnections')!.click();

    assert.equal(dom.document.getElementById('btnArchiveBusiness'), null);
    render(
      h(BusinessToolsSection, {
        addons: ['crm'],
        busy: false,
        onToggleAddon: () => {},
        onOpenAttendance: () => {},
        onOpenConnections: () => {},
        onArchive: () => calls.push(['archive']),
      }),
      dom.container,
    );
    dom.document.getElementById('btnArchiveBusiness')!.click();

    assert.deepEqual(calls, [
      ['addon', 'followup', true],
      ['addon', 'crm', false],
      ['attendance'],
      ['connections'],
      ['archive'],
    ]);
  } finally {
    dom.cleanup();
  }
});
