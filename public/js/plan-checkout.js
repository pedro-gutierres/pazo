"use strict";
(() => {
  // src/client/plan-checkout.ts
  (() => {
    const query = new URLSearchParams(location.search);
    const plan = query.get("plan"), cycle = query.get("cycle");
    const workspace = query.get("workspace");
    const billingFetch = (path, options) => {
      const headers = new Headers(options?.headers);
      if (workspace) headers.set("X-Workspace-Slug", workspace);
      return fetch(path, { ...options, headers });
    };
    if (!plan || query.has("_ptxn")) return;
    const status = document.getElementById("checkoutStatus");
    const form = document.getElementById("planCheckoutChoices");
    const confirm = document.getElementById("confirmPlanChange");
    const summary = document.getElementById("checkoutSummary");
    const effective = document.getElementById("checkoutEffective");
    const updatePayment = document.getElementById("checkoutUpdatePayment");
    if (!status || !form || !confirm || !summary || !effective || !updatePayment) return;
    const money = (amount) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(amount / 100);
    const date = (value) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) + " (Bras\xEDlia)";
    let billing, preview, busy = false, initialized = false, loading = null, paymentCompleted = false;
    async function post(path, body) {
      const response = await billingFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error || "N\xE3o foi poss\xEDvel preparar o pagamento."), {
        code: result.code,
        paymentMethodUrl: result.update_payment_method_url
      });
      return result;
    }
    function lock(value) {
      busy = value;
      confirm.disabled = value;
    }
    const choice = { plan, cycle };
    function showActivePlan(data) {
      form.classList.add("hidden");
      status.textContent = "Plano " + (data.current_offer?.name || data.plans[plan].name) + " ativo at\xE9 " + date(data.ends_at) + ".";
    }
    function waitForConfirmation() {
      if (paymentCompleted) return;
      paymentCompleted = true;
      lock(true);
      form.classList.add("hidden");
      status.textContent = "Estamos conferindo o pagamento. A confirma\xE7\xE3o aparecer\xE1 aqui e na p\xE1gina Plano.";
      let checks = 0;
      async function check() {
        try {
          const response = await billingFetch("/api/billing", { cache: "no-store" });
          if (response.ok) {
            const data = await response.json();
            if (data.plan === plan && data.ends_at && (!data.billing_cycle || data.billing_cycle === cycle)) {
              showActivePlan(data);
              return;
            }
          }
        } catch {
        }
        if (++checks < 24) setTimeout(check, 5e3);
        else status.textContent = "O pagamento ainda est\xE1 em confirma\xE7\xE3o. Voc\xEA pode acompanhar pela p\xE1gina Plano.";
      }
      void check();
    }
    function showCheckoutError(error) {
      preview = null;
      form.classList.add("hidden");
      if (error.code === "PAYMENT_PENDING") {
        waitForConfirmation();
        return;
      }
      status.textContent = error.message;
      if (error.code === "PAYMENT_METHOD_CHANGE_REQUIRED" && error.paymentMethodUrl) {
        updatePayment.href = error.paymentMethodUrl;
        updatePayment.classList.remove("hidden");
      }
    }
    async function paddleReady(data) {
      const Paddle = window.Paddle;
      if (!Paddle) {
        if (!loading) loading = new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
          script.onload = () => resolve();
          script.onerror = () => {
            script.remove();
            loading = null;
            reject(new Error("N\xE3o foi poss\xEDvel carregar a Paddle."));
          };
          document.head.append(script);
        });
        await loading;
      }
      const currentPaddle = window.Paddle;
      if (!initialized) {
        if (data.environment === "sandbox") currentPaddle.Environment.set("sandbox");
        currentPaddle.Initialize({
          token: data.token,
          eventCallback: (event) => {
            if (event.name === "checkout.completed") {
              waitForConfirmation();
            } else if (event.name === "checkout.error" || event.name === "checkout.payment.error") {
              status.textContent = "O pagamento n\xE3o foi conclu\xEDdo. Confira seus dados no formul\xE1rio da Paddle.";
            }
          }
        });
        initialized = true;
      }
    }
    async function refresh() {
      if (busy) return;
      lock(true);
      preview = null;
      confirm.classList.add("hidden");
      updatePayment.classList.add("hidden");
      status.textContent = "Conferindo condi\xE7\xF5es do plano...";
      try {
        const conditions = await post("/api/billing/preview", choice);
        preview = conditions;
        summary.textContent = conditions.cycle === "yearly" ? money(conditions.amount) + " por ano (" + money(conditions.amount / 12) + "/m\xEAs)." : money(conditions.amount) + " por m\xEAs.";
        effective.textContent = conditions.scheduled ? "Seu plano atual permanece at\xE9 " + date(conditions.effective_at) + ". Pr\xF3xima cobran\xE7a prevista: " + money(conditions.next_amount) + " nessa data. O novo plano ser\xE1 liberado ap\xF3s a confirma\xE7\xE3o do pagamento." : "O plano come\xE7a ap\xF3s a confirma\xE7\xE3o do pagamento.";
        effective.textContent += " O plano renova automaticamente at\xE9 o cancelamento na Paddle.";
        if (conditions.scheduled) {
          confirm.classList.remove("hidden");
          status.textContent = "Confira os dados e confirme a troca para o pr\xF3ximo per\xEDodo.";
        } else {
          const data = await post("/api/billing/checkout", { ...choice, ...conditions.offer_id ? { offer_id: conditions.offer_id } : {} });
          await paddleReady(data);
          const currentPaddle = window.Paddle;
          currentPaddle.Checkout.open({
            transactionId: data.transactionId,
            settings: {
              locale: "pt-BR",
              displayMode: "inline",
              variant: "one-page",
              allowLogout: false,
              showAddDiscounts: false,
              frameTarget: "paddle-checkout-frame",
              frameInitialHeight: 500,
              frameStyle: "width:100%;min-width:286px;background-color:transparent;border:none;"
            }
          });
          if (!paymentCompleted) status.textContent = data.environment === "sandbox" ? "Ambiente de testes da Paddle. Nenhuma cobran\xE7a real." : "Conclua o pagamento no formul\xE1rio seguro da Paddle.";
        }
        if (!paymentCompleted) form.classList.remove("hidden");
      } catch (error) {
        showCheckoutError(error);
      } finally {
        if (!paymentCompleted) {
          lock(false);
          confirm.disabled = !preview;
        }
      }
    }
    confirm.addEventListener("click", async () => {
      if (busy || plan !== "free" && !preview) return;
      lock(true);
      try {
        const data = await post(plan === "free" ? "/api/billing/free" : "/api/billing/checkout", plan === "free" ? {} : { ...choice, fingerprint: preview.fingerprint });
        status.textContent = data.scheduled ? "Troca agendada para " + date(data.effective_at) + "." : "Plano Free selecionado. Ative o atendimento na prepara\xE7\xE3o do painel.";
        form.classList.add("hidden");
      } catch (error) {
        showCheckoutError(error);
        if (!paymentCompleted) lock(false);
      }
    });
    (async () => {
      try {
        if (!/^[a-z][a-z0-9-]{0,38}$/.test(plan || "")) throw new Error("Plano inv\xE1lido. Escolha um plano no painel.");
        if (plan !== "free" && !["monthly", "yearly"].includes(cycle || "")) throw new Error("Volte \xE0 p\xE1gina Plano e abra o checkout mensal ou anual.");
        const response = await billingFetch("/api/billing");
        billing = await response.json();
        if (!response.ok) throw new Error(billing.error || "Entre na sua conta para escolher um plano.");
        if (!Object.hasOwn(billing.plans, plan)) throw new Error("Esta oferta saiu do cat\xE1logo.");
        const titleEl = document.getElementById("checkoutTitle");
        if (titleEl) titleEl.textContent = "Plano " + billing.plans[plan].name + (plan === "free" ? "" : cycle === "yearly" ? " anual" : " mensal");
        if (plan !== "free" && billing.plan === plan && billing.ends_at && billing.billing_cycle === cycle && billing.current_offer?.id === billing.plans[plan].id) {
          showActivePlan(billing);
          return;
        }
        if (plan === "free") {
          if (billing.can_select_free === false || billing.can_select_free === void 0 && billing.plan !== "free") {
            status.textContent = "O Free fica dispon\xEDvel ap\xF3s o fim do plano pago.";
            return;
          }
          form.classList.remove("hidden");
          summary.textContent = "Gr\xE1tis. Sem cobran\xE7a.";
          effective.textContent = "Confira os recursos e a data de reposi\xE7\xE3o na p\xE1gina Plano.";
          confirm.classList.remove("hidden");
          confirm.disabled = false;
          confirm.textContent = "Confirmar plano Free";
          status.textContent = "";
        } else if (!billing.enabled) {
          throw new Error("O pagamento est\xE1 temporariamente indispon\xEDvel.");
        } else {
          await refresh();
        }
      } catch (error) {
        status.textContent = error.message;
        form.classList.add("hidden");
      }
    })();
  })();
})();
