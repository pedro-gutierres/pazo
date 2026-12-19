import type {
  HomeChart,
  HomeDay,
  HomeNeed,
  HomeNextAppointment,
  HomeOpportunity,
  HomePerson,
  HomePoint,
  HomeStep,
  WorkspaceHome,
} from '../../app/workspace/workspace-home-contract';
import {
  BUSINESS_PRESETS,
  OFFER_PAGE_TABS,
  offerPageVocabulary,
} from '../../shared/business-presets';
import { channelNames } from '../../shared/dashboard-navigation';
import { resolveNichePack } from '../../shared/niche-packs';

// As frases do Início: o servidor manda os dados e aqui eles viram título, conclusão e ação.

const whole = new Intl.NumberFormat('pt-BR');
const reais = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});
const exactReais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Dinheiro sem centavos quando eles são zero. */
export const money = (cents: number) =>
  (cents % 100 ? exactReais : reais).format(cents / 100).replace(/\u00a0/g, ' ');

/** Dinheiro curto, para o eixo do gráfico: "R$ 500", "R$ 1,5 mil". */
export function moneyShort(cents: number) {
  const value = cents / 100;
  const [size, unit] = value >= 1e6 ? [1e6, ' mi'] : value >= 1000 ? [1000, ' mil'] : [1, ''];
  return `R$ ${(value / size).toLocaleString('pt-BR')}${unit}`;
}

const plural = (count: number, one: string, many: string) =>
  `${whole.format(count)} ${count === 1 ? one : many}`;

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const SHORT_WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

const noon = (day: string) => new Date(day + 'T12:00:00Z');
const weekday = (day: string) => WEEKDAYS[noon(day).getUTCDay()]!;
const daysBetween = (from: string, to: string) =>
  Math.round((noon(to).getTime() - noon(from).getTime()) / 86_400_000);

/** Nome curto do dia no eixo; um trecho do mês ("8 a 14") fica como está. */
export function axisLabel(label: string, today: string) {
  if (!/^\d{4}-/.test(label)) return label;
  return label === today ? 'Hoje' : SHORT_WEEKDAYS[noon(label).getUTCDay()]!;
}

/** "14:30" vira "14h30". */
export function hourText(time: string) {
  const [hour, minute] = time.split(':');
  return `${Number(hour)}h${minute === '00' ? '' : minute}`;
}

function whenDay(day: string, today: string) {
  const distance = daysBetween(today, day);
  if (distance === 0) return 'hoje';
  if (distance === 1) return 'amanhã';
  if (distance < 7) return weekday(day);
  return `dia ${Number(day.slice(8))} de ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** Há quanto tempo alguém espera. */
export function ago(since: string | undefined, now = Date.now()) {
  if (!since) return '';
  const minutes = Math.floor((now - Date.parse(since)) / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  if (minutes < 1440) return `há ${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / 1440);
  if (days >= 60) return `há ${Math.floor(days / 30)} meses`;
  return days === 1 ? 'há 1 dia' : `há ${days} dias`;
}

/** Junta em lista falada: "2 novos, 4 em preparo e 3 a caminho". */
function list(parts: string[]) {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts.at(-1)}` : (parts[0] ?? '');
}

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(', ');

export const homePieces = (home: Pick<WorkspaceHome, 'preset_id' | 'niche_template'>) =>
  resolveNichePack(home.preset_id, home.niche_template).home;

const appointmentWords = (home: WorkspaceHome) =>
  homePieces(home).appointment ?? { one: 'horário', many: 'horários', feminine: false };

function nextText(next: HomeNextAppointment, home: WorkspaceHome, withPerson: boolean) {
  const { one, feminine } = appointmentWords(home);
  const when = next.day === home.today ? '' : `${whenDay(next.day, home.today)} `;
  const about = [next.service, withPerson && next.person ? `com ${next.person}` : '']
    .filter(Boolean)
    .join(', ');
  const start = home.preset_id === 'consultive_leads' ? `${one} é` : 'é';
  return `${feminine ? 'A' : 'O'} próxim${feminine ? 'a' : 'o'} ${start} ${next.contact}, ${when}às ${hourText(next.start)}${about ? ` (${about})` : ''}.`;
}

type DayCopy = { title: string; text: string };

export function dayCopy(day: HomeDay, home: WorkspaceHome): DayCopy {
  switch (day.kind) {
    case 'agenda': {
      const words = appointmentWords(home);
      const total = day.appointments.length;
      const open = day.appointments.filter(
        (item) => item.state === 'open' && item.end > day.now,
      ).length;
      const text = day.next
        ? nextText(day.next, home, day.people.length > 1)
        : total
          ? 'Depois disso, nada marcado por enquanto.'
          : 'Nada marcado para os próximos dias.';
      if (total)
        return {
          title: `${plural(total, words.one, words.many)} hoje${open ? `, ${whole.format(open)} sem confirmar` : ''}`,
          text,
        };
      if (day.next?.first)
        return {
          title: `${words.feminine ? 'Sua primeira' : 'Seu primeiro'} ${words.one} é ${whenDay(day.next.day, home.today)}`,
          text: `${day.next.contact}, às ${hourText(day.next.start)}${day.next.service ? ` (${day.next.service})` : ''}.`,
        };
      return { title: 'O dia está livre', text };
    }
    case 'orders_hours': {
      const { stages } = day;
      const open = list(
        [
          stages.new ? plural(stages.new, 'pedido novo', 'pedidos novos') : '',
          stages.preparing ? `${whole.format(stages.preparing)} em preparo` : '',
          stages.ready ? plural(stages.ready, 'pronto', 'prontos') : '',
          stages.out ? `${whole.format(stages.out)} a caminho` : '',
        ].filter(Boolean),
      );
      return {
        title: day.first
          ? 'Seu primeiro pedido chegou'
          : day.count
            ? `${money(day.cents)} em ${plural(day.count, 'pedido', 'pedidos')} hoje`
            : 'Nenhum pedido hoje ainda',
        text: open ? `Agora: ${open}.` : 'Nenhum pedido em aberto agora.',
      };
    }
    case 'sales_week': {
      const orders = day.source === 'orders';
      const sold = `${money(day.cents)} em ${orders ? plural(day.count, 'pedido', 'pedidos') : plural(day.count, 'venda', 'vendas')}`;
      const best = day.days.reduce((top, point) => (point.value > top.value ? point : top));
      const bestText = !best.value
        ? 'Nenhuma venda nos últimos 7 dias.'
        : best.label === home.today
          ? 'É o melhor dia dos últimos 7.'
          : `O melhor dia da semana foi ${weekday(best.label)}, com ${money(best.value)}.`;
      if (day.first)
        return {
          title: 'Sua primeira venda foi hoje',
          text: `${money(day.cents)}${day.to_prepare ? ', para separar' : ''}.`,
        };
      if (day.to_prepare)
        return {
          title: `${plural(day.to_prepare, 'pedido', 'pedidos')} para separar`,
          text: day.count ? `Hoje entraram ${sold}.` : 'Hoje ainda não entrou pedido.',
        };
      return {
        title: day.count
          ? `${sold} hoje`
          : orders
            ? 'Nenhum pedido hoje ainda'
            : 'Nenhuma venda hoje ainda',
        text: bestText,
      };
    }
    case 'quotes': {
      const total = day.waiting + day.sent + day.approved;
      if (!total)
        return {
          title: 'Nenhum orçamento em andamento',
          text: 'Quando alguém pedir um, ele aparece aqui.',
        };
      return {
        title:
          total === day.waiting
            ? `${plural(total, 'orçamento', 'orçamentos')} esperando seu preço`
            : `${plural(total, 'orçamento', 'orçamentos')} em andamento`,
        text: day.approved
          ? `${plural(day.approved, 'já aprovado, de', 'já aprovados, que somam')} ${money(day.approved_cents)}.`
          : 'Nenhum aprovado por enquanto.',
      };
    }
    case 'funnel': {
      const words = appointmentWords(home);
      const today = list(
        [
          day.new_contacts ? plural(day.new_contacts, 'contato novo', 'contatos novos') : '',
          day.visits ? plural(day.visits, words.one, words.many) : '',
        ].filter(Boolean),
      );
      return {
        title: today ? `${today} hoje` : 'Nenhum contato novo hoje',
        text: day.next ? nextText(day.next, home, false) : `Nenhuma ${words.one} marcada ainda.`,
      };
    }
  }
}

export type NeedCopy = { title: string; detail: string; action: string };

export function needCopy(need: HomeNeed): NeedCopy {
  const { count } = need;
  const who = need.who || 'Cliente';
  const waited = ago(need.since);
  switch (need.id) {
    case 'ai_paused':
      return need.tab === 'conexoes'
        ? {
            title: 'A IA está sem canal',
            detail: 'Conecte o WhatsApp ou o Instagram para ela voltar',
            action: 'Conectar',
          }
        : {
            title: 'A IA está pausada',
            detail: 'Você responde todas as conversas',
            action: 'Ligar',
          };
    case 'grave_case':
      return {
        title: need.about || 'Um cliente precisa de você agora',
        detail: join(who, waited),
        action: 'Abrir',
      };
    case 'owner_question':
      return { title: `“${need.about}”`, detail: join(who, waited), action: 'Responder' };
    case 'waiting_conversations':
      return count === 1
        ? { title: `${who} espera você`, detail: waited, action: 'Responder' }
        : {
            title: `${whole.format(count)} conversas esperando você`,
            detail: `A mais antiga ${waited}`,
            action: 'Ver',
          };
    case 'pix_to_check':
      return count === 1
        ? {
            title: need.cents ? `Pix de ${money(need.cents)} para conferir` : '1 Pix para conferir',
            detail: join(need.who, need.about),
            action: 'Conferir',
          }
        : {
            title: `${whole.format(count)} Pix para conferir`,
            detail: need.cents ? `${money(need.cents)} no total` : `O mais antigo ${waited}`,
            action: 'Conferir',
          };
    case 'quotes_waiting':
      return count === 1
        ? {
            title: `${who} espera seu preço`,
            detail: join(need.about, waited),
            action: 'Colocar preço',
          }
        : {
            title: `${whole.format(count)} orçamentos esperando seu preço`,
            detail: `O mais antigo ${waited}`,
            action: 'Ver',
          };
    case 'channel_down':
      return {
        title: `O ${need.tab.endsWith('instagram') ? channelNames.instagram : channelNames.whatsapp} desconectou`,
        detail: 'As mensagens não estão chegando',
        action: 'Reconectar',
      };
    case 'online_payments':
      return {
        title: `Você já conferiu ${whole.format(count)} Pix à mão`,
        detail: 'O Mercado Pago pode conferir por você',
        action: 'Conectar',
      };
    case 'grow_products':
      return {
        title:
          count === 1
            ? 'Um cliente quis comprar um produto'
            : `${whole.format(count)} clientes quiseram comprar produtos`,
        detail: 'Quer vender produtos por aqui também?',
        action: 'Quero vender',
      };
  }
}

type OpportunityKind = HomeOpportunity['kind'];

export function peopleTitle(kind: OpportunityKind, total: number) {
  switch (kind) {
    case 'returns':
      return plural(total, 'cliente na hora de voltar', 'clientes na hora de voltar');
    case 'lapsed_visits':
    case 'lapsed_orders':
      return plural(total, 'cliente de sempre sumiu', 'clientes de sempre sumiram');
    case 'unsold':
      return plural(total, 'pessoa perguntou e não comprou', 'pessoas perguntaram e não compraram');
    case 'stalled_quotes':
      return plural(total, 'orçamento sem resposta', 'orçamentos sem resposta');
    case 'cooling':
      return plural(total, 'contato esfriando', 'contatos esfriando');
  }
}

export function personDetail(kind: OpportunityKind, person: HomePerson) {
  const when = ago(person.since);
  switch (kind) {
    case 'returns':
    case 'stalled_quotes':
      return join(person.about, when);
    case 'lapsed_visits':
      return `Última visita ${when}`;
    case 'lapsed_orders':
      return `Último pedido ${when}`;
    case 'unsold':
    case 'cooling':
      return `Última mensagem ${when}`;
  }
}

/** A mensagem que já vai escrita; o dono revisa antes de mandar. */
const CALL_TEXT: Record<OpportunityKind, string> = {
  returns: 'Já está na época de voltar. Quer que eu veja um horário para você?',
  lapsed_visits: 'Faz um tempo que você não aparece por aqui. Quer marcar um horário?',
  lapsed_orders: 'Faz um tempo que você não pede com a gente. Vai querer alguma coisa hoje?',
  unsold: 'Você falou com a gente esses dias. Ficou alguma dúvida?',
  stalled_quotes: 'Conseguiu ver o orçamento que mandamos? Se tiver alguma dúvida, me fala.',
  cooling: 'Você ainda está procurando? Posso te mostrar algumas opções.',
};

/**
 * WhatsApp ou Instagram do próprio dono: passadas 24 horas da última mensagem do cliente, só por lá
 * dá para puxar assunto. Sem número nem usuário, não há link.
 */
export function callLink(kind: OpportunityKind, person: HomePerson): string | undefined {
  const digits = (person.phone ?? '').replace(/\D/g, '');
  const phone = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  if (phone.length >= 12 && phone.length <= 15) {
    const first = person.name.match(/^\p{L}+/u)?.[0];
    const text = `Oi${first ? `, ${first}` : ''}! ${CALL_TEXT[kind]}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  }
  return person.username ? `https://ig.me/m/${encodeURIComponent(person.username)}` : undefined;
}

export type ChartCopy = { title: string; big?: string; note?: string };

/** Compara com a semana anterior, quando há histórico. */
function comparison(total: number, previous: number | undefined) {
  if (!previous) return undefined;
  const change = Math.round((total / previous - 1) * 100);
  if (!change) return 'Igual à semana anterior';
  return `${whole.format(Math.abs(change))}% ${change > 0 ? 'acima' : 'abaixo'} da semana anterior`;
}

/** O dia que se destaca (mais livre ou mais cheio), se for um só. */
function standoutDay(points: readonly HomePoint[], pick: 'free' | 'busy') {
  if (points.length < 2) return undefined;
  const values = points.map((point) => point.value);
  const target = pick === 'free' ? Math.min(...values) : Math.max(...values);
  const matches = points.filter((point) => point.value === target);
  if (matches.length !== 1) return undefined;
  const name = weekday(matches[0]!.label);
  return `${name[0]!.toUpperCase()}${name.slice(1)} é o dia mais ${pick === 'free' ? 'livre' : 'cheio'}`;
}

const ROW_LABELS: Record<string, string> = {
  contacts: 'Contatos novos',
  bought: 'Compraram',
  ads: 'Anúncios',
  campaign: 'Campanhas',
  direct: 'Direto',
};

/** Nome de uma linha do ranking: o do item ou, nos contatos, a palavra da tela. */
export const rowLabel = (chart: HomeChart, label: string) =>
  chart.id === 'contact_to_sale' || chart.id === 'contact_sources'
    ? (ROW_LABELS[label] ?? label)
    : label;

export function chartCopy(chart: HomeChart, home: WorkspaceHome): ChartCopy {
  const big = whole.format(chart.total);
  const consultive = home.preset_id === 'consultive_leads';
  switch (chart.id) {
    case 'upcoming': {
      const { many } = appointmentWords(home);
      return {
        title: `${many[0]!.toUpperCase()}${many.slice(1)} nos próximos dias`,
        big,
        note: standoutDay(chart.points ?? [], consultive ? 'busy' : 'free'),
      };
    }
    case 'returns_booked':
      return { title: 'Retornos que os clientes marcaram', big, note: 'nos últimos 7 dias' };
    case 'no_shows':
      return {
        title: 'Faltas na semana',
        big,
        note: `de ${plural(chart.of ?? 0, 'horário', 'horários')}`,
      };
    case 'top_items_today':
      return { title: 'Mais pedidos hoje' };
    case 'top_items_week':
      return { title: 'Mais vendidos na semana' };
    case 'sales_week':
      return {
        title: 'Vendas na semana',
        big: money(chart.total),
        note: comparison(chart.total, chart.previous),
      };
    case 'new_contacts': {
      const bought = chart.bought ? plural(chart.bought, 'comprou', 'compraram') : undefined;
      const compared = comparison(chart.total, chart.previous);
      return {
        title: 'Contatos novos na semana',
        big,
        note: consultive ? compared : (bought ?? compared),
      };
    }
    case 'contact_to_sale':
      return { title: 'De contato a venda, na semana' };
    case 'contact_sources':
      return { title: 'De onde vieram os contatos da semana' };
    case 'quotes_approved':
      return {
        title: `Aprovados em ${MONTHS[Number(home.today.slice(5, 7)) - 1]}`,
        big: money(chart.total),
        note: `em ${plural(chart.of ?? 0, 'orçamento', 'orçamentos')}`,
      };
    case 'quotes_services':
      return { title: 'O que mais pedem no mês' };
    case 'ai_results': {
      const of = chart.of ?? 0;
      switch (chart.what) {
        case 'orders':
          return {
            title: 'Pedidos fechados pela IA no mês',
            big: money(chart.total),
            note: `em ${plural(of, 'pedido', 'pedidos')}`,
          };
        case 'sales':
          return {
            title: 'Vendas em conversas da IA no mês',
            big: money(chart.total),
            note: `em ${plural(of, 'venda', 'vendas')}`,
          };
        case 'quotes':
          return {
            title: 'Orçamentos abertos pela IA no mês',
            big,
            note: of ? plural(of, 'já aprovado', 'já aprovados') : undefined,
          };
        default: {
          const { many, feminine } = appointmentWords(home);
          return {
            title: `${many[0]!.toUpperCase()}${many.slice(1)} marcad${feminine ? 'as' : 'os'} pela IA no mês`,
            big,
          };
        }
      }
    }
    case 'ai_conversations':
      return {
        title: 'Conversas que a IA atendeu hoje',
        big,
        note: chart.outside_hours
          ? `${whole.format(chart.outside_hours)} fora do seu horário`
          : undefined,
      };
  }
}

/** Como se lê "na sexta", "no sábado". */
export function usualDay(today: string) {
  const name = weekday(today);
  return `${name === 'domingo' || name === 'sábado' ? 'no' : 'na'} ${name}`;
}

/** Palavras da página de oferta que o passo abre (Serviços, Cardápio, Produtos…). */
function offerWords(home: WorkspaceHome, tab: string) {
  const entry = BUSINESS_PRESETS[home.preset_id].offerPages.find(
    ({ page }) => OFFER_PAGE_TABS[page] === tab,
  );
  return entry
    ? offerPageVocabulary(home.preset_id, entry.page, home.niche_template)
    : { label: 'Ofertas', singular: 'item', plural: 'itens' };
}

export function stepCopy(step: HomeStep, home: WorkspaceHome): { title: string; action: string } {
  const vertical = BUSINESS_PRESETS[home.preset_id].vertical;
  switch (step.id) {
    case 'hours':
      return { title: 'Quando você atende?', action: 'Abrir a Agenda' };
    case 'offers': {
      const words = offerWords(home, step.tab);
      if (step.incompleteCount)
        return {
          title: `Complete 1 ${words.singular} para testar`,
          action: `Completar ${words.singular}`,
        };
      return {
        title:
          vertical === 'quotes'
            ? 'Quais serviços você orça?'
            : home.preset_id === 'link_sales'
              ? 'Quais produtos você vende pelo link?'
              : 'O que você vende?',
        action: `Abrir ${words.label}`,
      };
    }
    case 'delivery_pix':
      return { title: 'Como o pedido chega e como te pagam?', action: 'Combinar' };
    case 'qualification':
      return {
        title: 'O que perguntar antes de passar o contato para você?',
        action: 'Montar as perguntas',
      };
    case 'deposit_pix':
      return { title: 'Você cobra sinal? Se não, pode pular', action: 'Colocar a chave Pix' };
    case 'test':
      return {
        title:
          vertical === 'orders'
            ? 'Faça um pedido de teste'
            : vertical === 'quotes'
              ? 'Peça um orçamento de teste'
              : 'Converse com a IA como se fosse um cliente',
        action: 'Testar agora',
      };
    case 'connect':
      return step.tab === 'atendimento'
        ? { title: 'Ligue a IA para atender sozinha', action: 'Ligar a IA' }
        : { title: 'Conecte WhatsApp ou Instagram', action: 'Conectar canal' };
  }
}
