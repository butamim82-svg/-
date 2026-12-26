export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function field(container, title, name, { options, multiline, ...attributes } = {}) {
  const label = node('label', title);
  const control = node(options ? 'select' : multiline ? 'textarea' : 'input');
  if (options) for (const [value, text] of options) control.add(new Option(text, value));
  Object.assign(control, { name, ...attributes });
  label.append(control);
  container.append(label);
  return control;
}

export function action(container, title, run) {
  const button = node('button', title, 'pen-qr-button');
  button.type = 'button';
  button.addEventListener('click', run);
  container.append(button);
  return button;
}

export function createOperationDialog(titleId) {
  const dialog = node('dialog', null, 'feed-dialog conversion-dialog');
  dialog.setAttribute('aria-labelledby', titleId);
  const form = node('form');
  const head = node('div', null, 'surface-head');
  const title = node('h2');
  title.id = titleId;
  head.append(title);
  const close = action(head, 'إغلاق', () => dialog.close());
  close.className = 'small-action';
  const body = node('div', null, 'feed-form-fields');
  const error = node('p', null, 'feed-alert care-error');
  error.setAttribute('role', 'alert');
  const foot = node('footer', null, 'feed-form-actions');
  const save = node('button', 'حفظ', 'save-pen');
  save.type = 'submit';
  foot.append(save);
  form.append(head, body, error, foot);
  dialog.append(form);
  document.body.append(dialog);
  let onSave;

  function report(message) {
    error.hidden = !message;
    error.textContent = message;
  }

  dialog.addEventListener('cancel', (event) => { if (close.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled || !onSave) return;
    report('');
    save.disabled = close.disabled = true;
    try {
      if (await onSave(form.elements) !== false) dialog.close();
    } catch (failure) {
      report(failure.message);
    } finally {
      save.disabled = close.disabled = false;
    }
  });
  return {
    dialog, body, save, report,
    open(heading, label, setup, submit) {
      if (dialog.open) return;
      title.textContent = heading;
      save.textContent = label || '';
      foot.hidden = !submit;
      onSave = submit;
      body.replaceChildren();
      report('');
      setup(body);
      dialog.showModal();
    },
  };
}

export async function requestJSON(path, payload, errors = {}, { signal, background = false } = {}) {
  const options = { signal };
  const headers = {};
  if (payload !== undefined) {
    Object.assign(options, { method: 'POST', body: JSON.stringify(payload) });
    headers['Content-Type'] = 'application/json';
    headers['X-Alhadeera-Request'] = '1';
  } else if (background) {
    headers['X-Alhadeera-Background'] = '1';
  }
  if (Object.keys(headers).length) options.headers = headers;
  const response = await fetch(path, options);
  const result = await response.json();
  const common = {subscription_read_only:'انتهت فترة الاشتراك. يمكنك الاطلاع على البيانات وتنزيلها خلال مهلة القراءة.',
    subscription_stopped:'انتهت مهلة الوصول إلى سجلات المزرعة.'};
  if (!response.ok) {
    const failure = new Error(errors[result.error] ?? common[result.error]
      ?? (response.status === 404 ? 'السجل غير متاح لهذا الحساب.' : 'تعذّر تنفيذ الإجراء. راجع البيانات وحاول مجددًا.'));
    failure.status = response.status;
    failure.code = result.error;
    failure.payload = result;
    throw failure;
  }
  return result;
}
