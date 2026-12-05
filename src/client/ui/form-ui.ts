export type FormField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface FieldIssue {
  field: FormField;
  message: string;
  resolved?: () => boolean;
}

interface FieldError {
  message: HTMLElement;
  target: HTMLElement;
  resolved: () => boolean;
}

const errors = new Map<FormField, FieldError>();
const hiddenSection = '[hidden], .hidden, [inert]';
const autofillFields =
  'textarea,select,input:not([type]),input:is([type=text],[type=search],[type=email],[type=url],' +
  '[type=tel],[type=password],[type=number],[type=date],[type=time],[type=datetime-local],[type=month],[type=week])';
let nextErrorId = 0;

function isFormField(element: unknown): element is FormField {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

export function refreshForms(root: ParentNode = document) {
  for (const element of root.querySelectorAll('form,' + autofillFields)) {
    if (element.getAttribute('autocomplete') !== 'off') element.setAttribute('autocomplete', 'off');
    if (element instanceof HTMLFormElement && element.method !== 'dialog')
      element.noValidate = true;
  }
  for (const [field, error] of errors) {
    if (!field.isConnected || field.closest(hiddenSection) || error.resolved())
      clearFieldError(field);
  }
}

function fieldTarget(field: FormField): HTMLElement {
  const custom = field.closest('[data-pz-select]')?.querySelector('[role="combobox"]');
  if (custom) return custom as unknown as HTMLElement;
  return (
    (field
      .closest('.pz-control')
      ?.querySelector('.pz-control-trigger') as unknown as HTMLButtonElement | null) ??
    (field as unknown as HTMLElement)
  );
}

function fieldAnchor(field: FormField): HTMLElement {
  return (field.closest('[data-pazo-field-group], .pz-password-field') ??
    field.closest('.pz-control, [data-pz-select]') ??
    field) as unknown as HTMLElement;
}

function describes(target: HTMLElement, id: string, add: boolean) {
  const ids = new Set(target.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean));
  if (add) ids.add(id);
  else ids.delete(id);
  if (ids.size) target.setAttribute('aria-describedby', [...ids].join(' '));
  else target.removeAttribute('aria-describedby');
}

function clearFieldError(field: FormField) {
  const error = errors.get(field);
  if (!error) return;
  describes(error.target, error.message.id, false);
  error.target.removeAttribute('aria-invalid');
  error.message.remove();
  errors.delete(field);
}

function showFieldError({ field, message, resolved = () => field.validity.valid }: FieldIssue) {
  let error = errors.get(field);
  const target = fieldTarget(field);
  if (error && error.target !== target) {
    clearFieldError(field);
    error = undefined;
  }
  if (!error) {
    const element = document.createElement('p');
    element.id = 'pazo-field-error-' + ++nextErrorId;
    element.className = 'pz-error pz-field-error';
    element.setAttribute('aria-live', 'polite');
    const anchor = fieldAnchor(field);
    anchor.parentNode?.insertBefore(element, anchor.nextSibling);
    error = { message: element, target, resolved };
    errors.set(field, error);
    describes(target, element.id, true);
    target.setAttribute('aria-invalid', 'true');
  }
  error.resolved = resolved;
  if (error.message.textContent !== message) error.message.textContent = message;
}

export function showFieldErrors(issues: FieldIssue[]) {
  for (const issue of issues) {
    // A required field under a collapsed disclosure still belongs to the current form.
    let details = issue.field.closest('details:not([open])');
    while (details) {
      details.setAttribute('open', '');
      details = details.parentElement?.closest('details:not([open])') ?? null;
    }
    showFieldError(issue);
  }
  const firstIssue = issues[0];
  if (firstIssue) fieldTarget(firstIssue.field).focus();
  return issues.length === 0;
}

function messageFor(field: FormField) {
  const { validity } = field;
  const type = field instanceof HTMLInputElement ? field.type : field.tagName.toLowerCase();
  if (validity.valueMissing) {
    if (field.dataset.requiredMessage) return field.dataset.requiredMessage;
    if (type === 'select' || type === 'radio' || type === 'checkbox') return 'Selecione uma opção.';
    if (type === 'date') return 'Selecione uma data.';
    if (type === 'time') return 'Selecione um horário.';
    if (type === 'email') return 'Informe seu e-mail.';
    if (type === 'password') return 'Informe a senha.';
    if (type === 'file') return 'Selecione um arquivo.';
    return 'Preencha este campo.';
  }
  if (validity.typeMismatch)
    return type === 'email' ? 'Informe um e-mail válido.' : 'Informe um endereço válido.';
  if (validity.patternMismatch)
    return field.dataset.patternMessage || 'Use o formato indicado para este campo.';
  if (validity.tooShort)
    return 'Use pelo menos ' + field.getAttribute('minlength') + ' caracteres.';
  if (validity.tooLong) return 'Use no máximo ' + field.getAttribute('maxlength') + ' caracteres.';
  if (validity.badInput)
    return type === 'number' ? 'Informe um número válido.' : 'Informe um valor válido.';
  const limit = validity.rangeUnderflow ? 'min' : validity.rangeOverflow ? 'max' : null;
  if (limit) {
    const value = field.getAttribute(limit);
    if (type === 'date' || type === 'time' || type === 'month')
      return 'Escolha um valor dentro do período permitido.';
    return (
      'Informe um valor ' + (limit === 'min' ? 'maior' : 'menor') + ' ou igual a ' + value + '.'
    );
  }
  if (validity.stepMismatch) return 'Informe um valor no intervalo permitido.';
  return 'Revise o valor deste campo.';
}

export function validateField(field: FormField, customMessage?: string) {
  if (!field.willValidate || field.validity.valid) {
    clearFieldError(field);
    return true;
  }
  return showFieldErrors([{ field, message: customMessage || messageFor(field) }]);
}

export function validateForm(form: HTMLFormElement) {
  const issues: FieldIssue[] = [];
  const radioGroups = new Set<string>();
  for (const field of Array.from(form.elements)) {
    if (!isFormField(field)) continue;
    if (!field.willValidate || field.closest(hiddenSection) || field.validity.valid) {
      if (errors.get(field)?.resolved() || field.closest(hiddenSection)) clearFieldError(field);
      continue;
    }
    if (field instanceof HTMLInputElement && field.type === 'radio' && field.name) {
      if (radioGroups.has(field.name)) continue;
      radioGroups.add(field.name);
    }
    issues.push({ field, message: messageFor(field) });
  }
  return showFieldErrors(issues);
}

export function formError(scope: HTMLElement | null, text = '') {
  if (!scope) return;
  let status = scope.querySelector('[data-pazo-form-error]') as unknown as HTMLElement | null;
  if (!status && text) {
    status = document.createElement('p');
    status.setAttribute('role', 'alert');
    status.dataset.pazoFormError = '';
    status.className = 'pz-error pz-note';
    scope.append(status);
  }
  if (status) {
    status.textContent = text;
    status.hidden = !text;
  }
}

export function initFormEvents() {
  document.addEventListener('focusin', (event) => {
    const field = event.target;
    if (isFormField(field) && field.matches(autofillFields))
      field.setAttribute('autocomplete', 'off');
  });
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target;
      if (
        !(form instanceof HTMLFormElement) ||
        form.method === 'dialog' ||
        (event as SubmitEvent).submitter?.hasAttribute('formnovalidate')
      )
        return;
      if (!validateForm(form)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  document.addEventListener(
    'invalid',
    (event) => {
      const field = event.target;
      if (!(field instanceof Element) || !isFormField(field)) return;
      event.preventDefault();
      if (!field.closest(hiddenSection)) showFieldError({ field, message: messageFor(field) });
    },
    true,
  );

  function update(event: Event) {
    const target = event.target;
    if (!(target instanceof Element) || !isFormField(target)) return;
    for (const [field, error] of errors) {
      if ((field === target || field.form === target.form) && error.resolved())
        clearFieldError(field);
    }
  }
  document.addEventListener('input', update);
  document.addEventListener('change', update);
  document.addEventListener('reset', (event) => {
    for (const field of errors.keys()) if (field.form === event.target) clearFieldError(field);
  });
}
