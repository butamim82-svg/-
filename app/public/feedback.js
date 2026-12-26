const pickButton = document.querySelector('#feedback-pick');
const copyButton = document.querySelector('#feedback-copy');
const countLabel = document.querySelector('#feedback-count');
const notice = document.querySelector('#feedback-notice');
const dialog = document.querySelector('#feedback-dialog');
const form = document.querySelector('#feedback-form');
const targetLabel = document.querySelector('#feedback-target');
const commentInput = document.querySelector('#feedback-text');
const storageKey = 'alhadeera-page-feedback-v1';

let notes = [];
try {
  const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(saved)) notes = saved;
} catch { /* Feedback still works when browser storage is unavailable. */ }

let picking = false;
let hovered = null;
let selected = null;

function describeElement(element) {
  const text = element.innerText?.trim().replace(/\s+/g, ' ').slice(0, 90);
  return element.getAttribute('aria-label') || text || element.id || 'مساحة في الصفحة';
}

function elementPath(element) {
  if (element.id) return `#${CSS.escape(element.id)}`;
  const parts = [];
  for (let node = element; node && node !== document.body && parts.length < 5; node = node.parentElement) {
    const tag = node.tagName.toLowerCase();
    const siblings = [...node.parentElement.children].filter((item) => item.tagName === node.tagName);
    parts.unshift(`${tag}:nth-of-type(${siblings.indexOf(node) + 1})`);
  }
  return parts.join(' > ');
}

function targetFrom(element) {
  if (!(element instanceof Element)) return null;
  if (element.matches('input[type="password"]')) return element.closest('label');
  return element.closest('button, a, label, h1, h2, h3, p, .tabs, .farm-card, .location-row, .map-panel, .panel, .intro') || element;
}

function setNotice(text) {
  notice.textContent = text;
  notice.hidden = !text;
}

function setPicking(active) {
  picking = active;
  document.body.classList.toggle('feedback-picking', active);
  pickButton.setAttribute('aria-pressed', String(active));
  pickButton.textContent = active ? 'إلغاء التحديد' : 'حدّد عنصرًا للتعليق';
  if (hovered) hovered.classList.remove('feedback-hover');
  hovered = null;
  setNotice(active ? 'اضغط على النص أو الزر أو القسم الذي تريد التعليق عليه.' : '');
}

function formatNotes() {
  return notes.map((note, index) => `${index + 1}. ${note.page} — ${note.label}\nالعنصر: ${note.selector}\nالملاحظة: ${note.comment}`).join('\n\n');
}

function refreshCount() {
  countLabel.textContent = String(notes.length);
  copyButton.hidden = notes.length === 0;
}

async function copyNotes() {
  try {
    await navigator.clipboard.writeText(formatNotes());
    setNotice('نُسخت ملاحظاتك. الصقها في رسالتك هنا بالمحادثة.');
  } catch {
    setNotice('تعذر النسخ التلقائي. حاول الضغط على «نسخ الملاحظات» مرة أخرى.');
  }
}

pickButton.addEventListener('click', () => {
  if (!picking && document.oai?.annotation?.isActive?.()) document.oai.annotation.toggle(false);
  setPicking(!picking);
});

document.addEventListener('pointermove', (event) => {
  if (!picking) return;
  const target = targetFrom(event.target);
  if (target === hovered) return;
  if (hovered) hovered.classList.remove('feedback-hover');
  hovered = target;
  if (hovered && !hovered.closest('.topbar, #feedback-dialog')) hovered.classList.add('feedback-hover');
});

document.addEventListener('click', (event) => {
  if (!picking || event.target.closest('.topbar, #feedback-dialog')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const target = targetFrom(event.target);
  if (!target) return;
  selected = { page: location.pathname, label: describeElement(target), selector: elementPath(target) };
  setPicking(false);
  targetLabel.textContent = selected.label;
  commentInput.value = '';
  dialog.showModal();
  commentInput.focus();
}, true);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const comment = commentInput.value.trim();
  if (!comment || !selected) return;
  notes.push({ ...selected, comment });
  try { localStorage.setItem(storageKey, JSON.stringify(notes)); } catch { /* Copy remains available. */ }
  refreshCount();
  dialog.close();
  await copyNotes();
});

document.querySelector('#feedback-cancel').addEventListener('click', () => dialog.close());
copyButton.addEventListener('click', copyNotes);
document.addEventListener('keydown', (event) => {
  if (picking && event.key === 'Escape') setPicking(false);
});
refreshCount();
