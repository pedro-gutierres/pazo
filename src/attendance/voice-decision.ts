/**
 * Decide de forma determinística se uma resposta será enviada em áudio com base
 * em uma semente estável (ex.: `replyKey(job)`) e na porcentagem configurada (0..100).
 *
 * Usa SHA-256 sobre a semente para garantir reprodutibilidade em retries do mesmo job
 * e distribuição uniforme entre mensagens distintas.
 */
export async function shouldUseVoiceReply(seed: string, percentage: number): Promise<boolean> {
  if (!Number.isFinite(percentage) || percentage <= 0) return false;
  if (percentage >= 100) return true;

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  const bytes = new Uint8Array(digest);
  const value = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const bucket = (value / 0x100000000) * 100;
  return bucket < percentage;
}
