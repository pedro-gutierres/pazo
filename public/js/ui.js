"use strict";
(() => {
  // src/client/confirmation-ui.ts
  var dialog;
  var confirming = false;
  var pending = /* @__PURE__ */ new Set();
  function confirmAction(options) {
    if (confirming) return Promise.resolve(false);
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "pazoConfirmDialog";
      dialog.className = "pazo-card pazo-confirm-dialog";
      dialog.setAttribute("aria-labelledby", "pazoConfirmTitle");
      dialog.innerHTML = `
      <h2 id="pazoConfirmTitle"></h2>
      <p id="pazoConfirmMessage" class="pazo-description" hidden></p>
      <div class="pazo-confirm-actions">
        <button type="button" class="pazo-secondary" data-confirm-cancel>Cancelar</button>
        <button type="button" class="pazo-primary" data-confirm-accept></button>
      </div>`;
      const modal2 = dialog;
      modal2.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => modal2.close("cancel"));
      modal2.querySelector("[data-confirm-accept]")?.addEventListener("click", () => modal2.close("confirm"));
      modal2.addEventListener("cancel", (event) => {
        event.preventDefault();
        if (modal2.open) modal2.close("cancel");
      });
      document.body.append(modal2);
    }
    const modal = dialog;
    const opener = options.opener ?? document.activeElement;
    const title = modal.querySelector("#pazoConfirmTitle");
    const message = document.getElementById("pazoConfirmMessage");
    const accept = modal.querySelector("[data-confirm-accept]");
    title.textContent = options.title;
    message.textContent = options.message ?? "";
    message.hidden = !options.message;
    if (message.hidden) modal.removeAttribute("aria-describedby");
    else modal.setAttribute("aria-describedby", message.id);
    accept.textContent = options.action;
    accept.classList.toggle("pazo-danger-action", options.danger === true);
    modal.returnValue = "";
    if (typeof modal.showModal !== "function") return Promise.resolve(false);
    confirming = true;
    return new Promise((resolve) => {
      const finish = () => {
        confirming = false;
        resolve(modal.returnValue === "confirm");
        queueMicrotask(() => {
          if (!confirming && (document.activeElement?.tagName === "BODY" || modal.contains(document.activeElement)) && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        });
      };
      modal.addEventListener("close", finish, { once: true });
      try {
        modal.showModal();
      } catch {
        modal.removeEventListener("close", finish);
        finish();
        return;
      }
      modal.querySelector("[data-confirm-cancel]").focus();
    });
  }
  async function runConfirmedAction(options, perform) {
    const key = options.title;
    if (pending.has(key)) return;
    pending.add(key);
    try {
      if (await confirmAction(options)) await perform();
    } finally {
      pending.delete(key);
    }
  }

  // src/client/form-ui.ts
  var errors = /* @__PURE__ */ new Map();
  var hiddenSection = "[hidden], .hidden, [inert]";
  var autofillFields = "textarea,select,input:not([type]),input:is([type=text],[type=search],[type=email],[type=url],[type=tel],[type=password],[type=number],[type=date],[type=time],[type=datetime-local],[type=month],[type=week])";
  var nextErrorId = 0;
  function isFormField(element) {
    return element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
  }
  function refreshForms(root = document) {
    for (const element of root.querySelectorAll("form," + autofillFields)) {
      if (element.getAttribute("autocomplete") !== "off") element.setAttribute("autocomplete", "off");
      if (element instanceof HTMLFormElement && element.method !== "dialog") element.noValidate = true;
    }
    for (const [field, error] of errors) {
      if (!field.isConnected || field.closest(hiddenSection) || error.resolved()) clearFieldError(field);
    }
  }
  function fieldTarget(field) {
    return field.closest(".pazo-control")?.querySelector(".pazo-control-trigger") ?? field;
  }
  function fieldAnchor(field) {
    return field.closest("[data-pazo-field-group], .pazo-password-field") ?? field.closest(".pazo-control") ?? field;
  }
  function describes(target, id, add) {
    const ids = new Set(target.getAttribute("aria-describedby")?.split(/\s+/).filter(Boolean));
    if (add) ids.add(id);
    else ids.delete(id);
    if (ids.size) target.setAttribute("aria-describedby", [...ids].join(" "));
    else target.removeAttribute("aria-describedby");
  }
  function clearFieldError(field) {
    const error = errors.get(field);
    if (!error) return;
    describes(error.target, error.message.id, false);
    error.target.removeAttribute("aria-invalid");
    error.message.remove();
    errors.delete(field);
  }
  function showFieldError({ field, message, resolved = () => field.validity.valid }) {
    let error = errors.get(field);
    const target = fieldTarget(field);
    if (error && error.target !== target) {
      clearFieldError(field);
      error = void 0;
    }
    if (!error) {
      const element = document.createElement("p");
      element.id = "pazo-field-error-" + ++nextErrorId;
      element.className = "pazo-error pazo-field-error";
      element.setAttribute("aria-live", "polite");
      const anchor = fieldAnchor(field);
      anchor.parentNode?.insertBefore(element, anchor.nextSibling);
      error = { message: element, target, resolved };
      errors.set(field, error);
      describes(target, element.id, true);
      target.setAttribute("aria-invalid", "true");
    }
    error.resolved = resolved;
    if (error.message.textContent !== message) error.message.textContent = message;
  }
  function showFieldErrors(issues) {
    for (const issue of issues) {
      let details = issue.field.closest("details:not([open])");
      while (details) {
        details.setAttribute("open", "");
        details = details.parentElement?.closest("details:not([open])");
      }
      showFieldError(issue);
    }
    if (issues.length) fieldTarget(issues[0].field).focus();
    return issues.length === 0;
  }
  function messageFor(field) {
    const { validity } = field;
    const type = field instanceof HTMLInputElement ? field.type : field.tagName.toLowerCase();
    if (validity.valueMissing) {
      if (field.dataset.requiredMessage) return field.dataset.requiredMessage;
      if (type === "select" || type === "radio" || type === "checkbox") return "Selecione uma op\xE7\xE3o.";
      if (type === "date") return "Selecione uma data.";
      if (type === "time") return "Selecione um hor\xE1rio.";
      if (type === "email") return "Informe seu e-mail.";
      if (type === "password") return "Informe a senha.";
      if (type === "file") return "Selecione um arquivo.";
      return "Preencha este campo.";
    }
    if (validity.typeMismatch) return type === "email" ? "Informe um e-mail v\xE1lido." : "Informe um endere\xE7o v\xE1lido.";
    if (validity.patternMismatch) return field.dataset.patternMessage || "Use o formato indicado para este campo.";
    if (validity.tooShort) return "Use pelo menos " + field.getAttribute("minlength") + " caracteres.";
    if (validity.tooLong) return "Use no m\xE1ximo " + field.getAttribute("maxlength") + " caracteres.";
    if (validity.badInput) return type === "number" ? "Informe um n\xFAmero v\xE1lido." : "Informe um valor v\xE1lido.";
    const limit = validity.rangeUnderflow ? "min" : validity.rangeOverflow ? "max" : null;
    if (limit) {
      const value = field.getAttribute(limit);
      if (type === "date" || type === "time" || type === "month") return "Escolha um valor dentro do per\xEDodo permitido.";
      return "Informe um valor " + (limit === "min" ? "maior" : "menor") + " ou igual a " + value + ".";
    }
    if (validity.stepMismatch) return "Informe um valor no intervalo permitido.";
    return "Revise o valor deste campo.";
  }
  function validateField(field, customMessage) {
    if (!field.willValidate || field.validity.valid) {
      clearFieldError(field);
      return true;
    }
    return showFieldErrors([{ field, message: customMessage || messageFor(field) }]);
  }
  function validateForm(form) {
    const issues = [];
    const radioGroups = /* @__PURE__ */ new Set();
    for (const field of Array.from(form.elements)) {
      if (!isFormField(field)) continue;
      if (!field.willValidate || field.closest(hiddenSection) || field.validity.valid) {
        if (errors.get(field)?.resolved() || field.closest(hiddenSection)) clearFieldError(field);
        continue;
      }
      if (field instanceof HTMLInputElement && field.type === "radio" && field.name) {
        if (radioGroups.has(field.name)) continue;
        radioGroups.add(field.name);
      }
      issues.push({ field, message: messageFor(field) });
    }
    return showFieldErrors(issues);
  }
  function formError(scope, text = "") {
    if (!scope) return;
    let status = scope.querySelector("[data-pazo-form-error]");
    if (!status && text) {
      status = document.createElement("p");
      status.setAttribute("role", "alert");
      status.dataset.pazoFormError = "";
      status.className = "pazo-error pazo-note";
      scope.append(status);
    }
    if (status) {
      status.textContent = text;
      status.hidden = !text;
    }
  }
  function initFormEvents() {
    document.addEventListener("focusin", (event) => {
      const field = event.target;
      if (isFormField(field) && field.matches(autofillFields)) field.setAttribute("autocomplete", "off");
    });
    document.addEventListener("submit", (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.method === "dialog" || event.submitter?.hasAttribute("formnovalidate")) return;
      if (!validateForm(form)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
    document.addEventListener("invalid", (event) => {
      const field = event.target;
      if (!(field instanceof Element) || !isFormField(field)) return;
      event.preventDefault();
      if (!field.closest(hiddenSection)) showFieldError({ field, message: messageFor(field) });
    }, true);
    function update(event) {
      const target = event.target;
      if (!(target instanceof Element) || !isFormField(target)) return;
      for (const [field, error] of errors) {
        if ((field === target || field.form === target.form) && error.resolved()) clearFieldError(field);
      }
    }
    document.addEventListener("input", update);
    document.addEventListener("change", update);
    document.addEventListener("reset", (event) => {
      for (const field of errors.keys()) if (field.form === event.target) clearFieldError(field);
    });
  }

  // src/client/ui.ts
  (() => {
    const controls = /* @__PURE__ */ new Map();
    let active = null, refreshQueued = false, serial = 0;
    let helpCloseTimer;
    const chevron = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 8 4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const calendarIcon = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="13" height="12" rx="2" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 3v3m7-3v3m-10 3h13" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    const clockIcon = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M10 6v4l2.5 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    const node = (tag, className, text) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text !== void 0) element.textContent = text;
      return element;
    };
    const button = (text, className, action) => {
      const element = node("button", className, String(text));
      element.type = "button";
      if (action) element.addEventListener("click", action);
      return element;
    };
    const two = (value) => String(value).padStart(2, "0");
    const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(/* @__PURE__ */ new Date());
    const dayValue = (date) => date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate());
    const fromDay = (value) => {
      const parts = value.split("-").map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2], 12);
    };
    const normalize = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    function labelFor(input) {
      if (controls.has(input)) return controls.get(input).label;
      if (input.getAttribute("aria-label")) return input.getAttribute("aria-label");
      const label = input.labels && input.labels[0] || input.parentElement?.querySelector("label");
      if (label) {
        const copy = label.cloneNode(true);
        copy.querySelectorAll("input,select,textarea,button,.pazo-control,.pazo-field-error,small").forEach((element) => element.remove());
        const text = copy.textContent?.replace(/\s+/g, " ").trim();
        if (text) return text;
      }
      return input.getAttribute("data-label") || input.title || "Selecionar op\xE7\xE3o";
    }
    function close(restoreFocus = false) {
      if (!active) return;
      window.clearTimeout(helpCloseTimer);
      const current = active;
      active = null;
      current.popup.remove();
      current.trigger.setAttribute("aria-expanded", "false");
      current.trigger.removeAttribute("aria-controls");
      if (current.trigger.getAttribute("aria-describedby") === current.popup.id) current.trigger.removeAttribute("aria-describedby");
      if (restoreFocus && current.trigger.isConnected) current.trigger.focus();
    }
    function position() {
      if (!active) return;
      const { trigger, popup } = active;
      if (!trigger.isConnected || trigger.disabled || !trigger.getClientRects().length) {
        close();
        return;
      }
      const rect = trigger.getBoundingClientRect();
      let preferredWidth = Math.max(rect.width, 200);
      if (popup.classList.contains("pazo-picker")) preferredWidth = 306;
      if (trigger.hasAttribute("data-pazo-help-hover")) preferredWidth = 310;
      const width = Math.min(preferredWidth, window.innerWidth - 24);
      popup.style.width = width + "px";
      const height = popup.offsetHeight;
      const below = rect.bottom + 7;
      const top = below + height <= window.innerHeight - 12 ? below : Math.max(12, rect.top - height - 7);
      popup.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + "px";
      popup.style.top = top + "px";
      popup.style.maxHeight = Math.max(140, window.innerHeight - 24) + "px";
    }
    function mount(trigger, popup, role, label) {
      close();
      popup.id = "pazo-popup-" + ++serial;
      popup.setAttribute("role", role);
      if (label) popup.setAttribute("aria-label", label);
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", popup.id);
      if (role === "tooltip") trigger.setAttribute("aria-describedby", popup.id);
      document.body.append(popup);
      active = { trigger, popup };
      refreshForms(popup);
      position();
      return popup;
    }
    function commit(input, value) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      refresh();
      close(true);
    }
    function optionKeys(event, container) {
      const options = [...container.querySelectorAll("button:not(:disabled)")];
      if (!options.length) return;
      let index = options.indexOf(document.activeElement);
      if (event.key === "ArrowDown") index = Math.min(index + 1, options.length - 1);
      else if (event.key === "ArrowUp") index = Math.max(index - 1, 0);
      else if (event.key === "Home") index = 0;
      else if (event.key === "End") index = options.length - 1;
      else return;
      event.preventDefault();
      options[index].focus();
    }
    function openSelect(input, trigger, query = "") {
      if (input.disabled) return;
      const popup = node("div", "pazo-popover");
      const list = node("div", "pazo-option-list");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", labelFor(input));
      const searchable = input.options.length > 7;
      let search;
      function render() {
        list.replaceChildren();
        let count = 0;
        for (const option of Array.from(input.options)) {
          if (option.hidden || !normalize(option.textContent || "").includes(normalize(search ? search.value : query))) continue;
          if (option.hasAttribute("data-divider-before") && list.children.length) {
            const divider = node("hr", "pazo-option-divider");
            divider.setAttribute("role", "presentation");
            list.append(divider);
          }
          const item = button("", "pazo-option", () => commit(input, option.value));
          item.append(node("span", "", option.textContent || ""), node("span", "", option.selected ? "\u2713" : ""));
          item.setAttribute("role", "option");
          item.setAttribute("aria-selected", String(option.selected));
          item.disabled = option.disabled || option.parentElement?.disabled === true;
          list.append(item);
          count++;
        }
        if (!count) list.append(node("p", "pazo-empty-options", "Nenhuma op\xE7\xE3o encontrada."));
        position();
      }
      if (searchable) {
        search = node("input", "pazo-popover-search");
        search.type = "search";
        search.placeholder = "Buscar op\xE7\xE3o";
        search.setAttribute("aria-label", "Buscar op\xE7\xE3o");
        search.value = query;
        search.addEventListener("input", render);
        search.addEventListener("keydown", (event) => optionKeys(event, list));
        popup.append(search);
      }
      popup.append(list);
      list.addEventListener("keydown", (event) => optionKeys(event, list));
      mount(trigger, popup, "dialog", labelFor(input));
      render();
      if (search) search.focus();
      else (list.querySelector("[aria-selected=true]") || list.querySelector("button:not(:disabled)"))?.focus();
      list.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    }
    function openCalendar(input, trigger) {
      if (input.disabled) return;
      let selected = input.value || today();
      let focusDay = selected;
      let month = fromDay(selected);
      month.setDate(1);
      const popup = node("div", "pazo-popover pazo-picker");
      function allowed(value) {
        return (!input.min || value >= input.min) && (!input.max || value <= input.max);
      }
      function render(focus = false) {
        popup.replaceChildren();
        const head = node("div", "pazo-picker-head");
        head.append(node("span", "pazo-picker-title", month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })));
        const nav = node("div", "pazo-picker-nav");
        for (const [step, text, label] of [[-1, "\u2039", "M\xEAs anterior"], [1, "\u203A", "Pr\xF3ximo m\xEAs"]]) {
          const control = button(text, "", () => {
            month.setMonth(month.getMonth() + step);
            focusDay = dayValue(month);
            render();
          });
          control.setAttribute("aria-label", label);
          nav.append(control);
        }
        head.append(nav);
        popup.append(head);
        const grid = node("div", "pazo-calendar-grid");
        grid.setAttribute("role", "group");
        grid.setAttribute("aria-label", "Dias do m\xEAs");
        for (const day of ["D", "S", "T", "Q", "Q", "S", "S"]) grid.append(node("span", "pazo-weekday", day));
        for (let index = 0; index < month.getDay(); index++) grid.append(node("span"));
        const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        for (let day = 1; day <= last; day++) {
          const date = new Date(month.getFullYear(), month.getMonth(), day, 12);
          const value = dayValue(date);
          const control = button(day, "pazo-day", () => commit(input, value));
          control.dataset.date = value;
          control.dataset.today = String(value === today());
          control.tabIndex = value === focusDay ? 0 : -1;
          control.setAttribute("aria-label", date.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
          control.setAttribute("aria-pressed", String(value === input.value));
          control.disabled = !allowed(value);
          control.addEventListener("keydown", (event) => {
            const offsetMap = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
            const offset = offsetMap[event.key];
            if (event.key === "PageUp" || event.key === "PageDown") {
              event.preventDefault();
              month.setMonth(month.getMonth() + (event.key === "PageUp" ? -1 : 1));
              focusDay = dayValue(month);
              render(true);
              return;
            }
            if (offset === void 0) return;
            event.preventDefault();
            const next = fromDay(value);
            next.setDate(next.getDate() + offset);
            focusDay = dayValue(next);
            month = new Date(next.getFullYear(), next.getMonth(), 1, 12);
            render(true);
          });
          grid.append(control);
        }
        popup.append(grid);
        const footer = node("div", "pazo-picker-footer");
        const todayButton = button("Hoje", "pazo-text-button", () => commit(input, today()));
        todayButton.disabled = !allowed(today());
        footer.append(todayButton);
        if (!input.required) footer.append(button("Limpar", "pazo-text-button", () => commit(input, "")));
        popup.append(footer);
        position();
        if (focus) (grid.querySelector('[data-date="' + focusDay + '"]:not(:disabled)') || grid.querySelector("button:not(:disabled)"))?.focus();
      }
      mount(trigger, popup, "dialog", "Escolher data");
      render(true);
    }
    function openTime(input, trigger) {
      if (input.disabled) return;
      const [initialHour, initialMinute] = (input.value || "09:00").split(":").map(Number);
      let hour = initialHour, minute = initialMinute;
      const popup = node("div", "pazo-popover pazo-picker");
      const head = node("div", "pazo-picker-head");
      const exact = node("input", "pazo-time-exact");
      exact.type = "text";
      exact.inputMode = "numeric";
      exact.maxLength = 5;
      exact.setAttribute("aria-label", "Hor\xE1rio no formato horas e minutos");
      head.append(node("span", "pazo-picker-title", "Escolher hor\xE1rio"), exact);
      popup.append(head);
      const columns = node("div", "pazo-time-columns");
      const lists = [];
      function sync2() {
        exact.value = two(hour) + ":" + two(minute);
        for (let column = 0; column < lists.length; column++) {
          for (const item of Array.from(lists[column].querySelectorAll("button"))) {
            item.setAttribute("aria-pressed", String(Number(item.dataset.value) === (column ? minute : hour)));
          }
        }
      }
      for (const [title, limit] of [["Hora", 24], ["Minuto", 60]]) {
        const column = node("div");
        column.append(node("p", "pazo-time-column-title", title));
        const list = node("div", "pazo-time-list");
        list.setAttribute("role", "group");
        list.setAttribute("aria-label", title);
        for (let value = 0; value < limit; value++) {
          const item = button(two(value), "pazo-time-option", () => {
            if (limit === 24) hour = value;
            else minute = value;
            sync2();
          });
          item.dataset.value = String(value);
          item.setAttribute("aria-label", value + (limit === 24 ? " horas" : " minutos"));
          list.append(item);
        }
        list.addEventListener("keydown", (event) => optionKeys(event, list));
        lists.push(list);
        column.append(list);
        columns.append(column);
      }
      popup.append(columns);
      const error = node("p", "pazo-error");
      error.setAttribute("aria-live", "polite");
      popup.append(error);
      function apply() {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(exact.value)) {
          error.textContent = "Use um hor\xE1rio entre 00:00 e 23:59.";
          exact.focus();
          return;
        }
        if (input.min && exact.value < input.min || input.max && exact.value > input.max) {
          error.textContent = "Escolha um hor\xE1rio dentro do per\xEDodo dispon\xEDvel.";
          return;
        }
        commit(input, exact.value);
      }
      exact.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          apply();
        }
      });
      const footer = node("div", "pazo-picker-footer");
      footer.append(!input.required ? button("Limpar", "pazo-text-button", () => commit(input, "")) : node("span"));
      footer.append(button("Usar hor\xE1rio", "pazo-primary", apply));
      popup.append(footer);
      mount(trigger, popup, "dialog", "Escolher hor\xE1rio");
      sync2();
      for (const list of lists) list.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "center" });
      exact.focus();
      exact.select();
    }
    function upgrade(input) {
      if (controls.has(input) || input.multiple || input.hasAttribute("data-native")) return;
      const kind = input.tagName === "SELECT" ? "select" : input.type;
      const label = labelFor(input), wrapper = node("span", "pazo-control");
      wrapper.dataset.for = input.id || "";
      const trigger = button("", "pazo-control-trigger");
      const text = node("span");
      trigger.append(text);
      trigger.insertAdjacentHTML("beforeend", kind === "date" ? calendarIcon : kind === "time" ? clockIcon : chevron);
      trigger.setAttribute("aria-label", label);
      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.setAttribute("aria-expanded", "false");
      input.parentNode?.insertBefore(wrapper, input);
      wrapper.append(input, trigger);
      input.classList.add("pazo-native-control");
      input.tabIndex = -1;
      input.setAttribute("aria-hidden", "true");
      const control = { input, wrapper, trigger, text, kind, label };
      controls.set(input, control);
      trigger.addEventListener("click", () => {
        if (active?.trigger === trigger) {
          close(true);
          return;
        }
        if (kind === "select") openSelect(input, trigger);
        else if (kind === "date") openCalendar(input, trigger);
        else openTime(input, trigger);
      });
      trigger.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          trigger.click();
        }
      });
      input.addEventListener("change", () => sync(control));
      sync(control);
    }
    function sync(control) {
      const { input, trigger, text, kind } = control;
      if (trigger.disabled !== input.disabled) trigger.disabled = input.disabled;
      let value = "";
      if (kind === "select") value = input.selectedOptions[0]?.textContent || "Selecione";
      else if (kind === "date") value = input.value ? fromDay(input.value).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).replaceAll(".", "") : "Escolher data";
      else value = input.value || "Escolher hor\xE1rio";
      if (text.textContent !== value) text.textContent = value;
      if (trigger.dataset.empty !== String(!input.value)) trigger.dataset.empty = String(!input.value);
      const name = labelFor(input);
      const accessible = name + ": " + value;
      if (trigger.getAttribute("aria-label") !== accessible) trigger.setAttribute("aria-label", accessible);
    }
    function refresh() {
      refreshQueued = false;
      document.querySelectorAll("select,input[type=date],input[type=time]").forEach((el) => upgrade(el));
      for (const [input, control] of controls) {
        if (!input.isConnected) controls.delete(input);
        else sync(control);
      }
      refreshForms();
      if (active) position();
    }
    function queueRefresh() {
      if (!refreshQueued) {
        refreshQueued = true;
        requestAnimationFrame(refresh);
      }
    }
    document.addEventListener("pointerdown", (event) => {
      if (active && !active.popup.contains(event.target) && !active.trigger.contains(event.target)) close();
    });
    document.addEventListener("focusin", (event) => {
      if (active && !active.popup.contains(event.target) && !active.trigger.contains(event.target)) close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && active) {
        event.preventDefault();
        close(!active.hoverHelp);
      } else if (event.key === "Tab" && active && !active.popup.contains(event.target)) close();
    });
    function openHelp(help, hoverHelp = false) {
      mount(help, node("div", "pazo-popover pazo-help-content", help.dataset.pazoHelp), "tooltip");
      if (active) active.hoverHelp = hoverHelp;
    }
    document.addEventListener("pointerover", (event) => {
      if (event.pointerType !== "mouse" || active && !active.hoverHelp) return;
      const target = event.target;
      if (active?.popup.contains(target)) {
        window.clearTimeout(helpCloseTimer);
        return;
      }
      const help = target.closest("[data-pazo-help][data-pazo-help-hover]");
      if (!help || help.contains(event.relatedTarget)) return;
      window.clearTimeout(helpCloseTimer);
      if (active?.trigger !== help) openHelp(help, true);
    });
    document.addEventListener("pointerout", (event) => {
      if (event.pointerType !== "mouse" || !active?.hoverHelp) return;
      const { trigger, popup } = active;
      if (!trigger.contains(event.target) && !popup.contains(event.target)) return;
      if (trigger.contains(event.relatedTarget) || popup.contains(event.relatedTarget)) return;
      window.clearTimeout(helpCloseTimer);
      helpCloseTimer = window.setTimeout(() => close(), 200);
    });
    document.addEventListener("click", (event) => {
      const help = event.target.closest("[data-pazo-help]");
      if (!help) return;
      if (active?.trigger === help) {
        if (active.hoverHelp) {
          window.clearTimeout(helpCloseTimer);
          active.hoverHelp = false;
        } else close(true);
        return;
      }
      openHelp(help);
    });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", () => {
      if (active && !active.popup.contains(document.activeElement)) position();
    }, true);
    function init() {
      refresh();
      new MutationObserver(queueRefresh).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "selected", "hidden", "min", "max"] });
    }
    initFormEvents();
    window.pazoUI = { refresh: queueRefresh, close, today, confirmAction, runConfirmedAction, validateField, validateForm, showFieldErrors, formError };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  })();
})();
