import {
  PAZO_FONT_LINK,
  PAZO_PUBLIC_THEME_BUTTON,
  PAZO_PUBLIC_THEME_INIT,
  PAZO_PUBLIC_THEME_SCRIPT,
  PAZO_STYLE_LINKS,
} from "./brand";
import { planCards } from './plan-cards';
import type { PlanOffer } from '../billing/plans';

export function landingHtml(offers?: Record<string, PlanOffer>) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Pazo — Atendimento com IA no WhatsApp e Instagram</title>
  <meta name="description" content="Atenda clientes no WhatsApp e Instagram com IA. Configure funis, catálogo e agenda de um ou vários negócios em um só painel.">
  ${PAZO_PUBLIC_THEME_INIT}
  ${PAZO_STYLE_LINKS}
  ${PAZO_FONT_LINK}
</head>
<body class="pazo-public pazo-commercial">
<div class="pazo-public-header-wrap">
  <header class="pazo-public-header">
    <a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
    <nav class="pazo-public-nav" aria-label="Navegação principal">
      <a class="pazo-public-nav-link" href="#recursos">Recursos</a>
      <a class="pazo-public-nav-link" href="#como-funciona">Como funciona</a>
      <a class="pazo-public-nav-link" href="#planos">Planos</a>
      <a class="pazo-public-nav-link" href="#duvidas">Dúvidas</a>
      <a id="navLoginBtn" href="/login">Entrar</a>
      ${PAZO_PUBLIC_THEME_BUTTON}
      <a id="navRegisterBtn" href="/register" class="pazo-primary">Criar conta grátis</a>
    </nav>
  </header>
</div>

<main class="pazo-public-main">
  <section class="pazo-hero" aria-labelledby="heroTitle">
    <div class="pazo-hero-copy">
      <h1 id="heroTitle">Atendimento com IA no WhatsApp e no Instagram, sob o seu controle.</h1>
      <p class="pazo-hero-lead">Configure funis, catálogo e agenda em um só painel — para um negócio ou vários. A IA responde texto, áudio e imagem no horário do cliente e pausa assim que sua equipe assume.</p>
      <div class="pazo-hero-actions">
        <a href="/register" class="pazo-primary">Criar conta e simular</a>
        <a href="#planos" class="pazo-secondary">Ver planos</a>
      </div>
      <p class="pazo-small-note">Simule o atendimento ao criar sua conta. Ative o WhatsApp quando estiver tudo pronto, sem precisar de cartão no plano Free.</p>
    </div>

    <div id="heroStage" class="pazo-hero-stage" data-channel-theme="whatsapp" aria-label="Prévia interativa de atendimento por canal">
      <div class="pazo-stage-bar">
        <div class="pazo-channel-switcher" role="tablist" aria-label="Alternar canal da prévia">
          <button type="button" id="previewTabWhatsapp" role="tab" aria-selected="true" aria-controls="previewPanelWhatsapp" data-preview-channel="whatsapp">
            <span class="pazo-channel-dot" aria-hidden="true"></span>WhatsApp
          </button>
          <button type="button" id="previewTabInstagram" role="tab" aria-selected="false" aria-controls="previewPanelInstagram" data-preview-channel="instagram" tabindex="-1">
            <span class="pazo-channel-dot" aria-hidden="true"></span>Instagram
          </button>
        </div>
        <span id="heroStageChannelMeta" class="pazo-stage-meta">API Oficial Meta</span>
      </div>

      <div class="pazo-chat-preview-head">
        <span class="pazo-chat-avatar" aria-hidden="true"></span>
        <div>
          <div id="heroStageTitle" class="pazo-chat-preview-title">Atendimento WhatsApp</div>
          <span class="pazo-chat-availability"><i aria-hidden="true"></i><span id="heroStageSubtitle">Agenda sincronizada · Resposta imediata</span></span>
        </div>
        <span id="heroStageTime" class="pazo-chat-time">21:42</span>
      </div>

      <div id="previewPanelWhatsapp" class="pazo-chat-preview-body" role="tabpanel" aria-labelledby="previewTabWhatsapp">
        <div class="pazo-chat-day">Hoje, fora do expediente</div>
        <div class="pazo-preview-bubble is-user">Boa noite! Queria conhecer o espaço. Como faço para visitar?</div>
        <div class="pazo-preview-bubble">Boa noite. Nossa equipe pode apresentar o espaço e tirar suas dúvidas durante a visita.</div>
        <div class="pazo-preview-bubble">Temos <strong>9h ou 15h30</strong> amanhã. Qual horário fica melhor para você?</div>
        <div class="pazo-preview-bubble is-user">Amanhã às 15h30 fica ótimo, pode marcar.</div>
        <div class="pazo-preview-bubble">Combinado. Me informe seu nome completo para concluir seu agendamento.</div>
      </div>

      <div id="previewPanelInstagram" class="pazo-chat-preview-body" role="tabpanel" aria-labelledby="previewTabInstagram" hidden>
        <div class="pazo-chat-day">Direct · resposta em segundos</div>
        <div class="pazo-preview-bubble is-user">Oi! Vi o post do pacote mensal. Qual o valor e como funciona?</div>
        <div class="pazo-preview-bubble">Olá. O plano mensal inclui acompanhamento completo e consultoria inicial, por <strong>R$ 290/mês</strong>.</div>
        <div class="pazo-preview-bubble is-user">Quero garantir para começar esta semana.</div>
        <div class="pazo-preview-bubble">Perfeito. Segue o link oficial de contratação e, se preferir falar com um consultor, posso encaminhar agora.</div>
      </div>

      <div class="pazo-stage-foot">
        <span class="pazo-stage-status">IA ativa no funil</span>
        <span id="heroStageCaption">Conversa ilustrativa — segue as regras do seu negócio.</span>
      </div>
    </div>
  </section>

  <section id="recursos" class="pazo-public-section" aria-labelledby="featuresTitle">
    <div class="pazo-section-header">
      <h2 id="featuresTitle">Feito para a rotina real de atendimento</h2>
      <p class="pazo-section-intro">Cada canal opera com a própria identidade e regras, dentro do mesmo painel de controle.</p>
    </div>
    <div class="pazo-capability-grid">
      <article class="pazo-capability-item">
        <h3>Compreensão de texto, áudio e imagem</h3>
        <p>A IA interpreta mensagens de texto, áudios longos e imagens enviadas pelo cliente, respondendo com base no seu catálogo e nas políticas cadastradas.</p>
      </article>
      <article class="pazo-capability-item">
        <h3>Agenda multi-profissional sem conflito</h3>
        <p>Respeita expedientes individuais, intervalos de almoço, bloqueios de horário e a duração de cada serviço antes de sugerir qualquer vaga disponível.</p>
      </article>
      <article class="pazo-capability-item">
        <h3>Transbordo humano com espelho ao vivo</h3>
        <p>Acompanhe todas as conversas em tempo real. Quando alguém da equipe assume o atendimento, a IA pausa automaticamente naquele contato.</p>
      </article>
      <article class="pazo-capability-item">
        <h3>WhatsApp e Instagram oficiais no mesmo painel</h3>
        <p>Conecte múltiplos negócios e opere conversas, funis, CRM e follow-up com leitura clara de cada canal sem alternar entre ferramentas.</p>
        <div class="pazo-capability-pills">
          <span class="pazo-channel-pill" data-channel-theme="whatsapp">WhatsApp Business</span>
          <span class="pazo-channel-pill" data-channel-theme="instagram">Instagram Direct</span>
        </div>
      </article>
    </div>
  </section>

  <section id="como-funciona" class="pazo-public-section" aria-labelledby="howTitle">
    <div class="pazo-section-header">
      <h2 id="howTitle">Do cadastro à operação em três passos</h2>
      <p class="pazo-section-intro">Teste o comportamento da IA no simulador antes de conectar qualquer número ou perfil real.</p>
    </div>
    <ol class="pazo-steps-track">
      <li>
        <span class="pazo-step-num" aria-hidden="true">1</span>
        <h3>Simule na hora</h3>
        <p>Crie um negócio, cadastre uma oferta, salve as configurações e use o simulador em Funis de atendimento para conferir como a IA responde.</p>
      </li>
      <li>
        <span class="pazo-step-num" aria-hidden="true">2</span>
        <h3>Configure sua rotina</h3>
        <p>Cadastre serviços, produtos e políticas de atendimento. Convide a equipe e defina se o negócio vai operar com a Agenda do Pazo.</p>
      </li>
      <li>
        <span class="pazo-step-num" aria-hidden="true">3</span>
        <h3>Conecte e ative quando quiser</h3>
        <p>Vincule seu WhatsApp na API Oficial da Meta ou sua conta profissional do Instagram e comece com até 50 respostas automáticas com IA por mês no plano Free.</p>
      </li>
    </ol>
  </section>

  <section id="planos" class="pazo-public-section" aria-labelledby="pricingTitle">
    <div class="pazo-section-header">
      <h2 id="pricingTitle">Planos por quantidade de negócios</h2>
      <p class="pazo-section-intro">Todas as contas incluem suporte e simulação de atendimento. O plano Free oferece <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp. Você decide quando ativar.</p>
    </div>
    ${planCards(false, offers)}
    <p class="pazo-pricing-transparency">Escolha cobrança mensal ou anual e configure a renovação automática no checkout. As cotas reiniciam mensalmente, inclusive nos planos anuais.</p>
  </section>

  <section id="duvidas" class="pazo-public-section" aria-labelledby="faqTitle">
    <div class="pazo-faq-layout">
      <div class="pazo-section-header">
        <h2 id="faqTitle">Perguntas frequentes</h2>
        <p class="pazo-section-intro">Detalhes objetivos sobre planos, agenda, preços e migração do número na Meta.</p>
      </div>
      <div class="pazo-faq">
        <details>
          <summary>Preciso cadastrar cartão para começar?</summary>
          <p>O plano Free é grátis e sem vencimento. Você pode simular em Funis de atendimento e ativar cada canal em Atendimento por IA após configurar o atendimento e conectar o canal. A disponibilidade na Agenda é exigida para os funis com agendamento.</p>
        </details>
        <details>
          <summary>E se o negócio já usar outro sistema de agenda?</summary>
          <p>Você escolhe entre usar a agenda completa do Pazo, reservar faixas de horários dedicadas para a IA ou manter sua agenda externa e importar os horários ocupados como bloqueios via CSV. Nos dois últimos modos, sua equipe mantém as disponibilidades atualizadas no Pazo; não há sincronização automática com outro sistema.</p>
        </details>
        <details>
          <summary>A IA pode informar valores de serviços e ofertas?</summary>
          <p>Você pode configurar quando a IA informa valores cadastrados, divulga preços de referência ou encaminha a dúvida para a equipe.</p>
        </details>
        <details>
          <summary>Posso usar no mesmo número de WhatsApp que já tenho hoje?</summary>
          <p>Sim, desde que o número atenda aos requisitos da API Oficial da Meta. Você pode migrar seu número para a Cloud API ou usar um número dedicado. Manter o aplicativo WhatsApp Business junto com a API depende da elegibilidade da conta e da disponibilidade do fluxo de coexistência na conexão Meta. Confira essa opção antes de migrar: a migração convencional pode interromper o uso do número no aplicativo.</p>
        </details>
      </div>
    </div>
  </section>

  <section class="pazo-public-section" aria-labelledby="finalTitle">
    <div class="pazo-final-cta-card">
      <div class="pazo-final-cta-copy">
        <h2 id="finalTitle">Veja sua IA atendendo antes de conectar o WhatsApp.</h2>
        <p>Crie um negócio gratuitamente e valide as respostas no simulador antes de ativar os canais oficiais.</p>
      </div>
      <div class="pazo-final-cta-actions">
        <a href="/register" class="pazo-primary">Criar conta e simular</a>
        <p class="pazo-small-note">Plano Free sem cartão.</p>
      </div>
    </div>
  </section>
</main>

<div class="pazo-public-footer-wrap">
  <footer class="pazo-public-footer">
    <span>Pazo — Atendimento com IA para WhatsApp e Instagram</span>
    <a href="/login">Entrar no painel</a>
  </footer>
</div>

${PAZO_PUBLIC_THEME_SCRIPT}
<script>
(function(){
  var stage=document.getElementById('heroStage');
  var tabs=document.querySelectorAll('[data-preview-channel]');
  var meta={
    whatsapp:{title:'Atendimento WhatsApp',subtitle:'Agenda sincronizada · Resposta imediata',time:'21:42'},
    instagram:{title:'Direct Instagram',subtitle:'Funil comercial · Qualificação e link',time:'19:18'}
  };
  function selectPreview(ch,focus){
    if(!stage||!meta[ch])return;
    stage.setAttribute('data-channel-theme',ch);
    document.getElementById('heroStageTitle').textContent=meta[ch].title;
    document.getElementById('heroStageSubtitle').textContent=meta[ch].subtitle;
    document.getElementById('heroStageTime').textContent=meta[ch].time;
    document.getElementById('previewPanelWhatsapp').hidden=ch!=='whatsapp';
    document.getElementById('previewPanelInstagram').hidden=ch!=='instagram';
    tabs.forEach(function(tab){
      var active=tab.getAttribute('data-preview-channel')===ch;
      tab.setAttribute('aria-selected',String(active));
      tab.tabIndex=active?0:-1;
      if(active&&focus)tab.focus();
    });
  }
  tabs.forEach(function(tab){
    tab.addEventListener('click',function(){selectPreview(tab.getAttribute('data-preview-channel'),false);});
    tab.addEventListener('keydown',function(e){
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
        e.preventDefault();
        selectPreview(tab.getAttribute('data-preview-channel')==='whatsapp'?'instagram':'whatsapp',true);
      }
    });
  });
})();
fetch('/api/auth/me').then(function(r){return r.ok?r.json():null;}).then(function(data){
  if(data&&data.authenticated){
    var button=document.getElementById('navRegisterBtn');
    button.href='/home';
    button.textContent='Abrir painel';
    document.getElementById('navLoginBtn').classList.add('hidden');
  }
}).catch(function(){});
</script>
</body>
</html>`;
}

export const LANDING_HTML = landingHtml();
