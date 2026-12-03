/** "hoje às 14:00", "amanhã às 9:30" ou "12/03 às 16:00", no horário de Brasília. */
export function aiResumeWhen(iso: string, now = Date.now()) {
  const zone = { timeZone: 'America/Sao_Paulo' };
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', zone).format(ms);
  const at = Date.parse(iso);
  const hour = new Intl.DateTimeFormat('pt-BR', {
    ...zone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
  const date = day(at);
  if (date === day(now)) return `hoje às ${hour}`;
  if (date === day(now + 86_400_000)) return `amanhã às ${hour}`;
  if (date === day(now - 86_400_000)) return `ontem às ${hour}`;
  return `${date.slice(8, 10)}/${date.slice(5, 7)} às ${hour}`;
}
