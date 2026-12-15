import { SIMULATION_AUDIO_SECONDS } from '../../attendance/simulation/simulation-contract';

const sampleRate = 16_000;

async function toWav(recorded: Blob) {
  const context = new OfflineAudioContext(1, sampleRate * SIMULATION_AUDIO_SECONDS, sampleRate);
  const decoded = await context.decodeAudioData(await recorded.arrayBuffer());
  const samples = Math.min(decoded.length, context.length);
  if (!samples) throw new Error('A gravação está vazia.');
  const bytes = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(bytes);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples * 2, true);
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) =>
    decoded.getChannelData(index),
  );
  for (let i = 0; i < samples; i++) {
    const average = channels.reduce((sum, channel) => sum + (channel[i] ?? 0), 0) / channels.length;
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, average)) * 32767), true);
  }
  return new File([bytes], 'Gravação.wav', { type: 'audio/wav' });
}

export async function startSimulationRecording(signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const releaseMic = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  if (signal.aborted) {
    releaseMic();
    throw signal.reason;
  }
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 });
    recorder.start();
  } catch (error) {
    releaseMic();
    throw error;
  }

  const chunks: Blob[] = [];
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop();
    releaseMic();
  };
  const timer = window.setTimeout(stop, SIMULATION_AUDIO_SECONDS * 1000);
  const done = new Promise<File | null>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      releaseMic();
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      cleanup();
      if (signal.aborted) resolve(null);
      else toWav(new Blob(chunks, { type: recorder.mimeType })).then(resolve, reject);
    };
    recorder.onerror = () => {
      stop();
      cleanup();
      reject(new Error('Não foi possível gravar o áudio.'));
    };
    signal.addEventListener('abort', stop, { once: true });
  });
  return { stop, done };
}
