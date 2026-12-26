const species = ['sheep', 'goat', 'cattle', 'camel'];
const fallback = { sheep: 1, goat: 1, cattle: 5, camel: 7 };
const current = { ...fallback };
const formatter = new Intl.NumberFormat('ar-AE', { maximumFractionDigits: 2 });
const byId = (id) => document.getElementById(id);
const cards = new Map(species.map((name) => [name, document.querySelector(`.standard-card[data-species="${name}"]`)]));

function validStandard(value) {
  const number = Number(value);
  return value !== '' && Number.isFinite(number) && number >= 0.01 && number <= 1000
    && Math.round(number * 100) / 100 === number;
}

function setCurrentValues() {
  for (const name of species) {
    byId(`hero-${name}`).textContent = formatter.format(current[name]);
    document.querySelector(`[data-current="${name}"]`).textContent = formatter.format(current[name]);
    cards.get(name).querySelector('input').value = current[name];
  }
  updatePreview();
}

function capacity(area, standard) {
  return Math.floor(area / standard + 1e-9);
}

function describeOccupancy(heads, available) {
  if (available === 0) return heads > 0 ? 'لا تتسع لرأس واحد · تجاوز السعة' : 'لا تتسع لرأس واحد';
  const percentage = Math.round(heads / available * 100);
  return `إشغال ${formatter.format(percentage)}٪${heads > available ? ' · تجاوز السعة' : ''}`;
}

function updatePreview() {
  let changed = 0;
  let invalid = 0;
  for (const name of species) {
    const card = cards.get(name);
    const input = card.querySelector('input');
    const valid = validStandard(input.value);
    const isChanged = valid && Number(input.value) !== current[name];
    card.classList.toggle('is-changed', isChanged);
    input.setAttribute('aria-invalid', String(!valid));
    if (isChanged) changed++;
    if (!valid) invalid++;
  }

  const status = byId('draft-status');
  status.textContent = invalid
    ? 'راجع القيم: المساحة بين ٠٫٠١ و١٬٠٠٠ م² وبحد منزلتين عشريتين'
    : changed ? `تغييرات مقترحة لـ ${formatter.format(changed)} من الأصناف` : 'لا توجد تغييرات في المسودة';

  const name = byId('example-species').value;
  const areaText = byId('example-area').value;
  const headsText = byId('example-heads').value;
  const area = Number(areaText);
  const heads = Number(headsText);
  const draftText = cards.get(name)?.querySelector('input').value ?? '';
  const exampleValid = areaText !== '' && Number.isFinite(area) && area > 0 && area <= 1_000_000
    && headsText !== '' && Number.isInteger(heads) && heads >= 0 && heads <= 1_000_000;

  if (!exampleValid || !validStandard(draftText)) {
    byId('before-capacity').textContent = '—';
    byId('before-occupancy').textContent = '—';
    byId('after-capacity').textContent = '—';
    byId('after-occupancy').textContent = '—';
    byId('impact-message').textContent = 'أدخل مساحة وعدد رؤوس وقيمة معيار صحيحة لعرض المثال.';
    return;
  }

  const before = capacity(area, current[name]);
  const after = capacity(area, Number(draftText));
  byId('before-capacity').textContent = `${formatter.format(before)} رأس`;
  byId('before-occupancy').textContent = describeOccupancy(heads, before);
  byId('after-capacity').textContent = `${formatter.format(after)} رأس`;
  byId('after-occupancy').textContent = describeOccupancy(heads, after);
  byId('impact-message').textContent = before === after
    ? 'السعة المحسوبة في هذا المثال لم تتغير.'
    : `تغيّرت السعة المحسوبة بمقدار ${formatter.format(Math.abs(after - before))} رأس ${after > before ? 'زيادة' : 'نقصان'}.`;
}

for (const name of species) cards.get(name).querySelector('input').addEventListener('input', updatePreview);
for (const id of ['example-species', 'example-area', 'example-heads']) byId(id).addEventListener('input', updatePreview);
byId('reset-draft').addEventListener('click', setCurrentValues);
byId('show-impact').addEventListener('click', () => byId('impact-preview').scrollIntoView({ behavior: 'smooth', block: 'center' }));

const dubaiToday = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
byId('effective-date').value = dubaiToday;
byId('effective-date').min = dubaiToday;
setCurrentValues();

// This read only preview can show the current platform defaults from the signed-in farm's response.
// It never sends a platform setting mutation or stores draft values.
async function loadCurrentValues() {
  try {
    const response = await fetch('/api/farms', { credentials: 'same-origin' });
    if (response.ok) {
      const body = await response.json();
      const standards = body.farms?.[0]?.platformPenSpaceM2PerHead;
      if (standards && species.every((name) => validStandard(String(standards[name])))) {
        for (const name of species) current[name] = Number(standards[name]);
        setCurrentValues();
      }
    }
  } catch {
    // Use the seeded local example when the farm API is unavailable.
  }
}
loadCurrentValues();
