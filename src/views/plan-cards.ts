import { PLANS, type PlanOffer } from '../billing/plans';
import { escapeHtml } from '../shared/http';
import { pz } from './inbox/pz-classes';

/** Recursos de um plano, em frases curtas; compartilhado com os cartões do painel. */
export function planFeatures(tier: string, plan: PlanOffer | (typeof PLANS)[keyof typeof PLANS]) {
  return [
    plan.workspaces === null
      ? 'Negócios ilimitados'
      : `Até ${plan.workspaces} ${plan.workspaces === 1 ? 'workspace ativo' : 'workspaces ativos'}`,
    plan.responses === null
      ? 'Respostas automáticas com IA ilimitadas'
      : `${tier === 'free' ? 'Até ' : ''}${plan.responses.toLocaleString('pt-BR')} respostas automáticas com IA/mês`,
    plan.transcription === null
      ? 'Transcrição de áudio ilimitada'
      : `Transcrição de até ${plan.transcription === 3600 ? '1 hora' : (plan.transcription / 60).toLocaleString('pt-BR') + ' minutos'} de áudio/mês`,
    plan.images === null
      ? 'Análise de imagens ilimitada'
      : `Análise de até ${plan.images} imagens/mês`,
    'Agenda com profissionais ilimitados',
    plan.voice === 0
      ? 'Respostas somente em texto'
      : plan.voice === null
        ? 'Envio de áudio com IA ilimitado'
        : `Envio de até ${plan.voice / 60} minutos de áudio com IA/mês`,
  ];
}

const card =
  'flex flex-col gap-4 rounded-2xl border border-pz-line bg-pz-panel p-6 sm:p-7 data-[featured]:border-2 data-[featured]:border-pz-ink';
const button = (featured: boolean) =>
  `${featured ? pz.primary : pz.secondary} mt-auto min-h-11 w-full`;

export function planCards(offers: Record<string, PlanOffer> | typeof PLANS = PLANS) {
  return `<div class="grid gap-4 md:grid-cols-3">${Object.entries(offers)
    .map(([tier, plan]) => {
      const name = escapeHtml(plan.name),
        id = escapeHtml(tier);
      const annual = Number((plan.yearly / 1200).toFixed(2));
      const features = planFeatures(tier, plan);
      const featured = tier === 'pro';
      return `<article class="${card}"${featured ? ' data-featured' : ''} data-plan="${id}" aria-labelledby="plan-${id}">
      <div class="flex items-center justify-between gap-2"><h3 id="plan-${id}" class="m-0 text-base font-semibold">Plano ${name}</h3><span id="plan-${id}-badge" class="hidden rounded bg-pz-soft px-2 py-0.5 text-xs font-medium">Plano atual</span></div>
      ${
        tier === 'free'
          ? '<p class="m-0 text-[36px] font-semibold leading-none tracking-tight">Grátis</p><p class="m-0 text-[13px] text-pz-muted">Sem cobrança.</p>'
          : `
        <p class="m-0 text-[36px] font-semibold leading-none tracking-tight">R$ ${annual.toLocaleString('pt-BR')} <span class="text-[13px] font-normal tracking-normal text-pz-muted">/ mês no anual</span></p>
        <p class="m-0 text-[13px] leading-relaxed text-pz-muted [&_strong]:text-pz-ink"><strong>R$ ${(plan.yearly / 100).toLocaleString('pt-BR')} por ano</strong><br>ou R$ ${plan.monthly / 100}/mês no mensal</p>`
      }
      <ul class="m-0 flex list-none flex-col gap-2.5 border-t border-pz-line p-0 pt-4 text-[13px] [&_li]:flex [&_li]:gap-2 [&_li]:before:content-['✓']">${features.map((feature) => `<li>${feature}</li>`).join('')}</ul>
      <a href="/register" class="${button(featured)}">${tier === 'free' ? 'Começar com Free' : `Escolher plano ${name}`}</a>
    </article>`;
    })
    .join('')}</div>`;
}
