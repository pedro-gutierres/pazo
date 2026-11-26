"use strict";
(() => {
  // src/client/billing-page.ts
  var openingBillingPortal = false;
  var planPriceFrame;
  var billingMigration;
  var latestBillingData = null;
  var stripeScriptPromise = null;
  var checkoutBusy = false;
  var checkoutOpener = null;
  var activeCheckoutState = null;
  var paymentMethodBusy = false;
  var paymentMethodOpener = null;
  var activeSetupState = null;
  var planDate = (value) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) + " (Bras\xEDlia)";
  var planMoney = (value) => (value / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  var quotaLabels = {
    responses: "Respostas com IA",
    transcription: "Transcri\xE7\xE3o",
    images: "An\xE1lise de imagens",
    voice: "\xC1udio com IA"
  };
  function quotaAmount(metric, value) {
    if (value === null) return "Ilimitado";
    if (metric === "transcription" || metric === "voice") {
      const minutes = Math.floor(value / 60), seconds = value % 60;
      return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
    }
    return value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  }
  function loadStripeJs() {
    if (window.Stripe) return Promise.resolve();
    if (!stripeScriptPromise) {
      stripeScriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://js.stripe.com/endive/stripe.js";
        script.onload = () => resolve();
        script.onerror = () => {
          script.remove();
          stripeScriptPromise = null;
          reject(new Error("N\xE3o foi poss\xEDvel carregar o formul\xE1rio seguro da Stripe."));
        };
        document.head.append(script);
      });
    }
    return stripeScriptPromise;
  }
  function stripeAppearance() {
    const dark = document.documentElement.classList.contains("dark");
    return {
      theme: dark ? "night" : "stripe",
      variables: {
        colorPrimary: dark ? "#34d399" : "#0f172a",
        colorBackground: dark ? "#1f1f1f" : "#ffffff",
        colorText: dark ? "#f5f5f5" : "#111827",
        colorDanger: "#ef4444",
        borderRadius: "10px"
      }
    };
  }
  function renderBillingUsage(data, _canManage) {
    if (!data.usage) return;
    const usage = data.usage;
    document.getElementById("billingQuota")?.classList.remove("hidden");
    const resetEl = document.getElementById("billingQuotaReset");
    if (resetEl) {
      resetEl.textContent = usage.reset_at ? "Pr\xF3xima reposi\xE7\xE3o das cotas em " + planDate(usage.reset_at) : "Reposi\xE7\xE3o ap\xF3s confirma\xE7\xE3o do pagamento. Toler\xE2ncia at\xE9 " + planDate(usage.grace_until) + ".";
    }
    const rows = Object.entries(quotaLabels).map(([metric, label]) => {
      const row = document.createElement("div");
      const title = document.createElement("dt");
      const value = document.createElement("dd");
      title.textContent = label;
      value.textContent = `${quotaAmount(metric, usage.used[metric] || 0)} usado \xB7 ${quotaAmount(metric, usage.available[metric])} dispon\xEDvel`;
      row.append(title, value);
      return row;
    });
    document.getElementById("billingQuotaList")?.replaceChildren(...rows);
  }
  function renderBillingMigration(migration, canManage) {
    billingMigration = migration;
    document.getElementById("billingMigration")?.classList.toggle("hidden", !migration?.source || !migration?.target);
    if (!migration?.source || !migration?.target) return;
    const describe = (offer) => `${offer.name} \xB7 ${planMoney(offer[migration.cycle])}${migration.cycle === "yearly" ? "/ano" : "/m\xEAs"} \xB7 ${Object.entries(quotaLabels).map(([metric, label]) => `${label} ${quotaAmount(metric, offer[metric])}`).join(" \xB7 ")} \xB7 Agendas ilimitadas`;
    document.getElementById("billingMigrationOld").textContent = "Oferta atual \xB7 " + describe(migration.source);
    document.getElementById("billingMigrationNew").textContent = "Nova oferta \xB7 " + describe(migration.target);
    document.getElementById("billingMigrationDates").textContent = migration.status === "accepted" ? "Aceite registrado. Renova\xE7\xE3o prevista para " + planDate(migration.effective_at) + "." : migration.status === "review" ? "A atualiza\xE7\xE3o est\xE1 em an\xE1lise." : `Mudan\xE7a prevista para ${planDate(migration.effective_at)}. Aceite at\xE9 ${planDate(migration.accept_by)}. Sem aceite, o plano passa ao Free ao fim do per\xEDodo pago.`;
    document.getElementById("billingMigrationAccept")?.classList.toggle("hidden", !canManage || migration.status !== "offered" || Date.parse(migration.accept_by) <= Date.now());
  }
  async function changeBilling(button, path, body, message) {
    if (button) button.disabled = true;
    try {
      const response = await fetch("/api/billing/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      showToast?.(message);
    } catch (error) {
      showToast?.(error.message || "N\xE3o foi poss\xEDvel concluir a opera\xE7\xE3o.", "amber");
    } finally {
      if (button) button.disabled = false;
      await loadBilling();
    }
  }
  function undoPlanChange(button) {
    return changeBilling(button, "undo-change", {}, "Troca desfeita.");
  }
  async function acceptPlanOffer(button) {
    const migration = billingMigration;
    if (!migration) return;
    button.disabled = true;
    try {
      const response = await fetch("/api/billing/preview-offer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: migration.id })
      });
      const quote = await response.json();
      if (!response.ok) throw new Error(quote.error);
      if (await window.pazoUI?.confirmAction?.({
        title: "Aceitar nova oferta?",
        message: `${migration.target.name} ser\xE1 cobrado por ${planMoney(quote.next_amount)} em ${planDate(quote.effective_at)}.`,
        action: "Aceitar oferta",
        opener: button
      })) {
        await changeBilling(button, "accept-offer", { id: migration.id, offer_id: migration.target.id, fingerprint: quote.fingerprint }, "Nova oferta confirmada.");
      }
    } catch (error) {
      showToast?.(error.message || "N\xE3o foi poss\xEDvel consultar a cobran\xE7a.", "amber");
    } finally {
      button.disabled = false;
    }
  }
  async function confirmStripeSessionOnServer(sessionId) {
    const response = await fetch("/api/billing/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: sessionId })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel confirmar o pagamento.");
    return result;
  }
  async function loadBilling({ signal } = {}) {
    try {
      if (typeof location !== "undefined" && location.search) {
        const search = new URLSearchParams(location.search);
        const returningSessionId = search.get("checkout_session_id");
        if (returningSessionId && returningSessionId.startsWith("cs_")) {
          search.delete("checkout_session_id");
          const nextUrl = location.pathname + (search.toString() ? "?" + search.toString() : "") + location.hash;
          history.replaceState(null, "", nextUrl);
          try {
            const confirmed = await confirmStripeSessionOnServer(returningSessionId);
            if (confirmed?.confirmed) showToast?.("Pagamento confirmado! Plano atualizado.");
          } catch {
            showToast?.("Estamos conferindo a confirma\xE7\xE3o do pagamento.", "amber");
          }
        }
      }
      const response = await fetch("/api/billing", { signal });
      const data = await response.json();
      if (!response.ok) throw new Error();
      latestBillingData = data;
      const canManage = window.currentUser?.canManageBilling === true || typeof currentUser !== "undefined" && currentUser?.canManageBilling === true;
      document.getElementById("billingAvailability").textContent = data.environment === "sandbox" && data.enabled ? "Ambiente de testes da Stripe. Nenhuma cobran\xE7a real." : !data.enabled ? "Pagamento temporariamente indispon\xEDvel." : "";
      const currentPlan = data.current_offer?.name || data.plans[data.plan]?.name || data.plan;
      document.getElementById("billingCurrentPlan").textContent = "Plano " + currentPlan;
      document.getElementById("billingValidity").textContent = data.plan === "free" ? "Sem cobran\xE7a" : data.usage?.grace_until ? "Acesso tempor\xE1rio at\xE9 " + planDate(data.usage.grace_until) : data.ends_at ? "Acesso pago at\xE9 " + planDate(data.ends_at) : "Acesso ativo";
      renderBillingUsage(data, canManage);
      renderBillingMigration(data.migration, canManage);
      document.getElementById("billingReview")?.classList.toggle("hidden", !data.review);
      document.getElementById("billingChangeActions")?.classList.toggle("hidden", !canManage || data.canceling_change || data.pending?.status !== "applied" || data.pending.plan === "free");
      const nextPlan = data.pending ? data.pending.name || data.plans[data.pending.plan]?.name : currentPlan;
      let nextLabel = "", nextDetails = "";
      if (data.canceling_change) {
        nextLabel = "Renova\xE7\xE3o desativada";
        nextDetails = "A Stripe est\xE1 confirmando o cancelamento da troca para o " + nextPlan + ".";
      } else if (data.pending?.status === "undoing") {
        nextLabel = "Desfazendo troca";
        nextDetails = "Aguardando a confirma\xE7\xE3o da Stripe.";
      } else if (data.pending?.status === "prepared") {
        nextLabel = "Troca em confirma\xE7\xE3o";
        nextDetails = "Aguardando a confirma\xE7\xE3o da troca para o " + nextPlan + ".";
      } else if (data.usage?.grace_until || data.status === "past_due") {
        nextLabel = "Pagamento pendente";
        nextDetails = "Atualize seu cart\xE3o ou confira a cobran\xE7a na Stripe.";
      } else if (data.plan !== "free" && data.renewal_canceled) {
        nextLabel = "Renova\xE7\xE3o desativada";
        nextDetails = "O plano termina ao fim do per\xEDodo pago, sem nova cobran\xE7a autom\xE1tica." + (data.ends_at ? " O Free come\xE7a em " + planDate(data.ends_at) + "." : "");
      } else if (data.pending && data.auto_renew) {
        nextLabel = "Troca agendada para o " + nextPlan;
        nextDetails = "Cobran\xE7a prevista " + (data.pending.amount == null ? "" : "de " + planMoney(data.pending.amount) + " ") + "para " + planDate(data.pending.effective_at) + ". O acesso muda ap\xF3s o pagamento.";
      } else if (data.auto_renew && data.ends_at && data.plan !== "free") {
        nextLabel = "Pr\xF3xima renova\xE7\xE3o do " + currentPlan;
        nextDetails = planDate(data.next_charge_at || data.ends_at);
      } else if (data.plan !== "free" && data.has_subscription) {
        nextLabel = "Renova\xE7\xE3o em confirma\xE7\xE3o";
        nextDetails = "Aguardando a atualiza\xE7\xE3o da Stripe.";
      }
      document.getElementById("billingNext")?.classList.toggle("hidden", !nextLabel);
      document.getElementById("billingNextLabel").textContent = nextLabel;
      document.getElementById("billingNextDetails").textContent = nextDetails;
      const portalActions = document.getElementById("billingPortalActions");
      const portalButton = document.getElementById("billingPortal");
      const pmButton = document.getElementById("billingUpdatePaymentMethod");
      const renewalButton = document.getElementById("billingRenewalAction");
      const canManageCustomer = Boolean(canManage && (data.can_open_portal || data.can_manage_payment_method));
      portalActions?.classList.toggle("hidden", !canManageCustomer);
      if (portalButton) portalButton.disabled = !data.can_open_portal || openingBillingPortal;
      if (pmButton) {
        pmButton.classList.toggle("hidden", !data.can_manage_payment_method);
        pmButton.disabled = !data.can_manage_payment_method || paymentMethodBusy;
      }
      if (renewalButton) {
        const showRenewal = Boolean(canManage && data.plan !== "free" && data.has_subscription && data.enabled && !data.canceling_change);
        renewalButton.classList.toggle("hidden", !showRenewal);
        renewalButton.textContent = data.renewal_canceled ? "Reativar renova\xE7\xE3o" : "Desativar renova\xE7\xE3o";
        renewalButton.disabled = !showRenewal;
      }
      for (const card of document.querySelectorAll("#planOffers [data-plan]")) {
        const tier = card.dataset.plan, plan = data.plans[tier];
        if (!plan) {
          card.hidden = true;
          continue;
        }
        const current = tier === data.plan && data.selected;
        const scheduled = data.pending?.plan === tier && data.pending.status === "applied";
        const freeUnavailable = tier === "free" && (data.can_select_free === false || data.can_select_free === void 0 && data.plan !== "free");
        const actions = card.querySelector(".pazo-plan-actions");
        const blocked = Boolean(scheduled || freeUnavailable || current && tier === "free");
        actions.dataset.blocked = String(blocked);
        actions.dataset.currentCycle = current && data.current_offer?.id === plan.id ? data.billing_cycle || "all" : current && !data.current_offer ? "all" : "";
        const hidden = blocked || actions.dataset.currentCycle === "all" || actions.dataset.currentCycle === document.getElementById("planOffers")?.dataset.cycle;
        actions.classList.toggle("hidden", hidden);
        for (const button of actions.querySelectorAll("button")) {
          button.disabled = blocked || !canManage || tier !== "free" && !data.enabled || Boolean(data.pending) || Boolean(data.migration) || data.review;
        }
        const badge = card.querySelector(".pazo-price-badge");
        badge.classList.toggle("hidden", !current && !scheduled);
        badge.textContent = current ? "Plano atual" : data.canceling_change ? "Cancelando troca" : "Troca agendada";
      }
      if (typeof location !== "undefined" && location.search) {
        const search = new URLSearchParams(location.search);
        const requestedPlan = search.get("checkout_plan");
        const requestedCycle = search.get("checkout_cycle");
        if (requestedPlan) {
          search.delete("checkout_plan");
          search.delete("checkout_cycle");
          const nextUrl = location.pathname + (search.toString() ? "?" + search.toString() : "") + location.hash;
          history.replaceState(null, "", nextUrl);
          if (requestedCycle === "monthly" || requestedCycle === "yearly") setPlanCycle(requestedCycle);
          void openPazoCheckout(requestedPlan);
        }
      }
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") return;
      const avail = document.getElementById("billingAvailability");
      if (avail) avail.textContent = "N\xE3o foi poss\xEDvel atualizar o plano. Recarregue para tentar novamente.";
      for (const button of document.querySelectorAll(".pazo-plan-actions button, #billingPortal")) {
        button.disabled = true;
      }
    }
  }
  function setPlanCycle(cycle) {
    const offers = document.getElementById("planOffers");
    if (!offers || offers.dataset.cycle === cycle) return;
    offers.dataset.cycle = cycle;
    for (const actions of offers.querySelectorAll(".pazo-plan-actions")) {
      actions.classList.toggle("hidden", actions.dataset.blocked === "true" || actions.dataset.currentCycle === "all" || actions.dataset.currentCycle === cycle);
    }
    if (typeof cancelAnimationFrame === "function" && planPriceFrame !== void 0) {
      cancelAnimationFrame(planPriceFrame);
    }
    const prices = Array.from(offers.querySelectorAll("[data-yearly][data-monthly]"), (element) => ({
      element,
      start: Number(element.dataset.value),
      end: Number(element.dataset[cycle])
    }));
    const display = (element, value) => {
      element.dataset.value = String(value);
      element.textContent = value.toLocaleString("pt-BR");
    };
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const { element, end } of prices) display(element, end);
      return;
    }
    let startedAt;
    function animate(now) {
      startedAt ??= now;
      const progress = Math.min((now - startedAt) / 320, 1);
      const eased = 1 - (1 - progress) ** 2;
      for (const { element, start, end } of prices) display(element, progress === 1 ? end : Math.round(start + (end - start) * eased));
      if (progress < 1) planPriceFrame = requestAnimationFrame(animate);
    }
    planPriceFrame = requestAnimationFrame(animate);
  }
  function destroyCheckoutElement() {
    try {
      activeCheckoutState?.paymentElement?.destroy?.();
    } catch {
    }
    try {
      activeCheckoutState?.paymentElement?.unmount?.();
    } catch {
    }
    const container = document.getElementById("billingPaymentElement");
    if (container) container.replaceChildren();
  }
  function closeBillingCheckoutModal(restoreFocus = true) {
    destroyCheckoutElement();
    activeCheckoutState = null;
    checkoutBusy = false;
    document.getElementById("billingCheckoutModal")?.classList.add("hidden");
    document.getElementById("billingPaymentElementWrap")?.classList.add("hidden");
    document.getElementById("billingCheckoutSummaryBox")?.classList.add("hidden");
    if (restoreFocus && checkoutOpener?.isConnected) checkoutOpener.focus();
    checkoutOpener = null;
  }
  async function billingPost(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) {
      throw Object.assign(new Error(result.error || "N\xE3o foi poss\xEDvel preparar o pagamento."), { code: result.code });
    }
    return result;
  }
  async function openPazoCheckout(plan, opener) {
    const modal = document.getElementById("billingCheckoutModal");
    const titleEl = document.getElementById("billingCheckoutTitle");
    const cycleBadge = document.getElementById("billingCheckoutCycleBadge");
    const summaryBox = document.getElementById("billingCheckoutSummaryBox");
    const summaryEl = document.getElementById("billingCheckoutSummary");
    const effectiveEl = document.getElementById("billingCheckoutEffective");
    const statusEl = document.getElementById("billingCheckoutStatus");
    const paymentWrap = document.getElementById("billingPaymentElementWrap");
    const submitBtn = document.getElementById("billingCheckoutSubmit");
    if (!modal || !titleEl || !statusEl || !submitBtn || !summaryBox || !summaryEl || !effectiveEl || !paymentWrap) return;
    checkoutOpener = opener || document.activeElement;
    destroyCheckoutElement();
    const cycle = document.getElementById("planOffers")?.dataset.cycle || "yearly";
    const planMeta = latestBillingData?.plans?.[plan];
    const planName = planMeta?.name || (plan === "pro" ? "Gestor / Solo" : plan === "ultra" ? "Ag\xEAncia" : "Free");
    titleEl.textContent = "Plano " + planName;
    if (cycleBadge) {
      cycleBadge.textContent = plan === "free" ? "Gratuito" : cycle === "yearly" ? "Anual" : "Mensal";
      cycleBadge.classList.remove("hidden");
    }
    summaryBox.classList.add("hidden");
    paymentWrap.classList.add("hidden");
    submitBtn.disabled = true;
    submitBtn.classList.remove("hidden");
    submitBtn.textContent = plan === "free" ? "Confirmar plano Free" : "Concluir pagamento";
    statusEl.textContent = plan === "free" ? "Conferindo condi\xE7\xF5es..." : "Preparando pagamento seguro...";
    modal.classList.remove("hidden");
    activeCheckoutState = { plan, cycle };
    if (plan === "free") {
      summaryEl.textContent = "Gr\xE1tis. Sem cobran\xE7a.";
      effectiveEl.textContent = "Ativa\xE7\xE3o imediata do plano Free com renova\xE7\xE3o mensal de cotas.";
      summaryBox.classList.remove("hidden");
      statusEl.textContent = "";
      submitBtn.disabled = false;
      return;
    }
    checkoutBusy = true;
    try {
      const conditions = await billingPost("/api/billing/preview", { plan, cycle });
      if (!activeCheckoutState || activeCheckoutState.plan !== plan || activeCheckoutState.cycle !== cycle) return;
      activeCheckoutState.preview = conditions;
      summaryEl.textContent = conditions.cycle === "yearly" ? `${planMoney(conditions.amount)} por ano (${planMoney(conditions.amount / 12)}/m\xEAs)` : `${planMoney(conditions.amount)} por m\xEAs`;
      effectiveEl.textContent = conditions.scheduled ? `Seu plano atual permanece at\xE9 ${planDate(conditions.effective_at)}. Pr\xF3xima cobran\xE7a prevista: ${planMoney(conditions.next_amount)} nessa data.` : "O plano come\xE7a ap\xF3s a confirma\xE7\xE3o do pagamento e renova automaticamente at\xE9 o cancelamento.";
      summaryBox.classList.remove("hidden");
      if (conditions.scheduled) {
        submitBtn.textContent = "Agendar troca de plano";
        submitBtn.disabled = false;
        statusEl.textContent = "Confira os detalhes e confirme o agendamento para o pr\xF3ximo ciclo.";
        return;
      }
      const session = await billingPost("/api/billing/checkout", {
        plan,
        cycle,
        ...conditions.offer_id ? { offer_id: conditions.offer_id } : {}
      });
      if (!activeCheckoutState || activeCheckoutState.plan !== plan) return;
      activeCheckoutState.sessionId = session.sessionId;
      await loadStripeJs();
      const stripe = window.Stripe?.(session.publishableKey);
      if (!stripe) throw new Error("Stripe.js indispon\xEDvel.");
      const sdk = await stripe.initCheckoutElementsSdk({
        clientSecret: session.clientSecret,
        elementsOptions: { appearance: stripeAppearance() }
      });
      const paymentElement = sdk.createPaymentElement();
      paymentElement.mount("#billingPaymentElement");
      activeCheckoutState.sdk = sdk;
      activeCheckoutState.paymentElement = paymentElement;
      paymentWrap.classList.remove("hidden");
      statusEl.textContent = session.environment === "sandbox" ? "Ambiente de testes da Stripe. Nenhuma cobran\xE7a real." : "Informe os dados de pagamento para liberar seu plano na hora.";
      submitBtn.disabled = false;
    } catch (error) {
      if (error.code === "PAYMENT_PENDING") {
        statusEl.textContent = "Pagamento j\xE1 em processamento. Aguardando confirma\xE7\xE3o...";
        void pollLocalConfirmation(plan, cycle);
        return;
      }
      statusEl.textContent = error.message || "N\xE3o foi poss\xEDvel preparar o pagamento.";
      submitBtn.disabled = true;
    } finally {
      checkoutBusy = false;
    }
  }
  async function pollLocalConfirmation(plan, cycle, sessionId) {
    const statusEl = document.getElementById("billingCheckoutStatus");
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        if (sessionId) {
          const confirmed = await confirmStripeSessionOnServer(sessionId);
          if (confirmed?.confirmed) {
            closeBillingCheckoutModal(false);
            showToast?.("Plano confirmado e ativo!");
            await loadBilling();
            return;
          }
        }
        const res = await fetch("/api/billing", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data.plan === plan && data.ends_at && (!data.billing_cycle || data.billing_cycle === cycle)) {
            closeBillingCheckoutModal(false);
            showToast?.("Plano confirmado e ativo!");
            await loadBilling();
            return;
          }
        }
      } catch {
      }
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
    if (statusEl) statusEl.textContent = "O pagamento est\xE1 em confirma\xE7\xE3o. Voc\xEA pode acompanhar o status na p\xE1gina Plano.";
  }
  async function submitBillingCheckout() {
    if (checkoutBusy || !activeCheckoutState) return;
    const submitBtn = document.getElementById("billingCheckoutSubmit");
    const statusEl = document.getElementById("billingCheckoutStatus");
    if (!submitBtn || !statusEl) return;
    checkoutBusy = true;
    submitBtn.disabled = true;
    const { plan, cycle, preview, sdk, sessionId } = activeCheckoutState;
    try {
      if (plan === "free") {
        await billingPost("/api/billing/free", {});
        closeBillingCheckoutModal(false);
        showToast?.("Plano Free selecionado.");
        await loadBilling();
        return;
      }
      if (preview?.scheduled) {
        const result2 = await billingPost("/api/billing/checkout", {
          plan,
          cycle,
          ...preview.offer_id ? { offer_id: preview.offer_id } : {},
          fingerprint: preview.fingerprint
        });
        closeBillingCheckoutModal(false);
        showToast?.(result2.effective_at ? "Troca agendada para " + planDate(result2.effective_at) + "." : "Troca agendada.");
        await loadBilling();
        return;
      }
      if (!sdk || !sessionId) throw new Error("Sess\xE3o de pagamento n\xE3o inicializada.");
      statusEl.textContent = "Processando pagamento...";
      const loaded = await sdk.loadActions();
      if (loaded?.type === "error" || loaded?.error || !loaded?.actions) {
        throw new Error(loaded?.error?.message || "N\xE3o foi poss\xEDvel preparar a confirma\xE7\xE3o.");
      }
      const result = await loaded.actions.confirm({ redirect: "if_required" });
      if (result?.error || result?.type === "error") {
        throw new Error(result?.error?.message || "N\xE3o foi poss\xEDvel concluir o pagamento. Confira os dados informados.");
      }
      statusEl.textContent = "Verificando confirma\xE7\xE3o na Stripe...";
      const confirmed = await confirmStripeSessionOnServer(sessionId);
      if (confirmed?.confirmed) {
        closeBillingCheckoutModal(false);
        showToast?.("Pagamento confirmado! Plano liberado.");
        await loadBilling();
        return;
      }
      statusEl.textContent = "Aguardando confirma\xE7\xE3o final do pagamento...";
      await pollLocalConfirmation(plan, cycle, sessionId);
    } catch (error) {
      statusEl.textContent = error.message || "N\xE3o foi poss\xEDvel concluir o pagamento.";
      submitBtn.disabled = false;
    } finally {
      checkoutBusy = false;
    }
  }
  function destroySetupElement() {
    try {
      activeSetupState?.paymentElement?.destroy?.();
    } catch {
    }
    try {
      activeSetupState?.paymentElement?.unmount?.();
    } catch {
    }
    const container = document.getElementById("billingSetupElement");
    if (container) container.replaceChildren();
  }
  function closePaymentMethodModal(restoreFocus = true) {
    destroySetupElement();
    activeSetupState = null;
    paymentMethodBusy = false;
    document.getElementById("billingPaymentMethodModal")?.classList.add("hidden");
    document.getElementById("billingSetupElementWrap")?.classList.add("hidden");
    if (restoreFocus && paymentMethodOpener?.isConnected) paymentMethodOpener.focus();
    paymentMethodOpener = null;
  }
  async function openPaymentMethodModal(opener) {
    const modal = document.getElementById("billingPaymentMethodModal");
    const statusEl = document.getElementById("billingPaymentMethodStatus");
    const wrap = document.getElementById("billingSetupElementWrap");
    const submitBtn = document.getElementById("billingPaymentMethodSubmit");
    if (!modal || !statusEl || !wrap || !submitBtn) return;
    paymentMethodOpener = opener || document.activeElement;
    destroySetupElement();
    wrap.classList.add("hidden");
    submitBtn.disabled = true;
    statusEl.textContent = "Preparando formul\xE1rio seguro da Stripe...";
    modal.classList.remove("hidden");
    paymentMethodBusy = true;
    try {
      const data = await billingPost("/api/billing/payment-method", {});
      await loadStripeJs();
      const stripe = window.Stripe?.(data.publishableKey);
      if (!stripe) throw new Error("Stripe.js indispon\xEDvel.");
      const elements = stripe.elements({
        clientSecret: data.clientSecret,
        appearance: stripeAppearance(),
        locale: "pt-BR"
      });
      const paymentElement = elements.create("payment");
      paymentElement.mount("#billingSetupElement");
      activeSetupState = { setupIntentId: data.setupIntentId, stripe, elements, paymentElement };
      wrap.classList.remove("hidden");
      statusEl.textContent = data.environment === "sandbox" ? "Ambiente de testes da Stripe. Informe um cart\xE3o de teste." : "Informe o novo cart\xE3o para futuras cobran\xE7as.";
      submitBtn.disabled = false;
    } catch (error) {
      statusEl.textContent = error.message || "N\xE3o foi poss\xEDvel carregar o formul\xE1rio.";
    } finally {
      paymentMethodBusy = false;
    }
  }
  async function submitPaymentMethodModal() {
    if (paymentMethodBusy || !activeSetupState) return;
    const submitBtn = document.getElementById("billingPaymentMethodSubmit");
    const statusEl = document.getElementById("billingPaymentMethodStatus");
    if (!submitBtn || !statusEl) return;
    paymentMethodBusy = true;
    submitBtn.disabled = true;
    statusEl.textContent = "Validando meio de pagamento...";
    try {
      const { stripe, elements, setupIntentId } = activeSetupState;
      const result = await stripe.confirmSetup({
        elements,
        redirect: "if_required",
        confirmParams: { return_url: location.href }
      });
      if (result?.error) throw new Error(result.error.message || "N\xE3o foi poss\xEDvel validar o cart\xE3o.");
      await billingPost("/api/billing/payment-method/confirm", { setup_intent_id: result?.setupIntent?.id || setupIntentId });
      closePaymentMethodModal(false);
      showToast?.("Meio de pagamento atualizado.");
      await loadBilling();
    } catch (error) {
      statusEl.textContent = error.message || "N\xE3o foi poss\xEDvel salvar o cart\xE3o.";
      submitBtn.disabled = false;
    } finally {
      paymentMethodBusy = false;
    }
  }
  async function toggleBillingRenewal(button) {
    const enable = Boolean(latestBillingData?.renewal_canceled);
    if (!enable && window.pazoUI?.confirmAction) {
      const confirmed = await window.pazoUI.confirmAction({
        title: "Desativar renova\xE7\xE3o autom\xE1tica?",
        message: "Seu acesso pago continua ativo at\xE9 o fim do per\xEDodo atual e nenhuma nova cobran\xE7a ser\xE1 feita.",
        action: "Desativar renova\xE7\xE3o",
        opener: button
      });
      if (!confirmed) return;
    }
    await changeBilling(
      button,
      "renewal",
      { enabled: enable },
      enable ? "Renova\xE7\xE3o autom\xE1tica reativada." : "Renova\xE7\xE3o autom\xE1tica desativada."
    );
  }
  async function openBillingPortal() {
    const button = document.getElementById("billingPortal");
    if (!button || openingBillingPortal || button.disabled) return;
    openingBillingPortal = true;
    button.disabled = true;
    try {
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      const data = await response.json();
      if (!response.ok || !data.url) throw new Error(data.error || "N\xE3o foi poss\xEDvel abrir o gerenciamento na Stripe.");
      window.location.assign(data.url);
    } catch (error) {
      showToast?.(error.message, "amber");
    } finally {
      openingBillingPortal = false;
      button.disabled = false;
    }
  }
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("billingCheckoutModal")?.classList.contains("hidden")) closeBillingCheckoutModal();
    if (!document.getElementById("billingPaymentMethodModal")?.classList.contains("hidden")) closePaymentMethodModal();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && document.body.dataset.view === "plan") void loadBilling();
  });
  Object.assign(window, {
    get openingBillingPortal() {
      return openingBillingPortal;
    },
    set openingBillingPortal(v) {
      openingBillingPortal = v;
    },
    quotaAmount,
    renderBillingUsage,
    renderBillingMigration,
    changeBilling,
    undoPlanChange,
    acceptPlanOffer,
    loadBilling,
    setPlanCycle,
    openPazoCheckout,
    closeBillingCheckoutModal,
    submitBillingCheckout,
    openPaymentMethodModal,
    closePaymentMethodModal,
    submitPaymentMethodModal,
    toggleBillingRenewal,
    openBillingPortal
  });
})();
