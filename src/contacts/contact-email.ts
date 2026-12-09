// E-mail do cliente: só vale o que o próprio cliente escreveu e tem formato de e-mail. O Pazo
// nunca inventa um e-mail; o que não passa aqui é pedido de novo.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 254;

export function normalizeContactEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw
    .trim()
    .replace(/^mailto:/i, "")
    .toLowerCase();
  if (!email || email.length > EMAIL_MAX || !EMAIL_SHAPE.test(email))
    return null;
  return email;
}
