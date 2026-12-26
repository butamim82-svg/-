const $ = (id) => document.getElementById(id);
const labels = { manager: 'مدير المزرعة', worker: 'الراعي / عامل المزرعة', pastor: 'الراعي / عامل المزرعة', buyer: 'المشتريات', seller: 'المبيعات', accountant: 'المحاسب', visiting_vet: 'طبيب بيطري زائر' };
const token = new URLSearchParams(location.hash.slice(1)).get('token');
const returnUrl = `/join-team.html#token=${encodeURIComponent(token || '')}`;
const loginUrl = `/login#returnTo=${encodeURIComponent(returnUrl)}`;
let loadedInvitation = null;

function message(value, error = false) {
  $('message').textContent = value;
  $('message').classList.toggle('error', error);
  $('message').hidden = false;
}

function formatArabicDate(iso) {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('ar-AE', { dateStyle: 'medium', timeZone: 'Asia/Dubai' }).format(new Date(parsed));
}

function landingForRole(role) {
  if (role === 'visiting_vet') {
    return {
      href: '/owner-preview.html#health',
      title: 'تم تفعيل تفويض الزيارة البيطرية',
      hint: 'يمكنك الآن استعراض الحيوانات المخوّلة، توثيق الفحص والعلاج والتطعيم والشفاء، أو مسح رمز QR من الشريط العلوي.',
      cta: 'فتح الحالات الصحية',
      status: 'دخولك مؤقت ومقتصر على السجل الصحي للحيوانات المخوّلة فقط.',
    };
  }
  if (role === 'pastor' || role === 'worker') {
    return {
      href: '/owner-preview.html#tasks',
      title: 'انضممت إلى فريق المزرعة',
      hint: 'يمكنك البدء مباشرة بمتابعة مهام اليوم واستلام الشحنات ومسح رموز QR.',
      cta: 'فتح مهام اليوم',
      status: 'تم إنشاء عضويتك بصلاحيات الراعي / عامل المزرعة.',
    };
  }
  const map = {
    buyer: ['/owner-preview.html#purchases', 'فتح المشتريات والمخزون'],
    accountant: ['/owner-preview.html#finance', 'فتح المصروفات والتقارير'],
    seller: ['/owner-preview.html#overview', 'فتح مساحة المبيعات'],
    manager: ['/owner-preview.html#overview', 'فتح لوحة المزرعة'],
  };
  const [href, cta] = map[role] || ['/owner-preview.html#overview', 'فتح مساحة العمل'];
  return {
    href,
    title: 'انضممت إلى فريق المزرعة',
    hint: 'تم تفعيل صلاحياتك للمواقع المحددة.',
    cta,
    status: 'تم إنشاء عضويتك بنجاح.',
  };
}

async function load() {
  if (!token) { $('title').textContent = 'رابط الدعوة غير مكتمل'; $('hint').textContent = ''; return; }
  const response = await fetch('/api/team/invitations/resolve', { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' }, body: JSON.stringify({ token }) });
  if (!response.ok) { $('title').textContent = 'هذه الدعوة غير متاحة'; $('hint').textContent = 'قد تكون منتهية أو مستخدمة أو أُلغيَت.'; return; }
  const { invitation } = await response.json();
  loadedInvitation = invitation;
  const isVet = invitation.role === 'visiting_vet';
  if (isVet) {
    $('tag').textContent = 'تفويض زيارة بيطرية مؤقتة';
    $('title').textContent = `طلب زيارة بيطرية · ${invitation.farmName}`;
    $('hint').textContent = 'دخول مؤقت ومقتصر على السجل الصحي للحيوانات المحددة فقط، لتوثيق الفحص والعلاج والتطعيم والشفاء باسمك.';
    $('accept').textContent = 'قبول التفويض وفتح الحالات الصحية';
    const count = Number(invitation.vetAnimalCount || 0);
    const codes = Array.isArray(invitation.vetAnimalCodes) ? invitation.vetAnimalCodes : [];
    const suffix = codes.length ? ` (${codes.join('، ')}${count > codes.length ? '…' : ''})` : '';
    $('vet-animals').textContent = count > 0 ? `${new Intl.NumberFormat('ar-AE').format(count)} ${count === 1 ? 'حيوان' : count === 2 ? 'حيوانان' : 'حيوانات'}${suffix}` : 'حسب تفويض المزرعة';
    $('vet-until').textContent = formatArabicDate(invitation.vetUntil || invitation.expiresAt);
    $('vet-animals-row').hidden = false;
    $('vet-until-row').hidden = false;
  } else {
    $('title').textContent = `انضم إلى ${invitation.farmName}`;
    $('hint').textContent = 'راجع بيانات الدعوة ثم ادخل بحساب يستخدم وسيلة التواصل الموضحة.';
  }
  $('farm').textContent = invitation.farmName;
  $('role').textContent = labels[invitation.role] || invitation.role;
  $('sites').textContent = invitation.sites.join('، ');
  $('contact').textContent = invitation.contact;
  $('details').hidden = false;
  const current = await fetch('/api/me', { credentials: 'same-origin' });
  const { user } = await current.json();
  if (!user) {
    $('login').href = loginUrl;
    $('login').textContent = isVet ? 'تسجيل الدخول لتأكيد هويتك الطبية' : 'تسجيل الدخول أو إنشاء حساب';
    $('login').hidden = false;
    return;
  }
  const matches = invitation.contactMethod === 'email' ? user.email === invitation.contact : user.phone === invitation.contact;
  $('switch-account').hidden = false;
  if (!matches) { message('الحساب الحالي لا يطابق وسيلة التواصل التي أُرسلت إليها الدعوة.', true); return; }
  $('accept').hidden = false;
}

$('accept').addEventListener('click', async () => {
  const button = $('accept');
  button.disabled = true;
  try {
    const response = await fetch('/api/team/invitations/accept', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
      body: JSON.stringify({ token }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error === 'user_limit_reached' ? 'بلغت المزرعة حد المستخدمين في الباقة.' : 'تعذر قبول الدعوة. راجع المالك.');
    const landing = landingForRole(loadedInvitation?.role);
    $('title').textContent = landing.title;
    $('hint').textContent = landing.hint;
    $('accept').hidden = true;
    $('switch-account').hidden = true;
    const openBtn = $('open-workspace');
    openBtn.href = landing.href;
    openBtn.textContent = landing.cta;
    openBtn.hidden = false;
    message(landing.status);
  } catch (error) { message(error.message, true); }
  finally { button.disabled = false; }
});

$('switch-account').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' }, body: '{}' });
  try {
    sessionStorage.removeItem('alhadeera.field.unlock');
    localStorage.setItem('alhadeera.field.lock', crypto.randomUUID());
  } catch { /* The session is revoked on the server. */ }
  location.assign(loginUrl);
});

load().catch(() => { $('title').textContent = 'تعذر فتح الدعوة'; $('hint').textContent = 'حاول مرة أخرى بعد التحقق من الاتصال.'; });
