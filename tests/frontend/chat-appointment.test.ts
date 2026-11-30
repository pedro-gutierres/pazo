import assert from 'node:assert/strict';
import { build } from 'esbuild';
import test from 'node:test';
import { Window } from 'happy-dom';

test('O chat identifica interesses pelos itens ativos do catálogo do workspace', async () => {
  const { outputFiles } = await build({
    entryPoints: ['src/client/chat/appointment.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'PazoChatAppointment',
    platform: 'browser',
    write: false,
  });
  const window = new Window({
    url: 'https://unit.invalid',
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });

  try {
    window.document.body.innerHTML = '<div id="sideProcedureDetected"></div>';
    window.eval('window.pazoState = {}');
    window.pazoState.currentConfig = {
      clinic_name: 'Espaço de teste',
      procedure_items: [
        { name: 'Terapia Manual', checked: true },
        { name: 'Café com Leite', checked: true },
        { name: 'Clareamento', checked: false },
        { name: '   ', checked: true },
      ],
    };
    const api = window.eval(`${outputFiles[0].text}\nPazoChatAppointment`) as {
      detectProcedureFromChat: (messages: { body: string }[]) => void;
    };
    api.detectProcedureFromChat([
      { body: 'Quero TERAPIA MANUAL e café com leite.' },
      { body: 'Também pensei em clareamento.' },
    ]);

    const detected = window.document.getElementById('sideProcedureDetected')!;
    assert.deepEqual(
      [...detected.querySelectorAll('span')].map((badge) => badge.textContent),
      ['Terapia Manual', 'Café com Leite'],
    );

    window.pazoState.currentConfig.procedure_items = [];
    api.detectProcedureFromChat([{ body: 'Tenho interesse em botox.' }]);
    assert.equal(detected.textContent, 'Nenhum interesse identificado ainda.');
  } finally {
    await window.happyDOM.close();
  }
});
