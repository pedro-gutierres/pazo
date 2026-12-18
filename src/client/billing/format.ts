import type { PlanMetric } from '../../billing/billing-contract';

export const planDate = (value: string | number | Date) =>
  new Date(value).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }) + ' (Brasília)';
const NEARBY_DAYS = 300;

/** Dia por extenso; o ano só aparece quando a data está longe e poderia confundir. */
export const planDay = (value: string | number | Date, now = Date.now()) => {
  const date = new Date(value);
  const far = Math.abs(date.getTime() - now) > NEARBY_DAYS * 86_400_000;
  return date.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: 'numeric',
    month: 'long',
    ...(far ? { year: 'numeric' } : {}),
  });
};
/** Preço cheio, sem centavos quando eles são zero. */
export const planPrice = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: cents % 100 ? 2 : 0,
  });
export const planMoney = (value: number) =>
  (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const quotaLabels: Record<PlanMetric, string> = {
  responses: 'Respostas com IA',
  transcription: 'Áudios ouvidos',
  images: 'Imagens analisadas',
  voice: 'Áudios enviados',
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

export const planMetrics = Object.entries(quotaLabels) as Array<[PlanMetric, string]>;
