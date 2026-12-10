import { pub, publicHead, publicHeader } from './public-page';

export const PAZO_LEGAL_NAME = '70.031.884 PEDRO HENRIQUE BARBOSA GUTIERRES';

const business = {
  cnpj: '70.031.884/0001-27',
  address: 'Rua Engenheiro Gama Lobo, 548, bloco 5, apto. 102, Vila Isabel',
  city: 'Rio de Janeiro – RJ, CEP 20551-100, Brasil',
  email: 'suporte@pazo.dev',
};

const contactLink = `<a href="mailto:${business.email}">${business.email}</a>`;
const termsPath = '/termos';
const privacyPath = '/privacidade';
const deletionPath = '/exclusao-de-dados';

const footerLink =
  'text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current';

export const LEGAL_FOOTER = `<footer class="border-t border-pz-line bg-pz-bg">
  <div class="mx-auto flex max-w-[1200px] flex-col justify-between gap-8 px-4 py-10 text-[13px] leading-relaxed text-pz-muted sm:flex-row sm:px-8">
    <section class="flex flex-col gap-2 [&_p]:m-0 [&_a]:text-pz-ink [&_strong]:text-pz-ink" aria-labelledby="businessDetailsTitle">
      <h2 id="businessDetailsTitle" class="m-0 text-sm font-semibold text-pz-ink">Dados da empresa</h2>
      <p><strong>Razão social</strong><br>${PAZO_LEGAL_NAME}</p>
      <p>CNPJ ${business.cnpj}</p>
      <p>${business.address}<br>${business.city}</p>
      <p>${contactLink}</p>
    </section>
    <nav class="flex flex-col gap-2 sm:items-end" aria-label="Informações legais">
      <a class="${footerLink}" href="${termsPath}">Termos de Uso</a>
      <a class="${footerLink}" href="${privacyPath}">Política de Privacidade</a>
      <a class="${footerLink}" href="${deletionPath}">Exclusão de Dados</a>
    </nav>
  </div>
</footer>`;

const legalPages: Readonly<Record<string, { title: string; content: string } | undefined>> = {
  [termsPath]: {
    title: 'Termos de Uso',
    content: `
      <p>O Pazo é um serviço de atendimento empresarial operado por ${PAZO_LEGAL_NAME}, CNPJ ${business.cnpj}. A plataforma permite organizar conversas e configurar automações de atendimento no WhatsApp e no Instagram, com integrações opcionais como Google Agenda e Mercado Pago.</p>

      <h2>Conta e acesso</h2>
      <p>Use dados de cadastro corretos, proteja suas credenciais e controle o acesso da sua equipe. Conecte somente números, contas e outros ativos que você esteja autorizado a administrar.</p>

      <h2>Mensagens e automação</h2>
      <p>Use os canais conforme a legislação e as políticas da Meta. Obtenha as permissões exigidas para entrar em contato com seus clientes e respeite pedidos para deixar de receber mensagens. É proibido usar o Pazo para spam, fraude, assédio ou acesso indevido a dados.</p>
      <p>A empresa que utiliza o Pazo define as regras de atendimento, é responsável pelo conteúdo que fornece e deve supervisionar as respostas automatizadas. A IA pode cometer erros. A equipe pode assumir as conversas pelo painel.</p>

      <h2>Planos, cobrança e cancelamento</h2>
      <p>Os preços, recursos, limites e ciclos de cobrança são apresentados na oferta e na contratação. Nos planos recorrentes, o titular pode desativar a renovação na área do plano. O acesso pago segue até o fim do período vigente, salvo quando outro tratamento for exigido pela legislação aplicável.</p>
      <p>Para dúvidas sobre cobranças, reembolsos ou o exercício do direito de arrependimento, quando aplicável, entre em contato pelo painel ou por ${contactLink}. Os direitos previstos em lei, inclusive os direitos do consumidor quando aplicáveis, são preservados.</p>

      <h2>Integrações</h2>
      <p>Conecte ao Pazo somente contas que você administra ou que está autorizado a usar. O uso de cada integração também segue os termos do respectivo serviço, e você pode desconectá-la a qualquer momento no painel ou nas configurações de segurança desse serviço.</p>

      <h2>Disponibilidade e suspensão</h2>
      <p>O funcionamento dos canais depende também da disponibilidade, das permissões e das regras dos respectivos provedores. O acesso pode ser suspenso em caso de fraude, abuso ou risco à segurança. Quando possível, o titular será informado do motivo e de como entrar em contato.</p>

      <h2>Privacidade</h2>
      <p>Leia a <a href="${privacyPath}">Política de Privacidade</a> para saber como os dados são tratados e como exercer seus direitos.</p>`,
  },
  [privacyPath]: {
    title: 'Política de Privacidade',
    content: `
      <p>Esta política explica como o Pazo trata dados pessoais no site, no painel e nas integrações de atendimento. O serviço é operado por ${PAZO_LEGAL_NAME}, CNPJ ${business.cnpj}. O contato para assuntos de privacidade é ${contactLink}.</p>

      <h2>Quem é responsável pelos dados</h2>
      <p>O Pazo atua como controlador dos dados que usa para administrar contas, cobrança, segurança e suporte da plataforma. Em regra, a empresa que usa o Pazo decide como atender seus clientes e é a controladora dos dados desse atendimento. Nessa atividade, o Pazo atua como operador, seguindo as instruções da empresa.</p>

      <h2>Quais dados tratamos e por quê</h2>
      <ul>
        <li><strong>Conta e suporte.</strong> Usamos nome, e-mail, dados da empresa e da equipe, credenciais protegidas e comunicações de suporte para criar a conta, administrar acessos e prestar atendimento.</li>
        <li><strong>Cobrança.</strong> Usamos dados de assinatura e registros de pagamento para gerenciar planos, pagamentos e obrigações aplicáveis. A Stripe processa os pagamentos.</li>
        <li><strong>Canais da Meta.</strong> Quando um administrador conecta um canal, usamos os identificadores da conta e do canal, as permissões e as credenciais da integração para manter a conexão autorizada. Processamos dados de contatos, mensagens, mídias e eventos de entrega disponibilizados pelo canal para exibir conversas, enviar e receber mensagens e executar os recursos de atendimento configurados.</li>
        <li><strong>Histórico e automação.</strong> No WhatsApp Business, quando a integração e o compartilhamento estiverem disponíveis e forem autorizados, o Pazo pode sincronizar os contatos e o histórico fornecidos pela Meta. Quando o atendimento com IA estiver habilitado, o conteúdo relevante da conversa e o contexto configurado pela empresa são usados para gerar respostas ou executar as ações atribuídas à automação.</li>
        <li><strong>Google Agenda.</strong> Quando uma pessoa conecta a própria conta Google, o Pazo recebe o e-mail da conta, para mostrar qual agenda está ligada, e a permissão <em>calendar.events.owned</em>. Com ela, o Pazo lê só o início, o fim e a disponibilidade (ocupado ou livre) dos eventos da agenda principal, para não oferecer horários em que a pessoa já está ocupada. Título, descrição, local e participantes desses eventos não são lidos. O Pazo também cria, atualiza e remove na agenda da pessoa os eventos dos horários marcados pelo próprio Pazo. Os horários ocupados lidos ficam guardados por no máximo alguns minutos. As credenciais são guardadas criptografadas e apagadas quando a pessoa desconecta; o acesso também pode ser revogado em <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</li>
        <li><strong>Mercado Pago.</strong> Quando a empresa conecta a própria conta do Mercado Pago, o Pazo usa a conexão para criar links de pagamento das cobranças e acompanhar se foram pagas.</li>
        <li><strong>Sessão e segurança.</strong> Usamos cookies de sessão, armazenamento local para preferências e registros técnicos para manter o acesso, aplicar configurações e investigar falhas ou abusos.</li>
      </ul>
      <p>O uso e a transferência, pelo Pazo, de informações recebidas das APIs do Google seguem a <a href="https://developers.google.com/terms/api-services-user-data-policy">Política de Dados do Usuário dos Serviços de API do Google</a>, incluindo os requisitos de Uso Limitado. Os dados do Google Agenda são usados só para mostrar e manter a agenda da pessoa no Pazo; não são vendidos, não são usados para publicidade, não são usados para treinar modelos de IA e não são lidos por pessoas, exceto com autorização expressa do usuário, por segurança ou por obrigação legal.</p>
      <p>Conforme a finalidade, o Pazo se apoia na execução de contrato, no cumprimento de obrigações legais ou em interesse legítimo avaliado para segurança e prevenção de abuso. Quando o tratamento depender de consentimento, ele poderá ser revogado.</p>

      <h2>Compartilhamento de dados</h2>
      <p>Compartilhamos os dados necessários com fornecedores de infraestrutura (Cloudflare), mensageria (Meta), pagamentos (Stripe e Mercado Pago), agenda (Google), e-mails transacionais (Resend) e recursos de IA e voz (Anthropic e ElevenLabs), conforme a função utilizada. Se a empresa ativar integrações externas, os eventos configurados podem ser enviados à Meta ou aos destinos indicados por ela. O tratamento por alguns fornecedores pode ocorrer fora do Brasil, conforme os mecanismos previstos na LGPD. Também podemos fornecer dados quando houver obrigação legal.</p>

      <h2>Segurança e conservação</h2>
      <p>O Pazo aplica controles de acesso, protege as credenciais da integração e usa conexões HTTPS. Os dados são mantidos conforme a finalidade, o vínculo com a conta, as instruções da empresa cliente e as obrigações legais. Registros necessários para cumprir obrigações legais ou exercer direitos podem ser conservados pelo período aplicável.</p>

      <h2>Seus direitos</h2>
      <p>Nos termos do art. 18 da LGPD, você pode solicitar confirmação e acesso, correção, anonimização, bloqueio ou eliminação de dados nas hipóteses previstas, portabilidade, informação sobre compartilhamentos e sobre as consequências de recusar consentimento, eliminação de dados tratados com consentimento e revogação do consentimento. Você também pode se opor a tratamento em desacordo com a LGPD e peticionar à ANPD.</p>
      <p>Para exercer esses direitos, escreva para ${contactLink}. Se o pedido se referir ao atendimento de uma empresa pelo WhatsApp ou Instagram, você também pode acionar essa empresa. Veja como <a href="${deletionPath}">solicitar a exclusão de dados</a>, inclusive os obtidos das integrações da Meta.</p>`,
  },
  [deletionPath]: {
    title: 'Exclusão de Dados',
    content: `
      <p>Você pode solicitar a exclusão de dados pessoais mantidos pelo Pazo, inclusive dados recebidos pela integração com WhatsApp, Instagram, outros serviços da Meta ou Google Agenda.</p>
      <p>O Pazo é operado por ${PAZO_LEGAL_NAME}, CNPJ ${business.cnpj}.</p>

      <h2>Como solicitar</h2>
      <ol>
        <li>Envie um e-mail para ${contactLink} com o assunto <strong>Solicitação de exclusão de dados</strong>. Se você tem conta no Pazo, use o e-mail cadastrado, quando possível.</li>
        <li>Indique o que deseja excluir. Se o pedido envolver uma integração, informe o canal e o nome da empresa relacionada. Envie somente o necessário para localizar os dados e nunca envie senhas, códigos ou tokens.</li>
        <li>O Pazo poderá confirmar sua identidade e, quando aplicável, sua autorização para representar a empresa. A resposta será enviada por e-mail com o encaminhamento e a confirmação do resultado.</li>
      </ol>

      <h2>Conversas com uma empresa</h2>
      <p>Se você enviou mensagens a uma empresa que usa o Pazo, pode pedir a exclusão diretamente a ela. A empresa é responsável por decidir sobre os dados do atendimento, e o Pazo auxilia no tratamento do pedido.</p>

      <h2>Escopo da exclusão</h2>
      <p>Desconectar o WhatsApp, o Instagram ou o Google Agenda interrompe o uso da conexão. Para excluir dados já recebidos pelo Pazo, faça o pedido acima. Dados conservados pela Meta ou por outras empresas devem ser solicitados aos respectivos responsáveis. Quando houver base legal para conservar algum registro, informaremos o motivo aplicável.</p>
      <p>Para saber mais sobre o tratamento de dados, consulte a <a href="${privacyPath}">Política de Privacidade</a>.</p>`,
  },
};

export function legalPageHtml(path: string): string | null {
  const page = Object.hasOwn(legalPages, path) ? legalPages[path] : undefined;
  if (!page) return null;

  return `${publicHead(`${page.title} | Pazo`)}
<body class="${pub.body}">
  ${publicHeader({ home: '/' })}
  <main class="mx-auto w-full max-w-[760px] px-5 pb-20 pt-10 sm:pt-14">
    <article class="flex flex-col gap-4 text-[15px] leading-relaxed text-pz-ink [&_a]:underline [&_a]:underline-offset-4 [&_h2]:m-0 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:my-1 [&_p]:m-0 [&_ul]:m-0 [&_ul]:pl-5" aria-labelledby="legal-title">
      <h1 id="legal-title" class="${pub.title}">${page.title}</h1>
      ${page.content}
    </article>
  </main>
  ${LEGAL_FOOTER}
</body>
</html>`;
}
