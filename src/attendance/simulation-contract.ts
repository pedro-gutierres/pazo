// Contratos e regras puras de anexos do simulador de atendimento (painel e Worker).
// Não importe dependências do Worker.

export type SimulationAction = 'handoff' | 'schedule' | 'confirm';

export const SIMULATION_AUDIO_SECONDS = 120;
export const SIMULATION_ATTACHMENT_ACCEPT = '.jpg,.jpeg,.png,.wav,.mp3,.m4a,.ogg,.opus,.pdf,.txt';

const formats = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'application/pdf': 'pdf',
  'text/plain': 'text',
  'audio/wav': 'audio',
  'audio/x-wav': 'audio',
  'audio/wave': 'audio',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/x-m4a': 'audio',
  'audio/ogg': 'audio',
  'application/ogg': 'audio',
} as const;

const extensions: Record<string, keyof typeof formats> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
  txt: 'text/plain',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};

export const SIMULATION_MEDIA_LIMIT = {
  image: 5 * 1024 ** 2,
  pdf: 5 * 1024 ** 2,
  text: 32 * 1024,
  audio: 10 * 1024 ** 2,
};

export const SIMULATION_MEDIA_HINT =
  'Use JPEG, PNG ou PDF de até 5 MB, TXT de até 32 KB ou áudio WAV, MP3, M4A ou OGG/Opus de até 2 minutos e 10 MB.';

export function simulationFileType(file: Pick<File, 'name' | 'type'>) {
  const declared = (file.type.split(';', 1)[0] ?? '').trim().toLowerCase();
  const mime =
    declared && declared !== 'application/octet-stream'
      ? declared
      : extensions[file.name.split('.').pop()?.toLowerCase() ?? ''];
  if (!mime || !Object.hasOwn(formats, mime)) return null;
  return { mime, kind: formats[mime as keyof typeof formats] };
}
