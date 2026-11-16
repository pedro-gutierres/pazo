import { PAZO_STYLE_LINKS } from "./brand";
import { planCards } from './plan-cards';
import type { PlanOffer } from '../plans';
export function landingHtml(offers?:Record<string,PlanOffer>) { return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pazo · IA para clínicas de odontologia e estética</title><meta name="description" content="Transforme conversas no WhatsApp em avaliações agendadas. Simule o atendimento e ative o plano Free no WhatsApp Oficial, sem cartão.">${PAZO_STYLE_LINKS}<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"></head>
<body class="pazo-public pazo-commercial">
<header class="pazo-public-header">
  <a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <nav class="pazo-public-nav" aria-label="Navegação principal"><a href="#como-funciona">Como funciona</a><a href="#recursos">Recursos</a><a href="#planos">Planos</a><a href="#duvidas">Dúvidas</a><a id="navLoginBtn" href="/login">Entrar</a><a id="navRegisterBtn" href="/register" class="pazo-primary">Testar IA agora <span aria-hidden="true">↗</span></a></nav>
</header>
<main class="pazo-public-main">
  <section class="pazo-hero" aria-labelledby="heroTitle">
    <div><p class="pazo-eyebrow">IA Oficial para Odontologia e Estética</p><h1 id="heroTitle">Transforme cliques em pacientes agendados no WhatsApp em segundos.</h1><p>Sua recepção ativa 24h por dia com Inteligência Artificial. O Pazo responde dúvidas sobre procedimentos, ouve áudios, envia fotos, consulta a agenda de cada profissional e marca avaliações automaticamente na API Oficial da Meta.</p>
      <div class="pazo-hero-actions"><a href="/register" class="pazo-primary">Criar conta e simular minha IA <span aria-hidden="true">→</span></a><a href="#planos" class="pazo-secondary">Ver planos</a></div>
      <p class="pazo-small-note">Simule o atendimento ao criar sua conta. Ative o WhatsApp quando estiver tudo pronto, sem precisar de cartão no plano Free.</p>
    </div>
    <div class="pazo-chat-preview" aria-label="Exemplo ilustrativo de agendamento no WhatsApp">
      <div class="pazo-chat-preview-head"><span class="pazo-chat-avatar" aria-hidden="true"></span><div>Pazo · Recepção da clínica<span class="pazo-chat-availability"><i aria-hidden="true"></i>Disponível para atender, mesmo à noite</span></div><span class="pazo-chat-time">21:42</span></div>
      <div class="pazo-chat-preview-body">
        <div class="pazo-chat-day">Hoje · fora do expediente</div>
        <div class="pazo-preview-bubble is-user">Boa noite! Quero fazer clareamento. Como funciona a avaliação?</div>
        <div class="pazo-preview-bubble">Boa noite! Vou te ajudar 😊 Na avaliação inicial, a Dra. Camila conversa sobre o que você busca, examina seu sorriso e orienta sobre as opções de clareamento indicadas para você.</div>
        <div class="pazo-preview-bubble">Consultei a agenda da Dra. Camila: amanhã temos <strong>09h ou 15h30</strong> para a avaliação. Qual fica melhor para você?</div>
        <div class="pazo-preview-bubble is-user">Amanhã às 15h30 fica ótimo! Pode marcar.</div>
        <div class="pazo-preview-bubble">Combinado! Me informe seu nome completo para concluir seu agendamento.</div>
      </div>
      <p class="pazo-preview-caption">Conversa ilustrativa. Respostas e horários seguem o treinamento e a disponibilidade da sua clínica.</p>
    </div>
  </section>
  <section id="como-funciona" class="pazo-public-section" aria-labelledby="howTitle">
    <p class="pazo-eyebrow">DO PRIMEIRO TESTE AO PRIMEIRO PACIENTE</p><h2 id="howTitle">Comece a usar em 3 passos simples</h2>
    <div class="pazo-feature-grid">
      <div><div class="pazo-feature-index">01 · EXPERIMENTE</div><h3>Simule na hora</h3><p>Ao criar sua conta, a IA já vem configurada com um modelo para Odontologia ou Estética. Abra Suporte e simule uma conversa como paciente.</p></div>
      <div><div class="pazo-feature-index">02 · PERSONALIZE</div><h3>Personalize sua rotina</h3><p>Ajuste seus procedimentos, valores, regras de avaliação e os horários de cada profissional da sua equipe. O atendimento fica com o jeito da sua clínica.</p></div>
      <div><div class="pazo-feature-index">03 · ATIVE QUANDO QUISER</div><h3>Conecte seu WhatsApp e ative o atendimento</h3><p>Vincule seu número na API Oficial da Meta e comece com até 50 respostas automáticas da IA por mês no plano Free.</p></div>
    </div>
  </section>
  <section id="recursos" class="pazo-public-section" aria-labelledby="featuresTitle">
    <p class="pazo-eyebrow">MENOS ESPERA. MAIS CONVERSAS QUE AVANÇAM.</p><h2 id="featuresTitle">Por que clínicas trocam robôs de menu pelo Pazo</h2>
    <div class="pazo-feature-grid">
      <div><div class="pazo-feature-index" aria-hidden="true">01 / ESCUTA</div><h3>Compreensão real de Áudios e Textos</h3><p>Nada de “Digite 1 para agendar”. O paciente manda áudio explicando o que sente ou o que deseja fazer, e a IA responde de forma humana e acolhedora, com as orientações da sua clínica.</p></div>
      <div><div class="pazo-feature-index" aria-hidden="true">02 / ORGANIZAÇÃO</div><h3>Agenda Inteligente Multi-Profissional</h3><p>Respeita expedientes individuais, intervalos de almoço, bloqueios de horário e a duração de cada procedimento. Oferece horários disponíveis sem conflitos na agenda do Pazo.</p></div>
      <div><div class="pazo-feature-index" aria-hidden="true">03 / CONTROLE</div><h3>Transbordo Humano + Espelho no Painel</h3><p>Acompanhe todas as conversas ao vivo. Se a recepcionista assumir o chat com um clique, a IA pausa automaticamente naquele contato. Sua equipe continua no controle.</p></div>
    </div>
  </section>
  <section id="planos" class="pazo-public-section" aria-labelledby="pricingTitle">
    <p class="pazo-eyebrow">EXPERIMENTE ANTES DE ESCOLHER</p><h2 id="pricingTitle">Investimento transparente que se paga no primeiro agendamento</h2>
    <p class="pazo-section-intro">Todas as contas incluem suporte e simulação de atendimento. O plano Free tem <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp. Você decide quando ativar o atendimento.</p>
    ${planCards(false,offers)}
    <p class="pazo-field-hint">Escolha mensal ou anual e configure a renovação automática no checkout. As cotas reiniciam mensalmente, inclusive nos planos anuais.</p>
  </section>
  <section id="duvidas" class="pazo-public-section" aria-labelledby="faqTitle">
    <p class="pazo-eyebrow">PODE PERGUNTAR</p><h2 id="faqTitle">Tudo claro antes de começar</h2>
    <div class="pazo-faq">
      <details><summary>Preciso cadastrar cartão para começar?</summary><p>O plano Free é grátis e sem vencimento. Você pode simular o atendimento em Suporte e ativar o WhatsApp após preparar o treinamento, a conexão e a agenda.</p></details>
      <details><summary>E se minha clínica já usar outro sistema de agenda?</summary><p>Você escolhe entre usar a agenda completa do Pazo, reservar faixas de horários dedicadas para a IA ou manter sua agenda externa e importar os horários ocupados como bloqueios via CSV. Nos dois últimos modos, sua equipe mantém as disponibilidades atualizadas no Pazo; não há sincronização automática com outro sistema.</p></details>
      <details><summary>A IA passa preço de procedimentos ou foca na avaliação?</summary><p>Você escolhe no treinamento: ela pode informar valores exatos, valores “a partir de” ou conduzir direto para o agendamento da avaliação inicial. Personalize os exemplos do seu modelo com os valores e as orientações da sua clínica antes de ativar o atendimento real.</p></details>
      <details><summary>Posso usar no mesmo número de WhatsApp que já tenho hoje?</summary><p>Sim, desde que o número atenda aos requisitos da API Oficial da Meta. Você pode migrar seu número para a Cloud API ou usar um número dedicado. Manter o aplicativo WhatsApp Business junto com a API depende da elegibilidade da conta e da disponibilidade do fluxo de coexistência na conexão Meta. Confira essa opção antes de migrar: a migração convencional pode interromper o uso do número no aplicativo.</p></details>
    </div>
  </section>
  <section class="pazo-public-section pazo-final-cta" aria-labelledby="finalTitle"><p class="pazo-eyebrow">SUA PRÓXIMA CONVERSA PODE VIRAR UMA AVALIAÇÃO</p><h2 id="finalTitle">Veja sua IA atendendo antes de conectar o WhatsApp.</h2><p>Escolha sua área, crie a conta e converse com o modelo pronto para sua clínica.</p><a href="/register" class="pazo-primary">Criar conta e simular minha IA <span aria-hidden="true">→</span></a><p class="pazo-small-note">Comece no plano Free, sem cartão.</p></section>
</main>
<footer class="pazo-public-footer"><span>Pazo · Atendimento com IA para Odontologia e Estética</span><a href="/login">Já tem conta? Entrar no painel</a></footer>
<script>fetch('/api/auth/me').then(response=>response.ok?response.json():null).then(data=>{if(data&&data.authenticated){const button=document.getElementById('navRegisterBtn');button.href='/inbox';button.textContent='Abrir meu painel';document.getElementById('navLoginBtn').classList.add('hidden');}}).catch(()=>{});</script>
</body></html>`; }
export const LANDING_HTML=landingHtml();
