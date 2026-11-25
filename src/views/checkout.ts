import { PAZO_STYLE_LINKS, PAZO_UI_SCRIPT } from "./brand";
import type { Env } from '../shared/types';
import { paddleCheckoutAvailable } from '../billing/plan-billing';

// Default payment link for Paddle recovery/payment emails. Only the public token
// is embedded; the API key and webhook signing secret never reach this page.
export function checkoutHtml(env: Env) {
  const config = paddleCheckoutAvailable(env)
    ? { token: env.PADDLE_CLIENT_TOKEN, environment: env.PADDLE_ENVIRONMENT }
    : null;
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="pt-BR"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<title>Checkout do plano | Pazo</title>${PAZO_STYLE_LINKS}
</head><body class="pazo-public">
<header class="pazo-public-header"><a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><a href="/home#plan" class="pazo-text-button">Meu painel</a></header>
<main class="pazo-checkout-layout"><section class="pazo-card">
<h1 id="checkoutTitle" class="pazo-auth-form-title">Checkout do plano</h1>
<form id="planCheckoutChoices" autocomplete="off" class="pazo-checkout-choices hidden" onsubmit="return false">
<p id="checkoutSummary" class="pazo-description"></p>
<p id="checkoutEffective" class="pazo-field-hint"></p>
<button id="confirmPlanChange" type="button" class="pazo-primary hidden" disabled>Confirmar troca de plano</button>
</form>
<p id="checkoutStatus" class="pazo-description" role="status">Conferindo o link de pagamento...</p>
<a id="checkoutUpdatePayment" class="pazo-secondary hidden" target="_blank" rel="noopener noreferrer">Atualizar meio de pagamento na Paddle</a>
<button id="retryCheckout" type="button" class="pazo-primary hidden">Abrir pagamento novamente</button>
<div class="paddle-checkout-frame"></div>
<p class="pazo-field-hint">O pagamento é processado pela Paddle. A liberação do plano depende da confirmação do pagamento. A ativação do atendimento continua sendo feita no seu painel.</p>
<p class="pazo-auth-footer"><a href="/home#plan">Voltar ao meu plano</a></p>
</section></main>
<script id="paddlePublicConfig" type="application/json">${json}</script>
${PAZO_UI_SCRIPT}<script src="/js/plan-checkout.js?v=10"></script><script src="/js/checkout.js?v=4"></script></body></html>`;
}
