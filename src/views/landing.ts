import { PAZO_STYLE_LINKS } from "./brand";
import { planCards } from './plan-cards';
import type { PlanOffer } from '../plans';
export function landingHtml(offers?:Record<string,PlanOffer>) { return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pazo · Atendimento com IA para agências e gestores de tráfego</title><meta name="description" content="Gerencie o atendimento de vários clientes pelo WhatsApp. Configure a IA e a agenda de cada negócio.">${PAZO_STYLE_LINKS}<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"></head>
<body class="pazo-public pazo-commercial">
<header class="pazo-public-header">
  <a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <nav class="pazo-public-nav" aria-label="Navegação principal"><a href="#como-funciona">Como funciona</a><a href="#recursos">Recursos</a><a href="#planos">Planos</a><a href="#duvidas">Dúvidas</a><a id="navLoginBtn" href="/login">Entrar</a><a id="navRegisterBtn" href="/register" class="pazo-primary">Testar IA agora <span aria-hidden="true">↗</span></a></nav>
</header>
<main class="pazo-public-main">
  <section class="pazo-hero" aria-labelledby="heroTitle">
    <div><p class="pazo-eyebrow">Para agências e gestores de tráfego</p><h1 id="heroTitle">Gerencie o atendimento de seus clientes no WhatsApp.</h1><p>Configure a IA, conecte o WhatsApp oficial e acompanhe as conversas de cada negócio em um só painel. Ative a Agenda nos clientes que trabalham com hora marcada.</p>
      <div class="pazo-hero-actions"><a href="/register" class="pazo-primary">Criar conta e simular minha IA <span aria-hidden="true">→</span></a><a href="#planos" class="pazo-secondary">Ver planos</a></div>
      <p class="pazo-small-note">Simule o atendimento ao criar sua conta. Ative o WhatsApp quando estiver tudo pronto, sem precisar de cartão no plano Free.</p>
    </div>
    <div class="pazo-chat-preview" aria-label="Exemplo ilustrativo de agendamento no WhatsApp">
      <div class="pazo-chat-preview-head"><span class="pazo-chat-avatar" aria-hidden="true"></span><div>Pazo · Atendimento<span class="pazo-chat-availability"><i aria-hidden="true"></i>Disponível para atender, mesmo à noite</span></div><span class="pazo-chat-time">21:42</span></div>
      <div class="pazo-chat-preview-body">
        <div class="pazo-chat-day">Hoje · fora do expediente</div>
        <div class="pazo-preview-bubble is-user">Boa noite! Queria conhecer o espaço. Como faço para visitar?</div>
        <div class="pazo-preview-bubble">Boa noite! A equipe pode apresentar o espaço e tirar suas dúvidas durante a visita.</div>
        <div class="pazo-preview-bubble">Temos <strong>9h ou 15h30</strong> amanhã. Qual horário fica melhor para você?</div>
        <div class="pazo-preview-bubble is-user">Amanhã às 15h30 fica ótimo! Pode marcar.</div>
        <div class="pazo-preview-bubble">Combinado! Me informe seu nome completo para concluir seu agendamento.</div>
      </div>
      <p class="pazo-preview-caption">Conversa ilustrativa. Respostas e horários seguem o configuração e a disponibilidade do negócio.</p>
    </div>
  </section>
  <section id="como-funciona" class="pazo-public-section" aria-labelledby="howTitle">
    <p class="pazo-eyebrow">CONFIGURAÇÃO DO ATENDIMENTO</p><h2 id="howTitle">Comece a usar em 3 passos simples</h2>
    <div class="pazo-feature-grid">
      <div><div class="pazo-feature-index">01 · EXPERIMENTE</div><h3>Simule na hora</h3><p>Crie um negócio, cadastre uma oferta, salve as informações e selecione o funil do canal e use o simulador em Funis de atendimento para conferir como a IA responde.</p></div>
      <div><div class="pazo-feature-index">02 · PERSONALIZE</div><h3>Personalize sua rotina</h3><p>Cadastre serviços, ofertas e políticas de atendimento. Convide a equipe e escolha se o negócio vai usar a Agenda.</p></div>
      <div><div class="pazo-feature-index">03 · ATIVE QUANDO QUISER</div><h3>Conecte seu WhatsApp e ative o atendimento</h3><p>Vincule seu número na API Oficial da Meta e comece com até 50 respostas automáticas da IA por mês no plano Free.</p></div>
    </div>
  </section>
  <section id="recursos" class="pazo-public-section" aria-labelledby="featuresTitle">
    <p class="pazo-eyebrow">MENOS ESPERA. MAIS CONVERSAS QUE AVANÇAM.</p><h2 id="featuresTitle">Recursos do atendimento</h2>
    <div class="pazo-feature-grid">
      <div><div class="pazo-feature-index" aria-hidden="true">01 / ESCUTA</div><h3>Compreensão real de Áudios e Textos</h3><p>A IA usa suas orientações para responder a mensagens de texto, imagens e áudio.</p></div>
      <div><div class="pazo-feature-index" aria-hidden="true">02 / ORGANIZAÇÃO</div><h3>Agenda Inteligente Multi-Profissional</h3><p>Respeita expedientes individuais, intervalos de almoço, bloqueios de horário e a duração de cada serviço. Oferece horários disponíveis sem conflitos na agenda do Pazo.</p></div>
      <div><div class="pazo-feature-index" aria-hidden="true">03 / CONTROLE</div><h3>Transbordo Humano + Espelho no Painel</h3><p>Acompanhe todas as conversas ao vivo. Se alguém da equipe assumir o chat, a IA pausa automaticamente naquele contato. Sua equipe continua no controle.</p></div>
    </div>
  </section>
  <section id="planos" class="pazo-public-section" aria-labelledby="pricingTitle">
    <p class="pazo-eyebrow">EXPERIMENTE ANTES DE ESCOLHER</p><h2 id="pricingTitle">Planos por quantidade de negócios</h2>
    <p class="pazo-section-intro">Todas as contas incluem suporte e simulação de atendimento. O plano Free tem <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp. Você decide quando ativar o atendimento.</p>
    ${planCards(false,offers)}
    <p class="pazo-field-hint">Escolha mensal ou anual e configure a renovação automática no checkout. As cotas reiniciam mensalmente, inclusive nos planos anuais.</p>
  </section>
  <section id="duvidas" class="pazo-public-section" aria-labelledby="faqTitle">
    <p class="pazo-eyebrow">PODE PERGUNTAR</p><h2 id="faqTitle">Tudo claro antes de começar</h2>
    <div class="pazo-faq">
      <details><summary>Preciso cadastrar cartão para começar?</summary><p>O plano Free é grátis e sem vencimento. Você pode simular em Funis de atendimento e ativar cada canal em Atendimento por IA após configurar o atendimento, verificar a conexão e revisar a ativação. A disponibilidade na Agenda é exigida para os funis com agendamento.</p></details>
      <details><summary>E se o negócio já usar outro sistema de agenda?</summary><p>Você escolhe entre usar a agenda completa do Pazo, reservar faixas de horários dedicadas para a IA ou manter sua agenda externa e importar os horários ocupados como bloqueios via CSV. Nos dois últimos modos, sua equipe mantém as disponibilidades atualizadas no Pazo; não há sincronização automática com outro sistema.</p></details>
      <details><summary>A IA pode informar valores de serviços e ofertas?</summary><p>Você pode configurar quando a IA informa valores cadastrados, divulga preços de referência ou encaminha a dúvida para a equipe.</p></details>
      <details><summary>Posso usar no mesmo número de WhatsApp que já tenho hoje?</summary><p>Sim, desde que o número atenda aos requisitos da API Oficial da Meta. Você pode migrar seu número para a Cloud API ou usar um número dedicado. Manter o aplicativo WhatsApp Business junto com a API depende da elegibilidade da conta e da disponibilidade do fluxo de coexistência na conexão Meta. Confira essa opção antes de migrar: a migração convencional pode interromper o uso do número no aplicativo.</p></details>
    </div>
  </section>
  <section class="pazo-public-section pazo-final-cta" aria-labelledby="finalTitle"><p class="pazo-eyebrow">SIMULAÇÃO DE ATENDIMENTO</p><h2 id="finalTitle">Veja sua IA atendendo antes de conectar o WhatsApp.</h2><p>Crie um negócio e simule uma conversa antes de ativar a IA.</p><a href="/register" class="pazo-primary">Criar conta e simular minha IA <span aria-hidden="true">→</span></a><p class="pazo-small-note">Comece no plano Free, sem cartão.</p></section>
</main>
<footer class="pazo-public-footer"><span>Pazo · Atendimento com IA para agências</span><a href="/login">Já tem conta? Entrar no painel</a></footer>
<script>fetch('/api/auth/me').then(response=>response.ok?response.json():null).then(data=>{if(data&&data.authenticated){const button=document.getElementById('navRegisterBtn');button.href='/home';button.textContent='Abrir meu painel';document.getElementById('navLoginBtn').classList.add('hidden');}}).catch(()=>{});</script>
</body></html>`; }
export const LANDING_HTML=landingHtml();
