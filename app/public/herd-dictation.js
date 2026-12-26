const choices = {
  species: { sheep:['sheep','ضأن','الضأن','غنم','خروف'], goat:['goat','ماعز','الماعز'], cattle:['cattle','cow','بقر','البقر','بقرة'], camel:['camel','إبل','ابل','جمل','الجمال'] },
  sex: { male:['male','ذكر'], female:['female','أنثى','انثى'] },
  source: { farm_production:['farm','farm production','إنتاج المزرعة','انتاج المزرعة'], outside_farm:['outside','outside farm','من خارج المزرعة','خارج المزرعة'] },
};

function parseValue(field, value) {
  const normalized = value.trim().replace(/[\u064b-\u065f]/g, '').replace(/[.!؟،]+$/g, '').toLowerCase();
  const digits = normalized.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15)).replace(/٫/g,'.');
  if (field === 'breed') return value.trim().slice(0,120);
  if (field === 'weightKg') return /^(\d+(?:\.\d{1,3})?)\s*(?:كجم|كيلو(?:غرام|جرام)?|kg|kilograms?)?$/.exec(digits)?.[1];
  if (field === 'birthDate') return /^\d{4}-\d{2}-\d{2}$/.test(digits) ? digits : undefined;
  return Object.entries(choices[field] ?? {}).find(([, names]) => names.includes(normalized))?.[0];
}

export function attachHerdDictation(form) {
  const panel = form.querySelector('#herd-dictation');
  const start = panel.querySelector('#herd-dictation-start');
  const transcript = panel.querySelector('#herd-dictation-text');
  const status = panel.querySelector('#herd-dictation-status');
  const language = panel.querySelector('#herd-dictation-language');
  const field = panel.querySelector('#herd-dictation-field');
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) {
    start.disabled = true;
    status.textContent = 'الإملاء الصوتي غير متاح في هذا المتصفح. تقدر تكتب قيمة الحقل مباشرة.';
  }
  let listening;
  start.addEventListener('click', () => {
    if (listening) return;
    const speech = new Speech();
    listening = speech;
    speech.lang = language.value;
    start.disabled = true;
    field.disabled = true;
    status.textContent = 'تكلّم الآن.';
    speech.onresult = (event) => {
      transcript.value = event.results[0][0].transcript;
      status.textContent = 'راجع النص، ثم اختر «وضع في الحقل».';
    };
    speech.onerror = () => { status.textContent = 'تعذّر التقاط الإملاء. راجع إذن الميكروفون أو أدخل القيمة يدويًا.'; };
    speech.onend = () => { listening = null; start.disabled = false; field.disabled = false; };
    try { speech.start(); }
    catch { speech.onerror(); speech.onend(); }
  });
  panel.querySelector('#herd-dictation-apply').addEventListener('click', () => {
    const control = form.elements.namedItem(field.value);
    const value = parseValue(field.value,transcript.value);
    if (!control || control.disabled || !value || (control.options && ![...control.options].some((option) => option.value === value && !option.disabled))) {
      status.textContent = 'تعذّر تعبئة الحقل. راجع النص أو اختر القيمة من النموذج.';
      return;
    }
    const previous = control.value;
    control.value = value;
    if (!control.value || !control.checkValidity()) {
      control.value = previous;
      status.textContent = 'راجع صيغة القيمة قبل وضعها في الحقل.';
      return;
    }
    control.dispatchEvent(new Event('input', { bubbles:true }));
    status.textContent = 'وُضعت القيمة في النموذج. راجعها قبل حفظ الحيوان.';
  });
  form.addEventListener('reset', () => { listening?.abort(); transcript.value = ''; });
}
