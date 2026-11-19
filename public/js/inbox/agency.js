"use strict";
(() => {
  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function channelTab(channel, page) {
    return `${channel}-${page}`;
  }
  function towerPath(userSlug, workspaceSlug = "", period = "") {
    const path = `/${encodeURIComponent(userSlug)}/home/torre-de-controle`;
    const query = new URLSearchParams();
    if (workspaceSlug) query.set("negocio", workspaceSlug);
    if (period && period !== "30d") query.set("periodo", period);
    return query.size ? path + "?" + query.toString() : path;
  }

  // src/http.ts
  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/agency-page.ts
  var node = (id) => document.getElementById(id);
  var field = (form, name) => form.querySelector(`[name="${name}"]`);
  var number = new Intl.NumberFormat("pt-BR");
  var money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  var date = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" });
  var dateTime = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  var reportsUrl = "/api/workspace/reports";
  var brandUrl = "/api/agency/branding";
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
  var brandingLoaded = false;
  var reports = [];
  var reportBusy = false;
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
    return "/" + encodeURIComponent(window.__PAZO_CONTEXT__?.userSlug ?? "") + "/" + encodeURIComponent(slug) + (tab ? "#" + tab : "");
  }
  function quotaMeter(used, limit, state = "ok") {
    const bar = limit === null ? "" : `<progress class="pazo-agency-meter" data-state="${state}" value="${limit === 0 ? 1 : Math.min(used, limit)}" max="${Math.max(limit, 1)}" aria-label="Uso de respostas"></progress>`;
    return `<span>${number.format(used)} / ${limit === null ? "sem teto" : number.format(limit)}</span>${bar}`;
  }
  var channels = ["whatsapp", "instagram"];
  var towerSelection = () => window.__PAZO_CONTEXT__?.tower;
  function overviewPath(slug = "") {
    const ui = window.__PAZO_CONTEXT__;
    const period = node("agencyPeriod").value;
    return towerPath(ui?.userSlug || "", slug, period);
  }
  function connectionPath(slug, channel) {
    return workspacePath(slug, channelTab(channel, "conexao"));
  }
  function channelHealth(row, channel) {
    const state = row[channel] ?? "unconfigured";
    const updatedAt = channel === "whatsapp" ? row.health_updated_at : row.instagram_updated_at;
    const failure = state === "disconnected" || state === "error";
    return `<span class="${failure ? "pazo-agency-critical" : ""}">${channelNames[channel]} \xB7 ${states[state]}</span>` + (updatedAt ? "<small>" + dateTime.format(/* @__PURE__ */ new Date(updatedAt.replace(" ", "T") + (updatedAt.includes("T") ? "" : "Z"))) + "</small>" : "");
  }
  function channelActions(row, channel) {
    const state = row[channel] ?? "unconfigured";
    const label = state === "unconfigured" ? "Conectar" : state === "connected" ? "Ver conex\xE3o" : "Reconectar";
    return `<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">${label} ${channelNames[channel]}</a>` + (channel === "whatsapp" && state !== "unconfigured" ? `<button class="pazo-text-button" type="button" data-agency-diagnose="${escapeHtml(row.slug)}">Verificar WhatsApp</button>` : "");
  }
  function renderWorkspaceDetails(row) {
    node("agencyScopeHeading").textContent = row.name;
    node("agencyWorkspaceOperation").innerHTML = `
    <ul class="pazo-agency-list">${channels.map((channel) => `<li>${channelHealth(row, channel)}<div class="pazo-agency-actions">${channelActions(row, channel)}</div></li>`).join("")}</ul>
    <div class="mt-3"><strong>Subcota do neg\xF3cio</strong> ${quotaMeter(row.quota.used, row.quota.limit, row.quota.state)}
    <div class="pazo-agency-actions">
      ${row.owns ? `<button class="pazo-text-button" type="button" data-agency-quota="${escapeHtml(row.slug)}">Editar teto</button>` : ""}
      <a class="pazo-text-button" href="${workspacePath(row.slug)}">Abrir painel do neg\xF3cio</a>
      <a class="pazo-text-button" href="${workspacePath(row.slug, "reports")}">Gerar relat\xF3rio</a>
    </div></div>`;
    node("agencyWorkspaceDetails").hidden = false;
    status("agencyStatus");
  }
  function renderRows() {
    if (!overview || towerSelection()?.workspaceSlug) return;
    const search = node("agencySearch").value.toLocaleLowerCase("pt-BR").trim();
    const filter = node("agencyFilter").value;
    const alerts = new Set(overview.alerts.map((alert) => alert.slug));
    const rows = overview.workspaces.filter((row) => row.name.toLocaleLowerCase("pt-BR").includes(search) && (filter !== "alerts" || alerts.has(row.slug)) && (filter !== "connected" || channels.some((channel) => row[channel] === "connected")) && (filter !== "paused" || row.ai_paused));
    node("agencyRows").innerHTML = rows.map((row) => {
      const slug = escapeHtml(row.slug);
      return `<tr><th scope="row"><a class="pazo-text-button" href="${overviewPath(row.slug)}">${escapeHtml(row.name)}</a>
      ${row.ai_paused ? "<small>IA pausada</small>" : ""}</th>
      <td>${channels.map((channel) => `<div>${channelHealth(row, channel)}</div>`).join("")}</td>
      <td>${number.format(row.metrics.leads)}<small>${number.format(row.metrics.paid)} via an\xFAncio</small></td>
      <td>${number.format(row.metrics.appointments)}<small>${number.format(row.metrics.confirmed)} confirmados</small></td>
      <td>${money.format(row.metrics.revenue_cents / 100)}<small>${number.format(row.metrics.sales)} vendas</small></td>
      <td>${quotaMeter(row.quota.used, row.quota.limit, row.quota.state)}
        ${row.quota.state !== "ok" ? "<small>" + states[row.quota.state] + "</small>" : ""}</td>
      <td><div class="pazo-agency-actions">
        ${channels.map((channel) => channelActions(row, channel)).join("")}
        ${row.owns ? `<button class="pazo-text-button" type="button" data-agency-quota="${slug}">Editar teto</button>` : ""}
        <a class="pazo-text-button" href="${workspacePath(row.slug, "reports")}">Gerar relat\xF3rio</a>
      </div></td></tr>`;
    }).join("");
    status("agencyStatus", rows.length ? "" : overview.workspaces.length ? "Nenhum neg\xF3cio corresponde aos filtros." : "Voc\xEA ainda n\xE3o gerencia nenhum neg\xF3cio.");
  }
  function renderOverview() {
    if (!overview) return;
    const totals = overview.totals;
    const metric = (label, value) => `<div><dl><dt>${label}</dt><dd>${value}</dd></dl></div>`;
    node("agencyMetrics").innerHTML = metric("Leads recebidos", number.format(totals.leads)) + metric("Leads de an\xFAncios", number.format(totals.paid)) + metric("Org\xE2nicos identificados", number.format(totals.organic)) + metric("Agendamentos criados", number.format(totals.appointments)) + metric("Confirma\xE7\xF5es", number.format(totals.confirmed)) + metric("Vendas registradas", number.format(totals.sales)) + metric("Receita registrada", money.format(totals.revenue_cents / 100));
    const pool = overview.pool;
    node("agencyPoolPanel").hidden = !pool;
    node("agencyBrandPanel").hidden = !pool;
    if (pool) {
      node("agencyPool").innerHTML = quotaMeter(pool.used, pool.limit) + `<p class="pazo-field-hint">${number.format(pool.allocated)} respostas em tetos configurados${pool.available !== null ? " \xB7 " + number.format(pool.available) + " dispon\xEDveis" : ""}
       ${pool.reset_at ? " \xB7 Renova em " + date.format(new Date(pool.reset_at)) : ""}</p>`;
    }
    const workspaces = new Map(overview.workspaces.map((row) => [row.slug, row]));
    node("agencyAlertPanel").hidden = !overview.alerts.length;
    node("agencyAlerts").innerHTML = overview.alerts.map((alert) => {
      const row = workspaces.get(alert.slug);
      if (!row) return "";
      const connection = alert.kind === "error" || alert.kind === "disconnected";
      const channel = "channel" in alert && alert.channel === "instagram" ? "instagram" : "whatsapp";
      return `<li><strong>${escapeHtml(row.name)}</strong><span class="${connection ? "pazo-agency-critical" : ""}">${connection ? channelNames[channel] + " \xB7 " : ""}${states[alert.kind]}</span>
      ${connection ? `<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">Reconectar ${channelNames[channel]}</a>` : row.owns ? `<button class="pazo-text-button" type="button" data-agency-quota="${escapeHtml(row.slug)}">Editar teto</button>` : ""}</li>`;
    }).join("");
    const scoped = towerSelection()?.workspaceSlug;
    if (scoped && overview.workspaces[0]) renderWorkspaceDetails(overview.workspaces[0]);
    else renderRows();
  }
  async function loadAgencyView(background = false) {
    if (background && (overviewRequest || node("agencyQuotaDialog").open || document.querySelector("#agencyRows button:disabled,#agencyWorkspaceDetails button:disabled"))) return;
    const selection = towerSelection();
    const scoped = Boolean(selection?.workspaceSlug || selection?.invalidSelection);
    node("agencyClientsPanel").hidden = scoped;
    const all = node("agencyAllWorkspaces");
    all.hidden = !scoped;
    all.href = overviewPath();
    if (scoped && !overview) node("agencyScopeHeading").textContent = "Neg\xF3cio selecionado";
    if (selection?.invalidSelection) {
      status("agencyStatus", "O endere\xE7o do neg\xF3cio \xE9 inv\xE1lido.");
      return;
    }
    overviewRequest?.abort();
    const controller = new AbortController();
    overviewRequest = controller;
    if (!overview) status("agencyStatus", scoped ? "Carregando neg\xF3cio\u2026" : "Carregando neg\xF3cios\u2026");
    try {
      const period = node("agencyPeriod").value;
      const path = selection?.workspaceSlug ? "/api/agency/workspaces/" + encodeURIComponent(selection.workspaceSlug) + "/overview" : "/api/agency/overview";
      const result = await (await request(path + "?period=" + encodeURIComponent(period), { signal: controller.signal })).json();
      if (controller.signal.aborted) return;
      if (JSON.stringify(overview) !== JSON.stringify(result) || node("agencyStatus").dataset.error) {
        overview = result;
        delete node("agencyStatus").dataset.error;
        renderOverview();
      }
      if (result.pool && !brandingLoaded) {
        brandingLoaded = true;
        await loadBranding().catch((error) => {
          brandingLoaded = false;
          status("agencyBrandStatus", message(error));
        });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (scoped) {
          overview = null;
          node("agencyMetrics").replaceChildren();
          node("agencyAlertPanel").hidden = true;
          node("agencyWorkspaceDetails").hidden = true;
          node("agencyScopeHeading").textContent = "Neg\xF3cio indispon\xEDvel";
        }
        node("agencyStatus").dataset.error = "true";
        status("agencyStatus", message(error));
      }
    } finally {
      if (overviewRequest === controller) overviewRequest = null;
    }
  }
  function editQuota(row) {
    quotaWorkspace = row;
    const form = node("agencyQuotaForm");
    field(form, "limit").value = row.quota.limit === null ? "" : String(row.quota.limit);
    status("agencyQuotaWorkspace", row.name);
    status("agencyQuotaStatus");
    node("agencyQuotaDialog").showModal();
  }
  async function diagnose(button, slug) {
    button.disabled = true;
    try {
      const r = await request("/api/clinic/whatsapp/diagnose", { method: "POST", headers: { "X-Workspace-Slug": slug } });
      const { summary } = await r.json();
      await loadAgencyView();
      window.showToast?.(summary === "ok" ? "Conex\xE3o verificada." : "Confira o diagn\xF3stico nas configura\xE7\xF5es do WhatsApp.", summary === "ok" ? "green" : "amber");
    } catch (error) {
      status("agencyStatus", message(error));
    } finally {
      button.disabled = false;
    }
  }
  async function loadBranding() {
    const branding = await (await request(brandUrl)).json();
    const form = node("agencyBrandForm");
    field(form, "agency_name").value = branding.agency_name ?? "";
    field(form, "accent_color").value = branding.accent_color ?? "";
    const logo = node("agencyLogoPreview");
    logo.hidden = !branding.has_logo;
    if (branding.has_logo) logo.src = brandUrl + "/logo?v=" + Date.now();
    else logo.removeAttribute("src");
    node("agencyRemoveLogo").hidden = !branding.has_logo;
  }
  function syncReportPeriod() {
    const form = node("workspaceReportForm");
    const type = field(form, "period_type").value;
    for (const field2 of form.querySelectorAll("[data-report-period]")) {
      const visible = field2.dataset.reportPeriod === type;
      const input = field2.querySelector("input");
      field2.hidden = !visible;
      input.disabled = !visible;
      input.required = visible;
    }
  }
  function reportFormData() {
    const form = node("workspaceReportForm");
    const values = new FormData(form);
    const sections = Object.fromEntries(["agenda", "campaigns", "funnel", "branding", "revenue"].map((key) => [key, values.has(key)]));
    return {
      period_type: values.get("period_type"),
      month: values.get("month"),
      start: values.get("start"),
      end: values.get("end"),
      expires_on: values.get("expires_on"),
      sections
    };
  }
  async function loadReportsView() {
    try {
      const { reports: links, modules } = await (await request(reportsUrl)).json();
      reports = links;
      for (const wrapper of document.querySelectorAll("[data-report-module]")) {
        wrapper.hidden = !modules[wrapper.dataset.reportModule];
        wrapper.querySelector("input").disabled = wrapper.hidden;
      }
      const list = node("workspaceReportLinks");
      list.innerHTML = reports.length ? reports.map((report) => {
        const active = !report.revoked_at && (!report.expires_at || Date.parse(report.expires_at) > Date.now());
        const type = report.revoked_at ? "Revogado" : active ? "Ativo" : "Expirado";
        const period = report.period_type === "rolling_30d" ? "\xDAltimos 30 dias m\xF3veis" : date.format(new Date(report.period_start)) + " a " + date.format(new Date(Date.parse(report.period_end) - 1));
        const id = escapeHtml(report.id);
        return `<li><strong>${period}</strong><span>${type} \xB7 ${number.format(report.view_count)} visualiza\xE7\xF5es
        ${report.last_viewed_at ? " \xB7 \xDAltima em " + dateTime.format(new Date(report.last_viewed_at)) : ""}</span>
        ${active ? `<a class="pazo-text-button" href="${escapeHtml(report.url)}" target="_blank" rel="noopener noreferrer">Abrir</a>
          <button type="button" class="pazo-text-button" data-report-copy="${id}">Copiar link</button>
          <button type="button" class="pazo-text-button" data-report-revoke="${id}">Revogar</button>` : ""}</li>`;
      }).join("") : "<li>Nenhum link criado.</li>";
    } catch (error) {
      status("workspaceReportStatus", message(error));
    }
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
  if (node("viewAgency")) {
    window.loadAgencyView = loadAgencyView;
    window.loadReportsView = loadReportsView;
    setInterval(() => {
      if (!document.hidden && document.body.dataset.view === "agency") void loadAgencyView(true);
    }, 1e4);
    const period = node("agencyPeriod");
    const selectedPeriod = new URLSearchParams(location.search).get("periodo");
    period.value = selectedPeriod && Array.from(period.options).some((option) => option.value === selectedPeriod) ? selectedPeriod : "30d";
    period.addEventListener("change", () => {
      if (towerSelection() && !towerSelection()?.invalidSelection) history.replaceState(null, "", overviewPath(towerSelection()?.workspaceSlug ?? ""));
      void loadAgencyView();
    });
    node("agencySearch").addEventListener("input", renderRows);
    node("agencyFilter").addEventListener("change", renderRows);
    node("viewAgency").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-agency-quota],button[data-agency-diagnose]");
      if (!button) return;
      if (button.dataset.agencyDiagnose) void diagnose(button, button.dataset.agencyDiagnose);
      else {
        const row = overview?.workspaces.find((item) => item.slug === button.dataset.agencyQuota);
        if (row?.owns) editQuota(row);
      }
    });
    node("agencyQuotaCancel").onclick = () => node("agencyQuotaDialog").close();
    setFormAction("agencyQuotaForm", async (form) => {
      if (!quotaWorkspace) return;
      const value = field(form, "limit").value;
      try {
        await request(
          "/api/agency/workspaces/" + encodeURIComponent(quotaWorkspace.slug) + "/quota",
          json("PATCH", { monthly_responses_limit: value === "" ? null : Number(value) })
        );
        node("agencyQuotaDialog").close();
        await loadAgencyView();
      } catch (error) {
        status("agencyQuotaStatus", message(error));
      }
    });
    setFormAction("agencyBrandForm", async (form) => {
      const data = new FormData(form);
      try {
        await request(brandUrl, json("PATCH", { agency_name: data.get("agency_name") || null, accent_color: data.get("accent_color") || null }));
        status("agencyBrandStatus", "Marca atualizada.");
      } catch (error) {
        status("agencyBrandStatus", message(error));
      }
    });
    setFormAction("agencyLogoForm", async (form) => {
      const file = field(form, "logo").files?.[0];
      if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 512 * 1024) {
        status("agencyBrandStatus", "Selecione um PNG, JPEG ou WebP de at\xE9 512 KB.");
        return;
      }
      try {
        await request(brandUrl + "/logo", { method: "POST", headers: { "Content-Type": file.type }, body: file });
        form.reset();
        await loadBranding();
        status("agencyBrandStatus", "Logo atualizado.");
      } catch (error) {
        status("agencyBrandStatus", message(error));
      }
    });
    const removeLogo = node("agencyRemoveLogo");
    removeLogo.onclick = async () => {
      removeLogo.disabled = true;
      try {
        await request(brandUrl + "/logo", { method: "DELETE" });
        await loadBranding();
        status("agencyBrandStatus", "Logo removido.");
      } catch (error) {
        status("agencyBrandStatus", message(error));
      } finally {
        removeLogo.disabled = false;
      }
    };
    const reportForm = node("workspaceReportForm");
    const month = field(reportForm, "month");
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format();
    const previousMonth = /* @__PURE__ */ new Date(today.slice(0, 7) + "-01T00:00:00Z");
    previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
    month.value = previousMonth.toISOString().slice(0, 7);
    reportForm.addEventListener("change", syncReportPeriod);
    const previewDialog = node("workspaceReportPreviewDialog");
    node("workspaceReportPreviewClose").onclick = () => previewDialog.close();
    const previewButton = node("workspaceReportPreview");
    previewButton.onclick = async () => {
      if (!reportForm.reportValidity() || reportBusy) return;
      previewButton.disabled = reportBusy = true;
      status("workspaceReportStatus");
      try {
        const response = await request(reportsUrl + "/preview", json("POST", reportFormData()));
        node("workspaceReportPreviewFrame").srcdoc = await response.text();
        previewDialog.showModal();
      } catch (error) {
        status("workspaceReportStatus", message(error));
      } finally {
        previewButton.disabled = reportBusy = false;
      }
    };
    setFormAction("workspaceReportForm", async () => {
      if (reportBusy) return;
      reportBusy = true;
      try {
        await request(reportsUrl, json("POST", reportFormData()));
        status("workspaceReportStatus", "Link gerado. Use \u201CCopiar link\u201D para compartilhar.");
        await loadReportsView();
      } catch (error) {
        status("workspaceReportStatus", message(error));
      } finally {
        reportBusy = false;
      }
    });
    node("workspaceReportLinks").addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-report-copy],button[data-report-revoke]");
      if (!button) return;
      const report = reports.find((item) => item.id === (button.dataset.reportCopy || button.dataset.reportRevoke));
      if (!report) return;
      button.disabled = true;
      try {
        if (button.dataset.reportCopy) {
          await navigator.clipboard.writeText(new URL(report.url, location.origin).href);
          status("workspaceReportStatus", "Link copiado.");
        } else if (window.confirm("Revogar este link? Quem o recebeu perder\xE1 acesso.")) {
          await request(reportsUrl + "/" + encodeURIComponent(report.id), { method: "DELETE" });
          status("workspaceReportStatus", "Link revogado.");
          await loadReportsView();
        }
      } catch (error) {
        status("workspaceReportStatus", message(error));
      } finally {
        button.disabled = false;
      }
    });
  }
})();
