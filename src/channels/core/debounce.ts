const greetings = new Set(['oi', 'olá', 'ola', 'bom dia', 'boa tarde', 'boa noite', 'opa']);

export function adaptiveReplyDelay(text: string, count: number, jitter: number) {
  const greeting = text
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/, '');
  if (count === 1 && greetings.has(greeting)) return 0;
  if (!text.trim()) return 30;
  const questions = (text.match(/\?/g) ?? []).length;
  return Math.min(90, 15 + Math.floor(text.length / 10) + 10 * Math.max(0, questions - 1) + jitter);
}
