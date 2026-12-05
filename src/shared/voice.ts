import type { Env } from './types';
import { audioSeconds } from './audio-duration';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

/** Sintetiza áudio MP3 via ElevenLabs e mede a duração em segundos (sem controle de cota). */
export async function synthesizeVoice(
  env: Pick<Env, 'ELEVENLABS_API_KEY' | 'ELEVENLABS_VOICE_ID' | 'ELEVENLABS_MODEL_ID'>,
  text: string,
  selectedVoiceId?: string,
): Promise<{ bytes: Uint8Array; seconds: number; mime: 'audio/mpeg' } | null> {
  const { ELEVENLABS_API_KEY } = env;
  if (!ELEVENLABS_API_KEY) return null;

  const voiceId = selectedVoiceId || env.ELEVENLABS_VOICE_ID;
  if (!voiceId) return null;
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'xi-api-key': ELEVENLABS_API_KEY,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        text: text.replace(/[*_~`]/g, ''),
        model_id: env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5',
      }),
    },
  );
  if (!response.ok || !response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_AUDIO_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const seconds = audioSeconds(bytes.buffer, 'audio/mpeg');
  if (seconds === null) return null;
  return { bytes, seconds, mime: 'audio/mpeg' };
}
