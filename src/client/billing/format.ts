export const planDate = (value: string | number | Date) =>
  new Date(value).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }) + ' (Brasília)';
export const planMoney = (value: number) =>
  (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const quotaLabels: Record<string, string> = {
  responses: 'Respostas com IA',
  transcription: 'Transcrição',
  images: 'Análise de imagens',
  voice: 'Áudio com IA',
};

export function quotaAmount(metric: string, value: number | null) {
  if (value === null) return 'Ilimitado';
  if (metric === 'transcription' || metric === 'voice') {
    const minutes = Math.floor(value / 60),
      seconds = value % 60;
    return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
  }
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}
