import { assetPath } from './assets';
import type { PlanOffer } from '../billing';
import { PUBLIC_THEME_BUTTON, pub, publicHead } from './public-page';
import { LEGAL_FOOTER, PAZO_LEGAL_NAME } from './legal';
import { planCards } from './plan-cards';

// A prévia do chat troca de canal pelo `data-channel-theme` do palco (`src/client/public/landing-page.ts`).
const ig = 'group-data-[channel-theme=instagram]/stage';
const accent = `text-pz-whatsapp ${ig}:text-pz-instagram`;
const dot = `h-1.5 w-1.5 shrink-0 rounded-full bg-current`;
const tab = `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium text-pz-muted hover:text-pz-ink aria-selected:bg-pz-whatsapp aria-selected:text-white ${ig}:aria-selected:bg-pz-instagram`;
const bubble =
  'max-w-[85%] rounded-xl border border-pz-line bg-pz-panel px-3.5 py-2.5 text-[13px] leading-relaxed';
const userBubble = `ml-auto max-w-[85%] rounded-xl bg-pz-whatsapp-soft px-3.5 py-2.5 text-[13px] leading-relaxed ${ig}:bg-pz-instagram-soft`;
const day = 'mx-auto rounded-full bg-pz-soft px-2.5 py-0.5 text-[11px] text-pz-muted';
const chatBody = 'flex flex-col gap-2.5 bg-pz-bg px-4 py-5 [&_strong]:font-semibold';
const section = 'flex flex-col gap-8 border-t border-pz-line py-16 sm:py-20';
const sectionHead = 'flex max-w-[640px] flex-col gap-2';
const h2 = 'm-0 text-[28px] font-semibold leading-tight tracking-tight sm:text-[34px]';
const intro =
  'm-0 text-[15px] leading-relaxed text-pz-muted [&_strong]:font-semibold [&_strong]:text-pz-ink';
const note =
  'm-0 text-[13px] leading-relaxed text-pz-muted [&_strong]:font-semibold [&_strong]:text-pz-ink';
const navLink = 'text-sm text-pz-muted hover:text-pz-ink max-md:hidden';
const capability =
  'flex flex-col gap-2 border-pz-line p-6 sm:p-7 [&_h3]:m-0 [&_h3]:text-base [&_h3]:font-semibold [&_p]:m-0 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-pz-muted';
const step =
  'flex flex-col gap-2 border-t border-pz-control pt-4 [&_h3]:m-0 [&_h3]:text-base [&_h3]:font-semibold [&_p]:m-0 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-pz-muted';
const stepNumber =
  'inline-flex h-6 w-6 items-center justify-center rounded-full border border-pz-control bg-pz-panel text-xs font-semibold';
const faq =
  'group border-b border-pz-line [&_p]:m-0 [&_p]:pb-5 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-pz-muted';
const faqSummary =
  "flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[15px] font-semibold [&::-webkit-details-marker]:hidden after:text-lg after:font-normal after:text-pz-muted after:content-['+'] group-open:after:content-['−']";

export function landingHtml(offers?: Record<string, PlanOffer>) {
  return `${publicHead(
    'Pazo — Atendimento com IA no WhatsApp e Instagram',
    '<meta name="description" content="Atenda clientes no WhatsApp e Instagram com IA. Configure regras, catálogo e agenda de um ou vários negócios em um só painel.">',
  )}
<body class="${pub.body}">
<div class="sticky top-0 z-30 border-b border-pz-line [background:color-mix(in_srgb,var(--pz-bg)_90%,transparent)] backdrop-blur">
  <header class="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-5 py-3 sm:px-8">
    <a href="/" class="flex items-center gap-2.5 text-pz-ink" aria-label="Pazo, início"><span class="pz-logo-mark" aria-hidden="true"></span><span class="pz-logo-name" aria-hidden="true"></span></a>
    <nav class="flex items-center gap-2 sm:gap-6" aria-label="Navegação principal">
      <a class="${navLink}" href="#recursos">Recursos</a>
      <a class="${navLink}" href="#como-funciona">Como funciona</a>
      <a class="${navLink}" href="#planos">Planos</a>
      <a class="${navLink}" href="#duvidas">Dúvidas</a>
      <a id="navLoginBtn" href="/login" class="text-sm font-medium text-pz-ink">Entrar</a>
      ${PUBLIC_THEME_BUTTON}
      <a id="navRegisterBtn" href="/register" class="${pub.action} whitespace-nowrap max-sm:px-3">Criar conta grátis</a>
    </nav>
  </header>
</div>

<main class="mx-auto w-full max-w-[1200px] px-5 sm:px-8">
  <section class="grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:gap-14" aria-labelledby="heroTitle">
    <div class="flex flex-col gap-6">
      <h1 id="heroTitle" class="m-0 text-[38px] font-semibold leading-[1.05] tracking-tight sm:text-[54px]">Atendimento com IA no WhatsApp e no Instagram, sob o seu controle.</h1>
      <p class="m-0 text-[17px] leading-relaxed text-pz-muted">Configure regras, catálogo e agenda em um só painel — para um negócio ou vários. A IA responde texto, áudio e imagem no horário do cliente e pausa assim que sua equipe assume.</p>
      <div class="flex flex-wrap gap-3">
        <a href="/register" class="${pub.action}">Criar conta e simular</a>
        <a href="#planos" class="${pub.secondary} min-h-11">Ver planos</a>
      </div>
      <p class="${note}">Simule o atendimento ao criar sua conta. Ative o WhatsApp quando estiver tudo pronto, sem precisar de cartão no plano Free.<br>Pazo é operado por <strong>${PAZO_LEGAL_NAME}</strong>.</p>
    </div>

    <div id="heroStage" class="group/stage overflow-hidden rounded-2xl border border-pz-line bg-pz-panel shadow-[0_24px_60px_-32px_rgba(0,0,0,0.25)]" data-channel-theme="whatsapp" aria-label="Prévia interativa de atendimento por canal">
      <div class="flex items-center justify-between gap-3 border-b border-pz-line bg-pz-soft px-4 py-3">
        <div class="flex gap-1 rounded-xl border border-pz-line bg-pz-panel p-1" role="tablist" aria-label="Alternar canal da prévia">
          <button type="button" id="previewTabWhatsapp" role="tab" aria-selected="true" aria-controls="previewPanelWhatsapp" data-preview-channel="whatsapp" class="${tab}">
            <span class="${dot}" aria-hidden="true"></span>WhatsApp
          </button>
          <button type="button" id="previewTabInstagram" role="tab" aria-selected="false" aria-controls="previewPanelInstagram" data-preview-channel="instagram" tabindex="-1" class="${tab}">
            <span class="${dot}" aria-hidden="true"></span>Instagram
          </button>
        </div>
        <span id="heroStageChannelMeta" class="text-xs font-medium ${accent}">API Oficial Meta</span>
      </div>

      <div class="flex items-center gap-3 border-b border-pz-line px-4 py-3">
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-pz-line ${accent}" aria-hidden="true"><span class="pz-logo-mark h-[18px] w-[18px]"></span></span>
        <div class="min-w-0 flex-1">
          <div id="heroStageTitle" class="text-sm font-semibold">Atendimento WhatsApp</div>
          <span class="flex items-center gap-1.5 text-xs text-pz-muted"><i class="${dot} ${accent}" aria-hidden="true"></i><span id="heroStageSubtitle">Agenda sincronizada · Resposta imediata</span></span>
        </div>
        <span id="heroStageTime" class="text-xs tabular-nums text-pz-muted">21:42</span>
      </div>

      <div id="previewPanelWhatsapp" class="${chatBody}" role="tabpanel" aria-labelledby="previewTabWhatsapp">
        <div class="${day}">Hoje, fora do expediente</div>
        <div class="${userBubble}">Boa noite! Queria conhecer o espaço. Como faço para visitar?</div>
        <div class="${bubble}">Boa noite. Nossa equipe pode apresentar o espaço e tirar suas dúvidas durante a visita.</div>
        <div class="${bubble}">Temos <strong>9h ou 15h30</strong> amanhã. Qual horário fica melhor para você?</div>
        <div class="${userBubble}">Amanhã às 15h30 fica ótimo, pode marcar.</div>
        <div class="${bubble}">Combinado. Me informe seu nome completo para concluir seu agendamento.</div>
      </div>

      <div id="previewPanelInstagram" class="${chatBody}" role="tabpanel" aria-labelledby="previewTabInstagram" hidden>
        <div class="${day}">Direct · resposta em segundos</div>
        <div class="${userBubble}">Oi! Vi o post do pacote mensal. Qual o valor e como funciona?</div>
        <div class="${bubble}">Olá. O plano mensal inclui acompanhamento completo e consultoria inicial, por <strong>R$ 290/mês</strong>.</div>
        <div class="${userBubble}">Quero garantir para começar esta semana.</div>
        <div class="${bubble}">Perfeito. Segue o link oficial de contratação e, se preferir falar com um consultor, posso encaminhar agora.</div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-pz-line px-4 py-3 text-xs text-pz-muted">
        <span class="flex items-center gap-1.5 font-medium ${accent}"><i class="${dot}" aria-hidden="true"></i>IA ativa no funil</span>
        <span id="heroStageCaption">Conversa ilustrativa — segue as regras do seu negócio.</span>
      </div>
    </div>
  </section>

  <section id="recursos" class="${section}" aria-labelledby="featuresTitle">
    <div class="${sectionHead}">
      <h2 id="featuresTitle" class="${h2}">Feito para a rotina real de atendimento</h2>
      <p class="${intro}">Cada canal opera com a própria identidade e regras, dentro do mesmo painel de controle.</p>
    </div>
    <div class="grid overflow-hidden rounded-2xl border border-pz-line bg-pz-panel sm:grid-cols-2 [&>*:nth-child(n+2)]:border-t sm:[&>*:nth-child(2)]:border-t-0 sm:[&>*:nth-child(even)]:border-l">
      <article class="${capability}">
        <h3>Compreensão de texto, áudio e imagem</h3>
        <p>A IA interpreta mensagens de texto, áudios longos e imagens enviadas pelo cliente, respondendo com base no seu catálogo e nas políticas cadastradas.</p>
      </article>
      <article class="${capability}">
        <h3>Agenda multi-profissional sem conflito</h3>
        <p>Respeita expedientes individuais, intervalos de almoço, bloqueios de horário e a duração de cada serviço antes de sugerir qualquer vaga disponível.</p>
      </article>
      <article class="${capability}">
        <h3>Sua equipe assume quando quiser</h3>
        <p>Acompanhe todas as conversas em tempo real. Quando alguém da equipe assume o atendimento, a IA pausa automaticamente naquele contato.</p>
      </article>
      <article class="${capability}">
        <h3>WhatsApp e Instagram oficiais no mesmo painel</h3>
        <p>Conecte múltiplos negócios e opere conversas, regras, CRM e follow-up com leitura clara de cada canal sem alternar entre ferramentas.</p>
        <div class="mt-1 flex flex-wrap gap-2">
          <span class="rounded-full bg-pz-whatsapp-soft px-2.5 py-0.5 text-xs font-medium text-pz-whatsapp" data-channel-theme="whatsapp">WhatsApp Business</span>
          <span class="rounded-full bg-pz-instagram-soft px-2.5 py-0.5 text-xs font-medium text-pz-instagram" data-channel-theme="instagram">Instagram Direct</span>
        </div>
      </article>
    </div>
  </section>

  <section id="como-funciona" class="${section}" aria-labelledby="howTitle">
    <div class="${sectionHead}">
      <h2 id="howTitle" class="${h2}">Do cadastro à operação em três passos</h2>
      <p class="${intro}">Teste o comportamento da IA no simulador antes de conectar qualquer número ou perfil real.</p>
    </div>
    <ol class="m-0 grid list-none gap-8 p-0 md:grid-cols-3">
      <li class="${step}">
        <span class="${stepNumber}" aria-hidden="true">1</span>
        <h3>Simule na hora</h3>
        <p>Crie um negócio, cadastre uma oferta, salve as configurações e use o simulador em Regras para conferir como a IA responde.</p>
      </li>
      <li class="${step}">
        <span class="${stepNumber}" aria-hidden="true">2</span>
        <h3>Configure sua rotina</h3>
        <p>Cadastre serviços, produtos e políticas de atendimento. Convide a equipe e defina se o negócio vai operar com a Agenda do Pazo.</p>
      </li>
      <li class="${step}">
        <span class="${stepNumber}" aria-hidden="true">3</span>
        <h3>Conecte e ative quando quiser</h3>
        <p>Vincule seu WhatsApp na API Oficial da Meta ou sua conta profissional do Instagram e comece com até 50 respostas automáticas com IA por mês no plano Free.</p>
      </li>
    </ol>
  </section>

  <section id="planos" class="${section}" aria-labelledby="pricingTitle">
    <div class="${sectionHead}">
      <h2 id="pricingTitle" class="${h2}">Planos por quantidade de negócios</h2>
      <p class="${intro}">Todas as contas incluem suporte e simulação de atendimento. O plano Free oferece <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp e Instagram. Você decide quando ativar.</p>
    </div>
    ${planCards(offers)}
    <p class="${note} text-center">Escolha cobrança mensal ou anual e configure a renovação automática no checkout. As cotas reiniciam mensalmente, inclusive nos planos anuais.</p>
  </section>

  <section id="duvidas" class="${section}" aria-labelledby="faqTitle">
    <div class="grid gap-8 lg:grid-cols-[1fr_1.5fr]">
      <div class="${sectionHead}">
        <h2 id="faqTitle" class="${h2}">Perguntas frequentes</h2>
        <p class="${intro}">Detalhes objetivos sobre planos, agenda, preços e migração do número na Meta.</p>
      </div>
      <div class="border-t border-pz-line">
        <details class="${faq}">
          <summary class="${faqSummary}">Preciso cadastrar cartão para começar?</summary>
          <p>O plano Free é grátis e sem vencimento. Você pode simular em Regras e ativar cada canal em Ativação após configurar o atendimento e conectar o canal. A disponibilidade na Agenda é exigida para as regras com agendamento.</p>
        </details>
        <details class="${faq}">
          <summary class="${faqSummary}">E se o negócio já usar outro sistema de agenda?</summary>
          <p>Você escolhe entre usar a agenda completa do Pazo, reservar faixas de horários dedicadas para a IA ou manter sua agenda externa e registrar manualmente os horários ocupados como bloqueios no Pazo. O Pazo não sincroniza automaticamente com outras agendas.</p>
        </details>
        <details class="${faq}">
          <summary class="${faqSummary}">A IA pode informar valores de serviços e ofertas?</summary>
          <p>Você pode configurar quando a IA informa valores cadastrados, divulga preços de referência ou encaminha a dúvida para a equipe.</p>
        </details>
        <details class="${faq}">
          <summary class="${faqSummary}">Posso usar no mesmo número de WhatsApp que já tenho hoje?</summary>
          <p>Sim, desde que o número atenda aos requisitos da API Oficial da Meta. Você pode migrar seu número para a Cloud API ou usar um número dedicado. Manter o aplicativo WhatsApp Business junto com a API depende da elegibilidade da conta e da disponibilidade do fluxo de coexistência na conexão Meta. Confira essa opção antes de migrar: a migração convencional pode interromper o uso do número no aplicativo.</p>
        </details>
      </div>
    </div>
  </section>

  <section class="py-16 sm:py-20" aria-labelledby="finalTitle">
    <div class="flex flex-col justify-between gap-6 rounded-2xl border border-pz-line bg-pz-panel p-8 sm:flex-row sm:items-center sm:p-10">
      <div class="flex max-w-[560px] flex-col gap-3">
        <h2 id="finalTitle" class="${h2}">Veja sua IA atendendo antes de conectar o WhatsApp.</h2>
        <p class="${intro}">Crie um negócio gratuitamente e valide as respostas no simulador antes de ativar os canais oficiais.</p>
      </div>
      <div class="flex flex-col items-start gap-2 sm:items-end">
        <a href="/register" class="${pub.action}">Criar conta e simular</a>
        <p class="${note}">Plano Free sem cartão.</p>
      </div>
    </div>
  </section>
</main>

${LEGAL_FOOTER}

<script src="${assetPath('js/landing.js')}"></script>
</body>
</html>`;
}

export const LANDING_HTML = landingHtml();
