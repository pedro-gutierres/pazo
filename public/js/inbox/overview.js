"use strict";
(() => {
  // src/shared/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function connectionTab(channel) {
    return channel + "-conexao";
  }

  // src/shared/http.ts
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/overview-page.ts
  var node = (id) => document.getElementById(id);
  var field = (form, name) => form.querySelector(`[name="${name}"]`);
  var number = new Intl.NumberFormat("pt-BR");
  var money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  var date = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });
  var dateTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  var states = {
    connected: "Conectado",
    disconnected: "Desconectado",
    error: "Falha na conex\xE3o",
    unconfigured: "Nunca configurado",
    unknown: "Aguardando verifica\xE7\xE3o",
    exhausted: "Sub-cota esgotada",
    warning: "Sub-cota acima de 80%"
  };
  var overview = null;
  var overviewRequest = null;
  var quotaWorkspace = null;
  async function request(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || "N\xE3o foi poss\xEDvel completar a solicita\xE7\xE3o.");
    }
    return response;
  }
  function json(method, body) {
    return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  }
  function status(id, text = "") {
    node(id).textContent = text;
  }
  function message(error) {
    return error instanceof Error ? error.message : "Falha na solicita\xE7\xE3o.";
  }
  function workspacePath(slug, tab) {
    return "/" + encodeURIComponent(window.__PAZO_CONTEXT__?.userSlug ?? "") + "/" + encodeURIComponent(slug) + "#" + (tab || "funis");
  }
  function quotaMeter(used, limit, state = "ok") {
    const bar = limit === null ? "" : `<progress class="pazo-overview-meter" data-state="${state}" value="${limit === 0 ? 1 : Math.min(used, limit)}" max="${Math.max(limit, 1)}" aria-label="Uso de respostas"></progress>`;
    return `<span>${number.format(used)} / ${limit === null ? "sem teto" : number.format(limit)}</span>${bar}`;
  }
  var channels = ["whatsapp", "instagram"];
  function connectionPath(slug, channel) {
    return workspacePath(slug, connectionTab(channel));
  }
  function channelHealth(row, channel) {
    const state = row[channel] ?? "unconfigured";
    const updatedAt = channel === "whatsapp" ? row.health_updated_at : row.instagram_updated_at;
    const failure = state === "disconnected" || state === "error";
    return `<span class="${failure ? "pazo-overview-critical" : ""}"><span class="pazo-channel-pill" data-channel-theme="${channel}"><i class="fa-brands fa-${channel}" aria-hidden="true"></i>${channelNames[channel]}</span> \xB7 ${states[state]}</span>` + (updatedAt ? "<small>" + dateTime.format(/* @__PURE__ */ new Date(updatedAt.replace(" ", "T") + (updatedAt.includes("T") ? "" : "Z"))) + "</small>" : "");
  }
  function channelActions(row, channel) {
    const state = row[channel] ?? "unconfigured";
    const label = state === "unconfigured" ? "Conectar" : state === "connected" ? "Ver conex\xE3o" : "Reconectar";
    return `<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">${label} ${channelNames[channel]}</a>`;
  }
  function renderRows() {
    if (!overview) return;
    const search = node("overviewSearch").value.toLocaleLowerCase("pt-BR").trim();
    const filter = node("overviewFilter").value;
    const alerts = new Set(overview.alerts.map((alert) => alert.slug));
    const rows = overview.workspaces.filter((row) => row.name.toLocaleLowerCase("pt-BR").includes(search) && (filter !== "alerts" || alerts.has(row.slug)) && (filter !== "connected" || channels.some((channel) => row[channel] === "connected")) && (filter !== "paused" || row.ai_paused));
    node("overviewRows").innerHTML = rows.map((row) => {
      const slug = escapeHtml(row.slug);
      return `<tr><th scope="row"><a class="pazo-text-button" href="${workspacePath(row.slug)}">${escapeHtml(row.name)}</a>
      ${row.ai_paused ? "<small>IA pausada</small>" : ""}</th>
      <td>${channels.map((channel) => `<div>${channelHealth(row, channel)}</div>`).join("")}</td>
      <td>${number.format(row.metrics.leads)}<small>${number.format(row.metrics.paid)} via an\xFAncio</small></td>
      <td>${number.format(row.metrics.appointments)}<small>${number.format(row.metrics.confirmed)} confirmados</small></td>
      <td>${money.format(row.metrics.revenue_cents / 100)}<small>${number.format(row.metrics.sales)} vendas</small></td>
      <td>${quotaMeter(row.quota.used, row.quota.limit, row.quota.state)}
        ${row.quota.state !== "ok" ? "<small>" + states[row.quota.state] + "</small>" : ""}</td>
      <td><div class="pazo-overview-actions">
        ${channels.map((channel) => channelActions(row, channel)).join("")}
        ${row.owns ? `<button class="pazo-text-button" type="button" data-overview-quota="${slug}">Editar teto</button>` : ""}
      </div></td></tr>`;
    }).join("");
    status("overviewStatus", rows.length ? "" : overview.workspaces.length ? "Nenhum neg\xF3cio corresponde aos filtros." : "Voc\xEA ainda n\xE3o gerencia nenhum neg\xF3cio.");
  }
  function renderOverview() {
    if (!overview) return;
    const totals = overview.totals;
    const metric = (label, value) => `<div><dl><dt>${label}</dt><dd>${value}</dd></dl></div>`;
    node("overviewMetrics").innerHTML = metric("Leads recebidos", number.format(totals.leads)) + metric("Leads de an\xFAncios", number.format(totals.paid)) + metric("Org\xE2nicos identificados", number.format(totals.organic)) + metric("Agendamentos criados", number.format(totals.appointments)) + metric("Confirma\xE7\xF5es", number.format(totals.confirmed)) + metric("Vendas registradas", number.format(totals.sales)) + metric("Receita registrada", money.format(totals.revenue_cents / 100));
    const pool = overview.pool;
    node("overviewPoolPanel").hidden = !pool;
    if (pool) {
      node("overviewPool").innerHTML = quotaMeter(pool.used, pool.limit) + `<p class="pazo-field-hint">${number.format(pool.allocated)} respostas em tetos configurados${pool.available !== null ? " \xB7 " + number.format(pool.available) + " dispon\xEDveis" : ""}
       ${pool.reset_at ? " \xB7 Renova em " + date.format(new Date(pool.reset_at)) : ""}</p>`;
    }
    const workspaces = new Map(overview.workspaces.map((row) => [row.slug, row]));
    node("overviewAlertPanel").hidden = !overview.alerts.length;
    node("overviewAlerts").innerHTML = overview.alerts.map((alert) => {
      const row = workspaces.get(alert.slug);
      if (!row) return "";
      const connection = alert.kind === "error" || alert.kind === "disconnected";
      const channel = "channel" in alert && alert.channel === "instagram" ? "instagram" : "whatsapp";
      return `<li><strong>${escapeHtml(row.name)}</strong><span class="${connection ? "pazo-overview-critical" : ""}">${connection ? channelNames[channel] + " \xB7 " : ""}${states[alert.kind]}</span>
      ${connection ? `<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">Reconectar ${channelNames[channel]}</a>` : row.owns ? `<button class="pazo-text-button" type="button" data-overview-quota="${escapeHtml(row.slug)}">Editar teto</button>` : ""}</li>`;
    }).join("");
    renderRows();
  }
  async function loadOverviewView(background = false) {
    if (background && (overviewRequest || node("overviewQuotaDialog").open || document.querySelector("#overviewRows button:disabled"))) return;
    overviewRequest?.abort();
    const controller = new AbortController();
    overviewRequest = controller;
    if (!overview) status("overviewStatus", "Carregando neg\xF3cios\u2026");
    try {
      const period = node("overviewPeriod").value;
      const result = await (await request("/api/overview?period=" + encodeURIComponent(period), { signal: controller.signal })).json();
      if (controller.signal.aborted) return;
      if (JSON.stringify(overview) !== JSON.stringify(result) || node("overviewStatus").dataset.error) {
        overview = result;
        delete node("overviewStatus").dataset.error;
        renderOverview();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        node("overviewStatus").dataset.error = "true";
        status("overviewStatus", message(error));
      }
    } finally {
      if (overviewRequest === controller) overviewRequest = null;
    }
  }
  function editQuota(row) {
    quotaWorkspace = row;
    const form = node("overviewQuotaForm");
    field(form, "limit").value = row.quota.limit === null ? "" : String(row.quota.limit);
    status("overviewQuotaWorkspace", row.name);
    status("overviewQuotaStatus");
    node("overviewQuotaDialog").showModal();
  }
  function setFormAction(id, action) {
    const form = node(id);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      try {
        await action(form);
      } finally {
        button.disabled = false;
      }
    });
  }
  if (node("viewOverview")) {
    window.loadOverviewView = loadOverviewView;
    setInterval(() => {
      if (!document.hidden && document.body.dataset.view === "overview") void loadOverviewView(true);
    }, 1e4);
    const period = node("overviewPeriod");
    period.value = "30d";
    period.addEventListener("change", () => {
      void loadOverviewView();
    });
    node("overviewSearch").addEventListener("input", renderRows);
    node("overviewFilter").addEventListener("change", renderRows);
    node("viewOverview").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-overview-quota]");
      if (!button) return;
      const row = overview?.workspaces.find((item) => item.slug === button.dataset.overviewQuota);
      if (row?.owns) editQuota(row);
    });
    node("overviewQuotaCancel").onclick = () => node("overviewQuotaDialog").close();
    setFormAction("overviewQuotaForm", async (form) => {
      if (!quotaWorkspace) return;
      const value = field(form, "limit").value;
      try {
        await request(
          "/api/overview/workspaces/" + encodeURIComponent(quotaWorkspace.slug) + "/quota",
          json("PATCH", { monthly_responses_limit: value === "" ? null : Number(value) })
        );
        node("overviewQuotaDialog").close();
        await loadOverviewView();
      } catch (error) {
        status("overviewQuotaStatus", message(error));
      }
    });
  }
})();
