/** Mantém a escolha de voz para todos os turnos do mesmo ciclo da conversa. */
export async function shouldUseVoiceReply(
  conversationId: string,
  replyEpoch: number,
  percentage: number,
): Promise<boolean> {
  if (!Number.isFinite(percentage) || percentage <= 0) return false;
  if (percentage >= 100) return true;

  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${conversationId}:${replyEpoch}`),
  );
  const bytes = new Uint8Array(digest);
  const value = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const bucket = (value / 0x100000000) * 100;
  return bucket < percentage;
}
