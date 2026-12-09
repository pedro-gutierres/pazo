// Relógio da agenda: os horários são guardados como `AAAA-MM-DD HH:MM` no fuso do negócio.

/** O minuto local da agenda (America/Sao_Paulo) de um instante. */
export function agendaLocalMinute(timestamp: number) {
  const fields = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const local = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return `${local.year}-${local.month}-${local.day} ${local.hour}:${local.minute}`;
}
