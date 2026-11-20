import { escapeHtml } from '../http';
import type { Metrics, Period } from '../repositories/agency';

type Breakdown = { label: string; total: number }[];
export type ReportSections = { revenue: boolean; agenda: boolean; campaigns: boolean; funnel: boolean; branding: boolean };
export type ReportBrand = { agency_name: string | null; accent_color: string | null; logo_r2_key: string | null };

const integer = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const percentage = new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
const date = new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo'});

export function renderAgencyReport(
  title: string, period: Period, metrics: Metrics, sections: ReportSections,
  breakdowns: { campaigns: Breakdown; funnel: Breakdown; losses: Breakdown },
  branding?: ReportBrand | null, logo?: string,
) {
  const accent = branding?.accent_color && /^#[0-9a-f]{6}$/i.test(branding.accent_color) ? branding.accent_color : '#4f46e5';
  const card = (label: string,value: number | string) =>
    `<div class="card"><dt>${label}</dt><dd>${typeof value==='number' ? integer.format(value) : value}</dd></div>`;
  const detail = (label: string, items: Breakdown) => `<section><h2>${label}</h2><dl class="detail">${items.length
    ? items.map(item => `<div><dt>${escapeHtml(item.label)}</dt><dd>${integer.format(item.total)}</dd></div>`).join('')
    : '<div><dt>Sem registros no período</dt></div>'}</dl></section>`;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root{--accent:${accent};--line:#a0a3b1;color:#171a26;background:#f6f7fb;font-family:system-ui,sans-serif}
  *{box-sizing:border-box}body{margin:0}main{max-width:56rem;margin:auto;padding:clamp(1rem,5vw,3rem)}
  header{border-top:5px solid var(--accent);border-radius:12px 12px 0 0;background:#fff;padding:1.5rem}
  .brand{display:flex;align-items:center;gap:.75rem;font-weight:650}.brand img{max-width:9rem;max-height:3rem;object-fit:contain}
  h1{font-size:clamp(1.6rem,4vw,2.4rem);margin:1rem 0 .25rem}h2{font-size:1.125rem;margin:0 0 .8rem}
  p{color:#41465b;margin:.25rem 0}dl,dd{margin:0}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.75rem;margin:1.25rem 0}
  .card,section{background:#fff;border:1px solid var(--line);border-radius:12px;padding:1rem}
  .card dd{font-weight:750;font-size:1.65rem;margin-top:.25rem}.detail div{display:flex;justify-content:space-between;padding:.45rem 0;gap:1rem}
  .detail div+div{border-top:1px solid var(--line)}section{margin:.75rem 0}
  @media print{:root,header,.card,section{background:#fff;color:#000}main{max-width:none;padding:0}.card,section{break-inside:avoid}header{padding:.75rem 0}.cards{grid-template-columns:repeat(3,1fr)}}
</style></head><body><main>
<header>${branding ? `<div class="brand">${logo ? `<img src="${escapeHtml(logo)}" alt="Logo da agência">` : ''}
${branding.agency_name ? `<span>${escapeHtml(branding.agency_name)}</span>` : ''}</div>` : ''}
<h1>${escapeHtml(title)}</h1>
<p>${date.format(new Date(period.start))} a ${date.format(new Date(Date.parse(period.end)-1))}</p></header>
<dl class="cards">
${card('Leads recebidos',metrics.leads)}
${card('Respostas de IA contabilizadas',metrics.responses)}
${sections.agenda ? card('Agendamentos criados',metrics.appointments)+card('Confirmações',metrics.confirmed) : ''}
${sections.revenue ? card('Vendas registradas',metrics.sales)+card('Receita registrada',money.format(metrics.revenue_cents/100))
  +card('Taxa de conversão dos leads',metrics.leads ? percentage.format(metrics.converted_leads/metrics.leads) : '—') : ''}
</dl>
${detailsForOrigin()}
${sections.campaigns ? detail('Principais campanhas',breakdowns.campaigns) : ''}
${sections.funnel ? detail('Funil atual dos leads do período',breakdowns.funnel)+detail('Motivos de perda',breakdowns.losses) : ''}
</main></body></html>`;

  function detailsForOrigin() {
    return detail('Origem dos leads', [
      {label:'Click-to-WhatsApp',total:metrics.paid}, {label:'Por regra de origem',total:metrics.rule},
      {label:'Orgânico identificado',total:metrics.organic}, {label:'Sem atribuição',total:metrics.unattributed},
    ]);
  }
}
