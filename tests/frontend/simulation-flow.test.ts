import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';

test('Simulador reinicia ao trocar canal e mantém o anexo para retentar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/simulation.js']);
  const field = (id: string) => window.document.getElementById(id) as any;
  const calls: Array<{
    body: {
      channel: string;
      requestId: string;
      message: string;
      history: unknown[];
    };
    file?: File;
    resolve: (response: unknown) => void;
  }> = [];
  try {
    window.fetch = ((path: string, init: RequestInit) => {
      assert.equal(path, '/api/attendance/simulation');
      const data = init.body as FormData;
      const body = JSON.parse(typeof init.body === 'string' ? init.body : String(data.get('data')));
      return new Promise((resolve) =>
        calls.push({
          body,
          file: typeof init.body === 'string' ? undefined : (data.get('file') as File),
          resolve,
        }),
      );
    }) as any;
    const channels = {
      whatsapp: { can_simulate: true, rule: { id: 'wa', name: 'WhatsApp', updated_at: '1' } },
      instagram: { can_simulate: true, rule: { id: 'ig', name: 'Instagram', updated_at: '1' } },
    };
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { channels };
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
      { id: 'wa', name: 'WhatsApp', updated_at: '1' },
      { id: 'ig', name: 'Instagram', updated_at: '1' },
    ]);
    field('simulationRuleSelect').value = 'wa';
    field('simulationRuleSelect').dispatchEvent(new window.Event('change'));
    const choose = (channel: 'whatsapp' | 'instagram') => {
      field('simulationChannel').value = channel;
      field('simulationChannel').dispatchEvent(new window.Event('change'));
    };
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const send = (text: string) => {
      field('simulationInput').value = text;
      field('simulationInput').dispatchEvent(new window.Event('input', { bubbles: true }));
      field('simulationForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    };
    const respond = async (index: number, data: unknown, status = 200) => {
      calls[index].resolve(window.Response.json(data, { status }));
      await tick();
    };
    choose('whatsapp');
    send('Mensagem WA');
    assert.equal(calls[0].body.channel, 'whatsapp');
    choose('instagram');
    send('Mensagem IG');
    await respond(0, { reply: 'Resposta WA' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta WA/);
    await respond(1, { reply: 'Resposta IG' });
    assert.match(field('simulationMessages').textContent, /Resposta IG/);
    choose('whatsapp');
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta WA/);
    send('Mensagem que será descartada');
    assert.deepEqual(calls[2].body.history, []);
    field('simulationReset').click();
    await respond(2, { reply: 'Resposta atrasada' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta atrasada|Resposta WA/);
    choose('instagram');
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta IG/);

    const input = field('simulationFile');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new window.File(['Conteúdo'], 'instruções.txt', { type: 'text/plain' })],
    });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(field('simulationAttachment').textContent, /instruções.txt/);
    send('Veja o documento');
    assert.equal(calls[3].file?.name, 'instruções.txt');
    await respond(3, { error: 'Falha temporária' }, 502);
    assert.equal(field('simulationRetry').hidden, false);
    field('simulationRetry').click();
    assert.equal(calls[4].body.requestId, calls[3].body.requestId);
    await respond(4, { reply: 'Documento lido' });
    assert.match(field('simulationMessages').textContent, /Documento lido/);

    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: class {} });
    Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, value: class {} });
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new DOMException('Permissão negada', 'NotAllowedError');
        },
      },
    });
    field('simulationRecord').click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('simulationNotice').textContent, /microfone.*permissão/);
    assert.equal(field('simulationAttach').disabled, false);

    let stoppedTracks = 0;
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => {
                stoppedTracks++;
              },
            },
          ],
        }),
      },
    });
    Object.defineProperty(window, 'MediaRecorder', {
      configurable: true,
      value: class {
        state = 'inactive';
        mimeType = 'audio/webm';
        ondataavailable?: (event: { data: Blob }) => void;
        onstop?: () => void;
        start() {
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          this.ondataavailable?.({ data: new window.Blob(['áudio de teste']) as unknown as Blob });
          this.onstop?.();
        }
      },
    });
    Object.defineProperty(window, 'OfflineAudioContext', {
      configurable: true,
      value: class {
        length = 3200;
        async decodeAudioData() {
          return {
            length: 1600,
            numberOfChannels: 1,
            getChannelData: () => new Float32Array(1600),
          };
        }
      },
    });
    field('simulationRecord').click();
    await tick();
    assert.equal(field('simulationRecord').getAttribute('aria-label'), 'Concluir gravação');
    field('simulationRecord').click();
    await tick();
    assert.ok(stoppedTracks);
    assert.ok(field('simulationAttachment').querySelector('audio'));
    send('');
    assert.equal(calls[5].file?.type, 'audio/wav');
    await respond(5, { reply: 'Áudio recebido', transcript: 'Oi, quero ajuda' });
    assert.match(field('simulationMessages').textContent, /Oi, quero ajuda/);
    assert.ok(field('simulationMessages').querySelector('[data-chat-action="play"]'));
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
      { id: 'wa', name: 'WhatsApp', updated_at: '2' },
      { id: 'ig', name: 'Instagram', updated_at: '1' },
    ]);
    assert.doesNotMatch(field('simulationMessages').textContent, /Áudio recebido|Resposta IG/);
  } finally {
    await window.happyDOM.close();
  }
});

test('paleta adaptável acompanha o canal em Ativação e no Simulador mantendo outras páginas neutras', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'ws_a'), [
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'ws_a',
    });
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'ws_a',
      canManageWorkspace: true,
    };
    const doc = window.document;

    panelModule(window, 'core/router').selectNavigationTab('atendimento');
    assert.equal(doc.body.dataset.channel, 'whatsapp');

    doc.getElementById('instagramAttendanceTab')!.click();
    assert.equal(doc.body.dataset.channel, 'instagram');

    const simChannel = doc.getElementById('simulationChannel') as HTMLSelectElement;
    simChannel.value = 'instagram';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'instagram');

    simChannel.value = 'whatsapp';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'whatsapp');

    panelModule(window, 'core/router').selectNavigationTab('workspace-settings');
    assert.equal(doc.body.dataset.channel, undefined);
  } finally {
    await window.happyDOM.close();
  }
});
