import {normalizeVerificationDigits,verificationPaste} from './verification-code.js';
import {platformPolicies,renderUnifiedPolicies} from './platform-policies.js';

const $ = (selector) => document.querySelector(selector);
const cspNonce = document.querySelector('script[src="/app.js"]')?.nonce ?? '';
const message = $('#message');
const errors = {
  pending_approval:'طلب تسجيلك قيد مراجعة إدارة المنصة. سيتاح الدخول بعد اعتماد الحساب.',
  registration_inactive:'الحساب غير فعال. تواصل مع إدارة المنصة.',
  registration_exists:'هذه البيانات مسجلة بالفعل. جرّب تسجيل الدخول لمعرفة حالة الحساب.',
  invitation_required:'استخدم دعوة صالحة مرتبطة بالبريد الإلكتروني الذي سجلت به.',
  registration_unavailable:'التسجيل متاح بالدعوة عند فتح التجربة المغلقة.',
  farm_creation_unavailable:'إنشاء مزرعة في التجربة يتطلب دعوة خاصة بمالك المزرعة.',
  policies_required:'يجب الموافقة على الشروط والأحكام وسياسة الخصوصية وسياسة حفظ وأرشفة البيانات قبل إنشاء الحساب.',
  invalid_registration: 'راجع الاسم ووسيلة التسجيل وشروط كلمة المرور. أدخل رقم الهاتف مع مفتاح الدولة، مثل ‎+971501234567.',
  email_in_use: 'هذا البريد مسجل مسبقًا.',
  phone_in_use: 'رقم الهاتف هذا مسجل مسبقًا.',
  invalid_credentials: 'بيانات الدخول غير صحيحة، أو لم تؤكد الحساب بعد.',
  account_inactive: 'الحساب غير فعال. تواصل مع مالك المزرعة لإعادة تفعيله.',
  google_sign_in_expired: 'انتهت مهلة التحقق. اختر المتابعة عبر Google مرة أخرى.',
  google_already_linked: 'تعذّر ربط Google بهذا الحساب. يمكنك الدخول بكلمة مرور الحظيرة.',
  invalid_verification: 'رمز التأكيد غير صحيح أو انتهت صلاحيته.',
  verification_renewal_unavailable: 'إصدار رمز جديد غير متاح حتى ربط خدمة الرسائل.',
  invalid_reset_token: 'رمز الاستعادة غير صالح أو انتهت مدته.',
  reset_unavailable: 'استعادة كلمة المرور غير متاحة حتى تفعيل خدمة الرسائل.',
  too_many_attempts: 'محاولات كثيرة. حاول مرة أخرى بعد 15 دقيقة.',
  invalid_farm: 'راجع عدد الرؤوس وحدّ الباقة والأصناف والمواقع المحددة على الخريطة.',
  invalid_contact: 'أدخل وسيلة التواصل الأخرى: الهاتف عند التسجيل بالبريد، أو البريد عند التسجيل بالهاتف.',
  farm_already_exists: 'لديك مزرعة تجريبية بالفعل. يمكنك تعديل موقعها من البطاقة أعلاه.',
  trial_already_used:'سبق استخدام التجربة المجانية بهذا الحساب أو وسيلة الاتصال الموثقة. يمكنك الاشتراك لمتابعة العمل.',
  trial_protection_unavailable:'إنشاء التجربة غير متاح الآن. حاول لاحقًا.',
  unauthorized: 'يرجى تسجيل الدخول.',
  forbidden: 'تعذر تنفيذ الطلب.',
  maps_not_configured: 'خدمة Google Maps غير متاحة حاليًا.',
  invalid_location: 'الموقع المحدد غير صالح. حاول اختيار نقطة أخرى.',
};
let map;
let mapLoader;
let locationMode = null;
let pendingLocation = null;
let fallbackMap;
let mapStarted = false;
let mapRejected = false;
let plans = [];
let approvalRegistration=false;
let registrationAccount=null;
let googleProof = null;
let verificationDeadlineMs = 0;
let verificationCountdownInterval;

function countdownText(deadlineMs) {
  const remaining = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
  return { remaining, text: `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}` };
}

function updateVerificationCountdown() {
  if (!verificationDeadlineMs) return;
  const { remaining, text } = countdownText(verificationDeadlineMs);
  const display = $('#verification-countdown');
  display.textContent = text;
  display.closest('.otp-expiry').classList.toggle('expired', remaining === 0);
  $('#renew-verification').hidden = remaining !== 0;
  $('#verify-form button[type="submit"]').disabled = remaining === 0;
  if (remaining === 0) clearInterval(verificationCountdownInterval);
}

function startVerificationCountdown(expiresAt) {
  verificationDeadlineMs = Date.parse(expiresAt);
  clearInterval(verificationCountdownInterval);
  updateVerificationCountdown();
  if (verificationDeadlineMs > Date.now()) verificationCountdownInterval = setInterval(updateVerificationCountdown, 1000);
}

function selectedPlan() { return plans.find((plan) => plan.code === $('#plan-select').value); }

function siteTitle(number) { return number === 1 ? 'الموقع الرئيسي للمزرعة' : `الموقع ${number}`; }

function availableSiteName(site, name) {
  const otherNames = [...$('#sites-editor').querySelectorAll('.site-name')]
    .filter(input => !site.contains(input))
    .map(input => input.value.trim().toLocaleLowerCase('ar'));
  let candidate = name;
  for (let number = 2; otherNames.includes(candidate.toLocaleLowerCase('ar')); number++) {
    const suffix = ` (${number})`;
    candidate = name.slice(0, 120 - suffix.length).trimEnd() + suffix;
  }
  return candidate;
}

function removeSite(site) {
  if (locationMode?.site === site) closeLocationMap(false);
  site.remove();
  updateSiteControls();
}

function addSite(initial = false, data = null) {
  const editor = $('#sites-editor');
  const number = editor.children.length + 1;
  if (!initial && number > (selectedPlan()?.siteLimit ?? 1)) return;
  const section = document.createElement('section');
  section.className = 'site-entry';
  const heading = document.createElement('div');
  heading.className = 'site-heading';
  const titleWrap = document.createElement('div');
  titleWrap.className = 'site-title';
  const siteIcon = document.createElement('span');
  siteIcon.className = 'site-icon'; siteIcon.setAttribute('aria-hidden', 'true'); siteIcon.textContent = '⌖';
  const titleCopy = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = siteTitle(number);
  const subtitle = document.createElement('small');
  subtitle.textContent = 'حدّد الموقع لربط الطقس والحظائر';
  titleCopy.append(title, subtitle); titleWrap.append(siteIcon, titleCopy);
  const index = document.createElement('span');
  index.className = 'site-index'; index.textContent = `الموقع ${String(number).padStart(2, '0')}`;
  heading.append(titleWrap, index);
  if (number > 1 && !data?.id) {
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'حذف الموقع';
    remove.addEventListener('click', () => removeSite(section));
    heading.append(remove);
  }
  const label = document.createElement('label');
  const labelTitle = document.createElement('span');
  labelTitle.className = 'field-label';
  labelTitle.textContent = 'اسم الموقع';
  label.append(labelTitle);
  const name = document.createElement('input');
  name.className = 'site-name'; name.required = true; name.minLength = 2; name.maxLength = 120;
  name.placeholder = 'مثال: الموقع الرئيسي';
  name.defaultValue = data?.name ?? (approvalRegistration ? siteTitle(number) : '');
  label.hidden = approvalRegistration && !data;
  if (label.hidden) name.type = 'hidden';
  label.append(name);
  const mapArt = document.createElement('div');
  mapArt.className = 'site-map-art';
  const marker = document.createElement('span');
  marker.className = 'site-map-marker'; marker.setAttribute('aria-hidden', 'true'); marker.textContent = '⌖';
  const mapCaption = document.createElement('span');
  mapCaption.className = 'site-map-caption';
  mapCaption.textContent = data ? 'تم تحديد الموقع' : 'حدّد الموقع على الخريطة';
  if (data) mapArt.classList.add('has-location');
  mapArt.append(marker, mapCaption);
  const location = document.createElement('div');
  location.className = 'location-row';
  const statusWrap = document.createElement('div');
  const statusTitle = document.createElement('strong'); statusTitle.textContent = 'موقع المزرعة على الخريطة';
  const status = document.createElement('p'); status.className = 'hint site-location-status';
  status.textContent = data ? `تم تحديد الموقع: ${Number(data.latitude).toFixed(5)}، ${Number(data.longitude).toFixed(5)}` : 'لم يُحدد الموقع بعد';
  statusWrap.append(statusTitle, status);
  const pick = document.createElement('button');
  pick.type = 'button'; pick.className = 'outline'; pick.textContent = data ? 'تعديل الموقع' : 'حدّد على الخريطة';
  pick.setAttribute('aria-controls', 'location-dialog');
  pick.setAttribute('aria-expanded', 'false');
  pick.addEventListener('click', () => {
    if (locationMode?.site === section) closeLocationMap();
    else focusLocationMap({ type: 'create', site: section, trigger: pick });
  });
  location.append(statusWrap, pick);
  const latitude = document.createElement('input'); latitude.className = 'site-latitude'; latitude.type = 'hidden';
  const longitude = document.createElement('input'); longitude.className = 'site-longitude'; longitude.type = 'hidden';
  latitude.value = data?.latitude ?? '';
  longitude.value = data?.longitude ?? '';
  if (data?.id) section.dataset.siteId = data.id;
  section.append(heading, label, mapArt, location, latitude, longitude);
  editor.append(section);
  updateSiteControls();
}

function updateSiteControls() {
  const limit = selectedPlan()?.siteLimit ?? 1;
  const summary=$('#approval-plan-summary');if(summary){const plan=selectedPlan();summary.textContent=plan?`السعر السنوي المرجعي: ${new Intl.NumberFormat('ar-AE').format(plan.annualFils/100)} درهم · لا دفع عند التسجيل.`:'';}
  $('#site-limit-note').textContent = limit === 1 ? 'تشمل هذه الباقة موقعًا واحدًا.' : `تشمل هذه الباقة حتى ${limit} مواقع. أضف المواقع التي تحتاجها الآن.`;
  $('#add-site').hidden = limit <= 1 || $('#sites-editor').children.length >= limit;
}

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.remove('pending');
  message.classList.toggle('error', isError);
  message.hidden = false;
}

function showPendingApproval() {
  showMessage(errors.pending_approval);
  message.classList.add('pending');
}

async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(errors[data.error] || 'حدث خطأ. حاول مجددًا.'), { code: data.error });
  return data;
}

function showTab(name) {
  closeLocationMap(false);
  registrationAccount=null;
  if(approvalRegistration){$('#member-view').hidden=true;$('#guest-view').hidden=false;document.body.classList.add('guest-mode');document.body.classList.remove('member-mode');}
  $('#approval-result')?.remove();
  $('#register-form').hidden = name !== 'register';
  $('#login-form').hidden = name !== 'login';
  $('#verify-form').hidden = name !== 'verify';
  $('#reset-request-form').hidden = name !== 'reset-request';
  $('#reset-confirm-form').hidden = name !== 'reset-confirm';
  $('#register-tab').classList.toggle('active', name === 'register');
  $('#login-tab').classList.toggle('active', name === 'login');
  message.hidden = true;
}

function setRegisterMethod(method) {
  const input = $('#register-identifier');
  const isPhone = method === 'phone';
  input.name = isPhone ? 'phone' : 'email';
  input.type = isPhone ? 'tel' : 'email';
  input.autocomplete = isPhone ? 'tel' : 'email';
  input.placeholder = isPhone ? '+971501234567' : 'name@farm.com';
  input.value = '';
  $('#register-identifier-label').firstChild.textContent = isPhone ? 'رقم الهاتف مع مفتاح الدولة' : 'البريد الإلكتروني';
  $('#register-phone').classList.toggle('active', isPhone);
  $('#register-email').classList.toggle('active', !isPhone);
}

let googleMessageBound = false;
function showGoogleButton() {
  if (!googleMessageBound) {
    googleMessageBound = true;
    window.addEventListener('message', async (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== 'ALHADEERA_GOOGLE_AUTH') return;
      for (const btn of document.querySelectorAll('.google-auth button')) btn.disabled = false;
      try {
        if (event.data.handoff) {
          await api('/auth/google/claim', { method: 'POST', body: JSON.stringify({ handoff: event.data.handoff }) });
        }
        if (event.data.status === 'signed_in') {
          const invite = invitationReturn();
          if (invite) { window.location.replace(invite); return; }
          const workspace = await readMemberWorkspace();
          if (routeMember(workspace, true)) return;
          await refresh({ workspace });
          return;
        }
        await showGoogleReturn(event.data.status, event.data.reason);
      } catch (error) {
        showMessage(error.message, true);
      }
    });
  }
  for (const container of document.querySelectorAll('.google-auth')) {
    container.append($('#google-auth-template').content.cloneNode(true));
    container.hidden = false;
    const button = container.querySelector('button');
    button.addEventListener('click', async () => {
      button.disabled = true;
      showMessage('جارٍ فتح تسجيل الدخول عبر Google…');
      try {
        const { url } = await api('/auth/google/start', { method: 'POST', body: '{}' });
        if (window.self !== window.top) {
          const popup = window.open(url, 'alhadeera_google_auth', 'width=540,height=680');
          if (!popup) {
            showMessage('يرجى السماح بالنوافذ المنبثقة لإكمال تسجيل الدخول عبر Google.', true);
            button.disabled = false;
          }
        } else {
          location.assign(url);
        }
      } catch (error) {
        showMessage(error.message, true);
        button.disabled = false;
      }
    });
  }
}

async function showGoogleReturn(status, reason) {
  if (status === 'pending') { showPendingApproval(); return; }
  if (status !== 'register' && status !== 'link') {
    const messages = {
      failed: reason === 'google_exchange_invalid_client'
        ? 'تعذّر التحقق من بيانات Google OAuth: تأكد أن ALHADEERA_GOOGLE_CLIENT_SECRET في Secrets من نفس عميل Alhadeera Web.'
        : reason === 'google_exchange_redirect_uri_mismatch'
          ? 'رابط العودة غير مطابق في إعدادات Google Cloud (Authorized redirect URIs).'
          : reason
            ? `تعذّر تسجيل الدخول عبر Google (${reason}). حاول مرة أخرى.`
            : 'تعذّر تسجيل الدخول عبر Google. حاول مرة أخرى.',
      cancelled: 'أُلغي تسجيل الدخول عبر Google.',
      inactive: errors.registration_inactive,
      use_email: 'اختر حساب Gmail أو Google Workspace، أو سجّل باستخدام البريد الإلكتروني.'
    };
    if (Object.hasOwn(messages, status)) showMessage(messages[status], ['failed', 'inactive', 'use_email'].includes(status));
    return;
  }
  const proof = await api('/auth/google/proof');
  if (proof.purpose !== status) throw new Error(errors.google_sign_in_expired);
  googleProof = proof;
  const form = $('#'+(status === 'link' ? 'login' : 'register')+'-form');
  form.querySelector('.google-auth').hidden = true;
  if (status === 'link') {
    showTab('login');
    const identifier = form.elements.identifier;
    identifier.value = proof.email;
    identifier.readOnly = true;
    $('#login-hint').textContent = 'أدخل كلمة مرور الحظيرة لتأكيد ربط هذا الحساب مع Google.';
    form.querySelector('[type="submit"]').firstChild.textContent = 'ربط Google والدخول ';
    $('#login-password').focus();
  } else {
    showTab('register');
    setRegisterMethod('email');
    form.querySelector('.method-tabs').hidden = true;
    form.elements.email.value = proof.email;
    form.elements.email.readOnly = true;
    form.elements.password.required = false;
    form.elements.password.disabled = true;
    $('#register-password-label').hidden = true;
    $('#password-rules').hidden = true;
    $('#register-hint').textContent = 'تم التحقق من بريدك عبر Google. أكمل اسمك وبيانات المزرعة.';
    form.elements.displayName.focus();
  }
  const cancel = document.createElement('a');
  cancel.href = status === 'link' ? '/login' : '/register';
  cancel.className = 'text-button';
  cancel.textContent = 'استخدام طريقة أخرى';
  form.append(cancel);
}

function updatePasswordRules() {
  const value = $('#new-password').value;
  const checks = {
    length: value.length >= 8,
    letter: /\p{L}/u.test(value),
    number: /\p{N}/u.test(value),
    symbol: /[^\p{L}\p{N}\s]/u.test(value),
  };
  for (const [rule, okay] of Object.entries(checks)) {
    $(`[data-rule="${rule}"]`).classList.toggle('ok', okay);
  }
}

function formData(form) { return Object.fromEntries(new FormData(form)); }

function invitationReturn() {
  const candidate = new URLSearchParams(location.hash.slice(1)).get('returnTo')
    ?? new URLSearchParams(location.search).get('returnTo');
  if (!candidate) return null;
  try {
    const url = new URL(candidate, location.origin);
    return url.origin === location.origin && url.pathname === '/join-team.html' ? url.href : null;
  } catch { return null; }
}

const entryLink = new URLSearchParams(location.hash.slice(1));
const pilotToken = entryLink.get('pilot');
const resetFromMail = entryLink.get('reset');
const teamToken = invitationReturn() ? new URLSearchParams(new URL(invitationReturn()).hash.slice(1)).get('token') : null;
if (pilotToken || resetFromMail) history.replaceState(null,'',location.pathname+location.search);

async function submit(form, task) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  message.hidden = true;
  try { await task(); } catch (error) {
    if (error.code === 'pending_approval') showPendingApproval();
    else showMessage(error.message, true);
  }
  finally { button.disabled = false; }
}

function renderFarms(farms) {
  const list = $('#farms-list');
  list.replaceChildren();
  for (const farm of farms) {
    const card = document.createElement('div');
    card.className = 'farm-card';
    const title = document.createElement('strong');
    title.textContent = farm.name;
    const detail = document.createElement('span');
    detail.textContent = `${farm.city} · ${farm.estimatedHeadCount} رأس · ${farm.planName} · تجربة حتى ${new Date(farm.subscriptionEndsAt).toLocaleDateString('ar-AE')}`;
    card.append(title, detail);
    const dashboard = document.createElement('a');
    dashboard.className = 'outline open-dashboard';
    dashboard.href = '/owner-preview.html';
    dashboard.textContent = 'فتح لوحة المزرعة';
    card.append(dashboard);
    const editFarm = document.createElement('button');
    editFarm.type = 'button';
    editFarm.className = 'outline edit-farm';
    editFarm.textContent = 'تعديل بيانات المزرعة';
    editFarm.addEventListener('click', () => {
      const form = $('#farm-form');
      form.hidden = false;
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    card.append(editFarm);
    for (const site of farm.sites) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'outline edit-location';
      edit.textContent = `تعديل موقع ${site.name} على الخريطة`;
      edit.addEventListener('click', () => focusLocationMap({ type: 'edit', farm, site, trigger: edit }));
      card.append(edit);
    }
    list.append(card);
  }
}

function updateMapCoordinates() {
  $('#map-coordinates').textContent = pendingLocation ? `${pendingLocation.latitude.toFixed(5)} ، ${pendingLocation.longitude.toFixed(5)}` : '';
  $('#confirm-location').disabled = !pendingLocation;
}

const tileSize = 256;
function project(latitude, longitude, zoom) {
  const lat = Math.max(-85.0511, Math.min(85.0511, latitude));
  const scale = tileSize * 2 ** zoom;
  const sin = Math.sin(lat * Math.PI / 180);
  return { x: (longitude + 180) / 360 * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}
function unproject(x, y, zoom) {
  const scale = tileSize * 2 ** zoom;
  return { latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI, longitude: x / scale * 360 - 180 };
}
function renderFallbackMap() {
  if (!fallbackMap || map) return;
  const layer = $('#map-fallback');
  const width = layer.clientWidth;
  const height = layer.clientHeight;
  if (!width || !height) return;
  const center = project(fallbackMap.latitude, fallbackMap.longitude, fallbackMap.zoom);
  const left = center.x - width / 2;
  const top = center.y - height / 2;
  const firstX = Math.floor(left / tileSize);
  const lastX = Math.floor((left + width) / tileSize);
  const firstY = Math.floor(top / tileSize);
  const lastY = Math.floor((top + height) / tileSize);
  const count = 2 ** fallbackMap.zoom;
  const images = [];
  for (let y = firstY; y <= lastY; y++) {
    if (y < 0 || y >= count) continue;
    for (let x = firstX; x <= lastX; x++) {
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      image.loading = 'eager';
      image.src = `https://tile.openstreetmap.org/${fallbackMap.zoom}/${((x % count) + count) % count}/${y}.png`;
      image.style.left = `${Math.round(x * tileSize - left)}px`;
      image.style.top = `${Math.round(y * tileSize - top)}px`;
      images.push(image);
    }
  }
  layer.replaceChildren(...images);
}
function setFallbackLocation(location) {
  fallbackMap.latitude = location.latitude;
  fallbackMap.longitude = location.longitude;
  renderFallbackMap();
}
function initializeFallbackMap() {
  if (fallbackMap) return;
  fallbackMap = { latitude: 24.4539, longitude: 54.3773, zoom: 9 };
  const layer = $('#map-fallback');
  let start = null;
  layer.addEventListener('pointerdown', (event) => {
    start = { x: event.clientX, y: event.clientY, center: project(fallbackMap.latitude, fallbackMap.longitude, fallbackMap.zoom) };
    layer.setPointerCapture(event.pointerId);
  });
  layer.addEventListener('pointermove', (event) => {
    if (!start || map) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    for (const image of layer.children) image.style.transform = `translate(${dx}px,${dy}px)`;
  });
  layer.addEventListener('pointerup', (event) => {
    if (!start || map) return;
    const rect = layer.getBoundingClientRect();
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const target = Math.hypot(dx, dy) > 5
      ? { x: start.center.x - dx, y: start.center.y - dy }
      : { x: start.center.x + event.clientX - rect.left - rect.width / 2, y: start.center.y + event.clientY - rect.top - rect.height / 2 };
    start = null;
    chooseLocation(unproject(target.x, target.y, fallbackMap.zoom));
  });
  layer.addEventListener('pointercancel', () => { start = null; });
  renderFallbackMap();
  window.addEventListener('resize', renderFallbackMap);
}

function parseGoogleMapsLocation(value) {
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || !['www.google.com', 'google.com', 'maps.google.com', 'www.google.ae', 'google.ae'].includes(url.hostname)) return null;
  const text = `${url.pathname}${url.search}${url.hash}`;
  let match = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (!match) {
    const query = url.searchParams.get('query') || url.searchParams.get('q') || url.searchParams.get('ll') || url.searchParams.get('center');
    match = query?.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  }
  if (!match) match = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
    ? { latitude, longitude } : null;
}

function chooseLocation(location) {
  if (!locationMode) return;
  pendingLocation = location;
  if (map) map.setCenter({ lat: location.latitude, lng: location.longitude });
  setFallbackLocation(location);
  $('#map-error').hidden = true;
  updateMapCoordinates();
}

function loadGoogleMaps(apiKey) {
  if (window.google?.maps?.Map) return Promise.resolve();
  if (mapLoader) return mapLoader;
  mapLoader = new Promise((resolve, reject) => {
    const callback = '__alhadeeraGoogleMapsReady';
    const timer = setTimeout(() => reject(new Error('تأخر تحميل Google Maps. تحقق من الاتصال وإعداد المفتاح.')), 15000);
    window[callback] = () => { clearTimeout(timer); resolve(); delete window[callback]; };
    window.gm_authFailure = () => {
      clearTimeout(timer);
      mapRejected = true;
      showFallbackMap();
      reject(new Error(errors.maps_not_configured));
    };
    const script = document.createElement('script');
    script.async = true;
    script.nonce = cspNonce;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&loading=async&callback=${callback}&language=ar&region=AE`;
    script.onerror = () => { clearTimeout(timer); reject(new Error('تعذر تحميل Google Maps. تحقق من الاتصال.')); };
    document.head.append(script);
  }).catch((error) => { mapLoader = null; throw error; });
  return mapLoader;
}

function closeLocationMap(restoreFocus = true) {
  const mode = locationMode;
  if (!mode) return;
  locationMode = null;
  pendingLocation = null;
  const panel = $('#location-dialog');
  panel.hidden = true;
  $('#farm-form').before(panel);
  if (mode.type === 'create') {
    mode.site.querySelector('.site-map-art').hidden = false;
    mode.trigger.setAttribute('aria-expanded', 'false');
    mode.trigger.textContent = mode.site.querySelector('.site-latitude').value ? 'تعديل الموقع' : 'حدّد على الخريطة';
  }
  if (restoreFocus) mode.trigger.focus();
}

function focusLocationMap(mode) {
  closeLocationMap(false);
  locationMode = mode;
  const panel = $('#location-dialog');
  if (mode.type === 'create') {
    const art = mode.site.querySelector('.site-map-art');
    art.after(panel);
    art.hidden = true;
    mode.trigger.setAttribute('aria-expanded', 'true');
    mode.trigger.textContent = 'إغلاق الخريطة';
  }
  panel.hidden = false;
  initializeFallbackMap();
  $('#map-title').textContent = mode.type === 'edit' ? `تعديل موقع ${mode.site.name}` : 'حدّد موقع المزرعة';
  $('#map-error').hidden = true;
  $('#google-map-url').value = '';
  $('#map-search-query').value = '';
  $('#map-search-submit').disabled = false;
  $('#map-search-status').textContent = '';
  $('#map-search-results').replaceChildren();
  $('#map-search-results').hidden = true;
  updateMapCoordinates();
  $('#confirm-location').textContent = mode.type === 'edit' ? 'حفظ الموقع' : 'اعتماد الموقع';
  const existing = mode.type === 'edit'
    ? { latitude: Number(mode.site.latitude), longitude: Number(mode.site.longitude) }
    : mode.site.querySelector('.site-latitude').value
      ? { latitude: Number(mode.site.querySelector('.site-latitude').value), longitude: Number(mode.site.querySelector('.site-longitude').value) } : null;
  const center = existing ?? { latitude: 24.4539, longitude: 54.3773 };
  fallbackMap.zoom = existing ? 15 : 9;
  setFallbackLocation(center);
  if (map) { map.setCenter({ lat: center.latitude, lng: center.longitude }); map.setZoom(fallbackMap.zoom); }
  void startVisibleMap();
  $('#map-title').focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'nearest' });
}

function showFallbackMap() {
  if (map) google.maps.event.clearInstanceListeners(map);
  map = null;
  const googleLayer = $('#map-google');
  googleLayer.hidden = true;
  googleLayer.inert = true;
  googleLayer.classList.remove('map-ready');
  googleLayer.replaceChildren();
  $('#map-search').hidden = true;
  $('#map-fallback').hidden = false;
  $('#map-attribution').hidden = false;
  $('.map-controls').hidden = false;
  $('.map-note').textContent = 'يمكنك تحديد الموقع بالدبوس، أو استخدام موقع جهازك أو رابط الخريطة.';
  renderFallbackMap();
}

async function startVisibleMap() {
  if (mapStarted) return;
  mapStarted = true;
  $('.map-note').textContent = 'جارٍ تحميل Google Maps. يمكنك تحديد الموقع على الخريطة الظاهرة.';
  try {
    const { apiKey } = await api('/maps-config');
    await loadGoogleMaps(apiKey);
    if (mapRejected) return;
    const googleLayer = $('#map-google');
    googleLayer.inert = true;
    googleLayer.hidden = false;
    const center = { lat: fallbackMap.latitude, lng: fallbackMap.longitude };
    const instance = new google.maps.Map(googleLayer, { center, zoom: fallbackMap.zoom, gestureHandling: 'cooperative', mapTypeControl: false, fullscreenControl: false, streetViewControl: false });
    const selectPoint = (point) => {
      if (point) chooseLocation({ latitude: point.lat(), longitude: point.lng() });
    };
    instance.addListener('dragend', () => selectPoint(instance.getCenter()));
    instance.addListener('click', (event) => selectPoint(event.latLng));
    google.maps.event.addListenerOnce(instance, 'tilesloaded', () => {
      if (googleLayer.hidden) return;
      map = instance;
      map.setCenter({ lat: fallbackMap.latitude, lng: fallbackMap.longitude });
      googleLayer.classList.add('map-ready');
      googleLayer.inert = false;
      $('#map-fallback').hidden = true;
      $('#map-attribution').hidden = true;
      $('.map-controls').hidden = true;
      $('#map-search').hidden = false;
      $('.map-note').textContent = '';
    });
  } catch {
    showFallbackMap();
  }
}

async function searchMap() {
  const mode = locationMode;
  const input = $('#map-search-query');
  const button = $('#map-search-submit');
  const status = $('#map-search-status');
  const list = $('#map-search-results');
  const address = input.value.trim();
  if (!mode || !map || button.disabled) return;
  list.replaceChildren();
  list.hidden = true;
  if (address.length < 2) { status.textContent = 'أدخل اسم المكان أو عنوانه.'; input.focus(); return; }
  button.disabled = true;
  status.textContent = 'جارٍ البحث عن الموقع…';
  const country = mode.farm?.countryCode ?? $('#farm-country').value;
  try {
    const { Geocoder } = await google.maps.importLibrary('geocoding');
    const { results } = await new Geocoder().geocode({ address, componentRestrictions: { country } });
    if (locationMode !== mode || !map || input.value.trim() !== address) return;
    for (const result of results.slice(0, 5)) {
      const item = document.createElement('li');
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'outline';
      option.textContent = result.formatted_address;
      option.addEventListener('click', () => {
        const point = result.geometry.location;
        chooseLocation({ latitude: point.lat(), longitude: point.lng(), name: result.formatted_address.trim().slice(0, 120) });
        map?.setZoom(15);
        input.value = result.formatted_address;
        list.hidden = true;
        status.textContent = '';
        $('#confirm-location').focus({ preventScroll: true });
      });
      item.append(option);
      list.append(item);
    }
    list.hidden = !list.children.length;
    status.textContent = list.hidden ? 'ما حصلنا على نتيجة. جرّب اسمًا آخر أو حدّد الموقع بالدبوس.' : 'اختر الموقع من النتائج، ثم اعتمده.';
  } catch (error) {
    if (locationMode !== mode || !map || input.value.trim() !== address) return;
    status.textContent = error.code === 'ZERO_RESULTS'
      ? 'ما حصلنا على نتيجة. جرّب اسمًا آخر أو حدّد الموقع بالدبوس.'
      : 'البحث غير متاح حاليًا. يمكنك تحديد الموقع بالدبوس أو استخدام رابط الخريطة.';
  } finally {
    if (locationMode === mode) {
      button.disabled = false;
      if (input.value.trim() !== address) status.textContent = '';
    }
  }
}

async function readMemberWorkspace() {
  const [access, { farms }] = await Promise.all([api('/account/subscription'), api('/farms')]);
  return { access, farms };
}

function routeMember({ access, farms }, openFarm = false) {
  const subscription = access.farms[0];
  if (subscription && (subscription.status === 'stopped' || subscription.dataDeletedAt)) {
    window.location.replace('/subscription-access.html');
    return true;
  }
  if (openFarm && farms.length === 1) {
    window.location.replace('/owner-preview.html');
    return true;
  }
  return false;
}

async function refresh({ session, workspace, meta } = {}) {
  closeLocationMap(false);
  const { user, canCreateFarm } = session ?? await api('/me');
  const membership = user ? workspace ?? await readMemberWorkspace() : null;
  if (membership && routeMember(membership)) return null;
  document.body.classList.toggle('guest-mode', !user);
  document.body.classList.toggle('member-mode', Boolean(user));
  $('#guest-view').hidden = Boolean(user);
  $('#member-view').hidden = !user;
  $('#logout').hidden = !user;
  if (user) {
    $('#user-name').textContent = user.displayName;
    const { access, farms } = membership;
    const paidEnrollment=access.trialUsed&&!access.farms.length;
    delete $('#farm-form').dataset.enrollment;
    $('#verification-status').textContent = user.manuallyApproved&&!user.contactVerified?'تم اعتماد حسابك من إدارة المنصة · وسيلة الاتصال لم تُوثّق بعد':`✓ تم التحقق من ${user.email ? 'البريد الإلكتروني' : 'رقم الهاتف'}`;
    const contact = $('#secondary-contact');
    const needsPhone = Boolean(user.email) && !user.phone;
    contact.name = needsPhone ? 'contactPhone' : 'contactEmail';
    contact.type = needsPhone ? 'tel' : 'email';
    contact.autocomplete = needsPhone ? 'tel' : 'email';
    contact.placeholder = needsPhone ? '+971501234567' : 'name@farm.com';
    $('#secondary-contact-label').firstChild.textContent = needsPhone ? 'رقم الهاتف للتواصل' : 'البريد الإلكتروني للتواصل';
    renderFarms(farms);
    const farm = farms[0];
    $('#farms-list').hidden = false;
    const form = $('#farm-form');
    const countrySelect=$('#farm-country');if(countrySelect){const info=meta??await api('/meta');countrySelect.replaceChildren(...(info.countries??[]).map(c=>new Option(c.name,c.code)));$('#farm-country-label').hidden=Boolean(farm)||(info.countries??[]).length<2;countrySelect.disabled=Boolean(farm);}
    form.dataset.farmId = farm?.id ?? '';
    $('#farm-form-title').textContent = farm ? 'بيانات مزرعتك' : 'أضف مزرعتك';
    $('#farm-submit').firstChild.textContent = farm ? 'حفظ بيانات المزرعة ' : 'إنشاء المزرعة ';
    if(paidEnrollment){form.dataset.enrollment='paid';$('#farm-form-title').textContent='جهّز مزرعتك للاشتراك';$('#farm-submit').firstChild.textContent='اشترك الآن ';}
    $('#plan-select').disabled = Boolean(farm);
    if (farm) {
      form.querySelector('[name="name"]').value = farm.name;
      form.querySelector('[name="city"]').value = farm.city;
      form.querySelector('[name="estimatedHeadCount"]').value = farm.estimatedHeadCount;
      $('#plan-select').value = farm.planCode;
      contact.value = needsPhone ? (farm.contactPhone ?? '') : (farm.contactEmail ?? '');
      form.querySelectorAll('[name="species"]').forEach((item) => { item.checked = farm.species.includes(item.value); });
      $('#sites-editor').replaceChildren();
      for (const site of farm.sites) addSite(true, site);
    } else {
      $('#sites-editor').replaceChildren();
      addSite(true);
    }
    updateSiteControls();
    form.hidden = Boolean(farm) || canCreateFarm === false;
    return farm ?? null;
  }
}

$('#register-tab').addEventListener('click', () => showTab('register'));
$('#login-tab').addEventListener('click', () => showTab('login'));
$('#register-email').addEventListener('click', () => setRegisterMethod('email'));
$('#register-phone').addEventListener('click', () => setRegisterMethod('phone'));
$('#forgot-password').addEventListener('click', () => showTab('reset-request'));
document.querySelectorAll('.back-to-login').forEach((button) => button.addEventListener('click', () => showTab('login')));
document.querySelectorAll('.password-toggle').forEach((button) => button.addEventListener('click', () => {
  const input = document.getElementById(button.dataset.passwordTarget);
  const visible = input.type === 'text';
  input.type = visible ? 'password' : 'text';
  button.setAttribute('aria-label', visible ? 'إظهار كلمة المرور' : 'إخفاء كلمة المرور');
}));
$('#new-password').addEventListener('input', updatePasswordRules);
const otpBoxes = [...document.querySelectorAll('#verification-digits input')];
function syncVerificationCode() {
  $('#verification-token').value = otpBoxes.map((box) => box.value).join('');
}
otpBoxes.forEach((box, index) => {
  box.addEventListener('input', () => {
    const digits = normalizeVerificationDigits(box.value);
    if (digits.length > 1) {
      digits.slice(0, otpBoxes.length - index).split('').forEach((digit, offset) => { otpBoxes[index + offset].value = digit; });
      otpBoxes[Math.min(index + digits.length, otpBoxes.length - 1)].focus();
    } else {
      box.value = digits;
      if (digits && index < otpBoxes.length - 1) otpBoxes[index + 1].focus();
    }
    syncVerificationCode();
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Backspace' && !box.value && index > 0) otpBoxes[index - 1].focus();
  });
  box.addEventListener('paste', (event) => {
    const {start,digits} = verificationPaste(event.clipboardData.getData('text'),index,otpBoxes.length);
    if (!digits) return;
    event.preventDefault();
    digits.split('').forEach((digit, offset) => { otpBoxes[start + offset].value = digit; });
    otpBoxes[Math.min(start + digits.length, otpBoxes.length - 1)].focus();
    syncVerificationCode();
  });
});
let authPoliciesRendered = false;
function setActiveAuthPolicyTab(key) {
  for (const btn of document.querySelectorAll('#auth-policy-tabs [data-policy-tab]')) {
    btn.classList.toggle('is-active', btn.dataset.policyTab === key);
  }
}
function scrollAuthPolicySection(key, instant = false) {
  const body = $('#auth-policy-body');
  const target = body?.querySelector(`[data-policy-section="${key}"]`);
  setActiveAuthPolicyTab(key);
  if (!body || !target) return;
  const top = Math.max(0, target.offsetTop - body.offsetTop - 16);
  body.scrollTo({ top, behavior: instant ? 'auto' : 'smooth' });
}
function openAuthPolicy(key = 'terms') {
  const dialog = $('#auth-policy-dialog');
  const title = $('#auth-policy-title');
  const body = $('#auth-policy-body');
  if (!dialog || !title || !body) return;
  const safeKey = platformPolicies[key] ? key : 'terms';
  title.textContent = 'الشروط والسياسات';
  if (!authPoliciesRendered) {
    renderUnifiedPolicies(body, { tableClass: 'policy-table', metaClass: 'policy-meta' });
    authPoliciesRendered = true;
  }
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => scrollAuthPolicySection(safeKey, true));
}

for (const trigger of document.querySelectorAll('.policy-link')) {
  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    openAuthPolicy(trigger.dataset.policy);
  });
}
for (const tabBtn of document.querySelectorAll('#auth-policy-tabs [data-policy-tab]')) {
  tabBtn.addEventListener('click', () => scrollAuthPolicySection(tabBtn.dataset.policyTab));
}
$('#auth-policy-body')?.addEventListener('scroll', (event) => {
  const body = event.currentTarget;
  const sections = Array.from(body.querySelectorAll('[data-policy-section]'));
  if (!sections.length) return;
  const pivot = body.scrollTop + body.offsetTop + 48;
  let active = sections[0].dataset.policySection;
  for (const sec of sections) {
    if (sec.offsetTop <= pivot) active = sec.dataset.policySection;
  }
  setActiveAuthPolicyTab(active);
}, { passive: true });
$('#auth-policy-close')?.addEventListener('click', () => $('#auth-policy-dialog')?.close());
$('#auth-policy-done')?.addEventListener('click', () => $('#auth-policy-dialog')?.close());
$('#auth-policy-dialog')?.addEventListener('click', (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});

$('#register-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    const policiesAccepted = Boolean($('#register-policies-accepted')?.checked);
    if (!policiesAccepted) throw new Error(errors.policies_required);
    const input = { ...formData(event.currentTarget), policiesAccepted };
    if(approvalRegistration&&!pilotToken&&!teamToken){
      registrationAccount={...input,language:localStorage.getItem('alhadeera-preview-language')==='en'?'en':'ar'};
      $('#guest-view').hidden=true;$('#member-view').hidden=false;
      document.body.classList.remove('guest-mode');document.body.classList.add('member-mode');
      $('.member-head').hidden=true;$('#verification-status').hidden=true;$('#farms-list').hidden=true;$('#location-dialog').hidden=true;
      $('#farm-form').hidden=false;$('#farm-form-title').textContent='الباقة وبيانات مزرعتك';
      $('#farm-submit').firstChild.textContent='إرسال طلب التسجيل ';
      const contact=$('#secondary-contact'),needsPhone=Boolean(input.email);
      contact.name=needsPhone?'contactPhone':'contactEmail';contact.type=needsPhone?'tel':'email';contact.value='';contact.placeholder=needsPhone?'+971501234567':'name@farm.com';
      $('#secondary-contact-label .field-label').textContent=needsPhone?'رقم الهاتف للتواصل':'البريد الإلكتروني للتواصل';
      $('#farm-form-title').scrollIntoView({block:'start'});return;
    }
    if (googleProof?.purpose === 'register') {
      await api('/auth/google/complete', { method: 'POST', body: JSON.stringify({ displayName: input.displayName, policiesAccepted }) });
      googleProof = null;
      await refresh();
      showMessage('تم تفعيل حسابك عبر Google. أكمل بيانات مزرعتك.');
      return;
    }
    const { userId, verificationToken, verificationMethod, verificationExpiresAt, verificationSent } = await api('/auth/register', {
      method: 'POST', body: JSON.stringify({...input,pilotToken,teamToken,language:localStorage.getItem('alhadeera-preview-language')==='en'?'en':'ar'}),
    });
    $('#verification-user-id').value = userId;
    $('#demo-verification-code').textContent = verificationToken ?? '';
    $('.demo-code-note').hidden = !verificationToken;
    otpBoxes.forEach((box) => { box.value = ''; });
    syncVerificationCode();
    $('#login-form [name="identifier"]').value = input.email || input.phone;
    $('#verify-form').dataset.method = verificationMethod;
    $('#verify-heading').textContent = verificationMethod === 'phone' ? 'التحقق من رقم الهاتف' : 'تحقق من بريدك الإلكتروني';
    $('#verify-hint').textContent = 'أدخل رمز التأكيد المكوّن من ٦ أرقام.';
    $('#verify-target').textContent = input.email || input.phone;
    startVerificationCountdown(verificationExpiresAt);
    showTab('verify');
    showMessage(verificationToken ? 'تم إنشاء الحساب. استخدم رمز التجربة الظاهر.'
      : verificationSent ? 'أُرسل رمز التأكيد إلى بريدك.' : 'تعذّر إرسال الرمز. اضغط إرسال رمز جديد للمحاولة.',verificationSent === false);
  });
});
$('#verify-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (verificationDeadlineMs <= Date.now()) { showMessage('انتهت صلاحية الرمز. أصدر رمزًا جديدًا.', true); return; }
  submit(event.currentTarget, async () => {
    if ($('#verification-token').value.length !== otpBoxes.length) throw new Error('أدخل رمز التأكيد كاملًا.');
    await api('/auth/verify', { method: 'POST', body: JSON.stringify(formData(event.currentTarget)) });
    clearInterval(verificationCountdownInterval);
    verificationDeadlineMs = 0;
    await refresh();
    if (invitationReturn()) { location.assign(invitationReturn()); return; }
    showMessage('تم تأكيد الحساب. أكمل بيانات مزرعتك.');
  });
});
$('#renew-verification').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  message.hidden = true;
  try {
    const { verificationToken, verificationExpiresAt, verificationSent } = await api('/auth/verify/renew', {
      method: 'POST', body: JSON.stringify({ userId: $('#verification-user-id').value }),
    });
    $('#demo-verification-code').textContent = verificationToken ?? '';
    $('.demo-code-note').hidden = !verificationToken;
    otpBoxes.forEach((box) => { box.value = ''; });
    syncVerificationCode();
    startVerificationCountdown(verificationExpiresAt);
    showMessage(verificationToken ? 'صدر رمز تجربة جديد.' : verificationSent ? 'أُرسل رمز جديد إلى بريدك.' : 'تعذر إرسال الرمز. حاول مجددًا.',verificationSent === false);
  } catch (error) { showMessage(error.message, true); }
  finally { button.disabled = false; }
});
$('#reset-request-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    const { resetToken } = await api('/auth/password-reset/request', { method: 'POST', body: JSON.stringify(formData(event.currentTarget)) });
    if (!resetToken) { showMessage('إذا كان الحساب مؤهلًا للاستعادة، سيصلك رابط التعيين عبر البريد.'); return; }
    $('#reset-token').value = resetToken;
    showTab('reset-confirm');
    showMessage('استخدم رمز الاستعادة المحلي الظاهر. صلاحيته ١٥ دقيقة.');
  });
});
$('#reset-confirm-form').addEventListener('submit', (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    await api('/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify(formData(event.currentTarget)) });
    showTab('login');
    showMessage('تم تغيير كلمة المرور. سجّل الدخول بالكلمة الجديدة.');
  });
});
$('#login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submit(form, async () => {
    await portalReady;
    const linkingGoogle = googleProof?.purpose === 'link';
    await api(linkingGoogle ? '/auth/google/link' : '/auth/login', {
      method: 'POST', body: JSON.stringify(linkingGoogle ? { password: form.elements.password.value } : formData(form))
    });
    const invite = invitationReturn();
    if (invite) { window.location.replace(invite); return; }
    const workspace = await readMemberWorkspace();
    if (routeMember(workspace, true)) return;
    await refresh({ workspace });
  });
});
function updateSpeciesCount() {
  const count = $('#farm-form').querySelectorAll('[name="species"]:checked').length;
  $('#species-count').textContent = count === 0 ? 'لم تحدد أصنافًا' : count === 1 ? 'تم اختيار صنف واحد' : count === 2 ? 'تم اختيار صنفين' : `تم اختيار ${count} أصناف`;
}
$('#farm-form').addEventListener('change', (event) => {
  if (event.target.matches('[name="species"]')) updateSpeciesCount();
});
$('#farm-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submit(form, async () => {
    const fields = formData(form);
    const species = [...form.querySelectorAll('[name="species"]:checked')].map((item) => item.value);
    const sites = [...$('#sites-editor').children].map((item) => ({
      ...(item.dataset.siteId ? { id: item.dataset.siteId } : {}),
      name: item.querySelector('.site-name').value.trim(),
      latitude: item.querySelector('.site-latitude').value,
      longitude: item.querySelector('.site-longitude').value,
    }));
    if (!species.length) throw new Error('اختر صنفًا واحدًا على الأقل.');
    if (sites.some((site) => !site.latitude || !site.longitude)) throw new Error('حدّد جميع مواقع المزرعة على الخريطة.');
    if(approvalRegistration&&registrationAccount){
      await api('/auth/registration-request',{method:'POST',body:JSON.stringify({
        account:registrationAccount,farm:{...fields,species,sites},
        ...(googleProof?.purpose === 'register' ? {google:true} : {})
      })});
      registrationAccount=null;$('#register-form').reset();form.reset();
      $('#member-view').hidden=true;$('#guest-view').hidden=true;
      const result=document.createElement('section');result.id='approval-result';result.className='auth-heading';result.setAttribute('role','status');
      const heading=document.createElement('h2');heading.textContent='وصل طلبك، أهلًا بك في الحظيرة';
      const text=document.createElement('p');text.textContent='طلب التسجيل بانتظار اعتماد إدارة المنصة. لم يُخصم أي مبلغ، وسيُتاح الدخول بعد تفعيل حسابك.';
      const link=document.createElement('a');link.href='/login';link.className='primary';link.textContent='العودة إلى تسجيل الدخول';result.append(heading,text,link);$('.panel').append(result);return;
    }
    const existingFarmId = form.dataset.farmId;
    await api(existingFarmId ? '/farms/profile' : '/farms', { method: 'POST',
      body: JSON.stringify({ ...fields, ...(existingFarmId ? { farmId: existingFarmId } : form.dataset.enrollment==='paid'?{enrollment:'paid'}:{}), species, sites }) });
    form.reset();
    if (!existingFarmId) { window.location.replace('/owner-preview.html'); return; }
    await refresh();
    showMessage('تم حفظ بيانات المزرعة.');
  });
});
$('#plan-select').addEventListener('change', () => {
  const limit = selectedPlan()?.siteLimit ?? 1;
  while ($('#sites-editor').children.length > limit) removeSite($('#sites-editor').lastElementChild);
  updateSiteControls();
});
$('#add-site').addEventListener('click', () => addSite());
$('#map-zoom-in').addEventListener('click', () => { if (fallbackMap && !map) { fallbackMap.zoom = Math.min(18, fallbackMap.zoom + 1); renderFallbackMap(); } });
$('#map-zoom-out').addEventListener('click', () => { if (fallbackMap && !map) { fallbackMap.zoom = Math.max(3, fallbackMap.zoom - 1); renderFallbackMap(); } });
$('#map-search-submit').addEventListener('click', searchMap);
$('#map-search-query').addEventListener('input', () => {
  $('#map-search-status').textContent = '';
  $('#map-search-results').hidden = true;
});
for (const [input, button] of [['#map-search-query', '#map-search-submit'], ['#google-map-url', '#use-google-link']]) {
  $(input).addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    $(button).click();
  });
}
$('#use-google-link').addEventListener('click', () => {
  const location = parseGoogleMapsLocation($('#google-map-url').value);
  if (!location) {
    $('#map-error').textContent = 'لم أجد إحداثيات في الرابط. افتح المكان في Google Maps ثم انسخ العنوان الكامل من شريط المتصفح، وليس رابط المشاركة المختصر.';
    $('#map-error').hidden = false;
    return;
  }
  chooseLocation(location);
});
$('#my-location').addEventListener('click', () => {
  if (!navigator.geolocation) return;
  const mode = locationMode;
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { if (locationMode === mode) { chooseLocation({ latitude: coords.latitude, longitude: coords.longitude }); if (map) map.setZoom(16); } },
    () => { if (locationMode === mode) { $('#map-error').textContent = 'تعذر الحصول على موقع الجهاز. يمكنك اختيار النقطة من الخريطة.'; $('#map-error').hidden = false; } },
    { enableHighAccuracy: true, timeout: 10000 },
  );
});
$('#confirm-location').addEventListener('click', async () => {
  if (!pendingLocation || !locationMode) return;
  const { latitude, longitude, name } = pendingLocation;
  if (locationMode.type === 'create') {
    const site = locationMode.site;
    const siteName = site.querySelector('.site-name');
    if (siteName.type === 'hidden') siteName.value = availableSiteName(site, name || site.querySelector('.site-title strong').textContent);
    site.querySelector('.site-latitude').value = latitude;
    site.querySelector('.site-longitude').value = longitude;
    site.querySelector('.site-location-status').textContent = name || `تم تحديد الموقع: ${latitude.toFixed(5)}، ${longitude.toFixed(5)}`;
    site.querySelector('.site-map-caption').textContent = 'تم تحديد الموقع';
    site.querySelector('.site-map-art').classList.add('has-location');
    closeLocationMap();
    return;
  }
  $('#confirm-location').disabled = true;
  try {
    await api('/sites/location', { method: 'POST', body: JSON.stringify({ farmId: locationMode.farm.id, siteId: locationMode.site.id, latitude, longitude }) });
    await refresh();
    showMessage('تم تحديث موقع المزرعة.');
  } catch (error) { $('#map-error').textContent = error.message; $('#map-error').hidden = false; }
  finally { updateMapCoordinates(); }
});
$('#logout').addEventListener('click', async () => {
  try {
    await api('/auth/logout', { method: 'POST', body: '{}' });
    try {
      sessionStorage.removeItem('alhadeera.field.unlock');
      localStorage.setItem('alhadeera.field.lock',crypto.randomUUID());
    } catch { /* Login state has already been cleared on the server. */ }
    await refresh();
    showTab('login');
    history.replaceState(null,'','/?view=login');
  }
  catch (error) { showMessage(error.message, true); }
});

async function start() {
  const entryParams=new URLSearchParams(location.search);
  const loginEntry = location.pathname==='/login'||entryParams.get('view') === 'login';
  const registrationEntry = location.pathname==='/register'||entryParams.get('view') === 'register';
  if (loginEntry) showTab('login');
  else if (registrationEntry) showTab('register');
  try {
    const session = await api('/me');
    const invite = invitationReturn();
    if (session.user && invite) { location.replace(invite); return; }
    const workspace = session.user ? await readMemberWorkspace() : null;
    if (workspace && routeMember(workspace, !resetFromMail && !pilotToken)) return;
    const meta = await api('/meta');
    approvalRegistration=meta.registrationMode==='approval'&&!pilotToken&&!teamToken;
    if (!meta.localDemo) {
      $('#register-phone').hidden = !approvalRegistration;
      $('.preview-link').hidden = true;
      const envBadge = $('.environment');
      if (envBadge) envBadge.textContent = meta.closedPilot ? 'نسخة تجريبية مغلقة' : 'الحظيرة';
      $('.intro p').textContent = 'تسجيل الدخول إلى حسابك أو الانضمام من خلال دعوة.';
      const pickBtn = $('#feedback-pick');
      if (pickBtn) pickBtn.hidden = true;
      $('#register-tab').hidden = !meta.closedPilot || (!approvalRegistration&&!pilotToken && !teamToken);
      if ($('#register-tab').hidden || teamToken) showTab('login');
      if(registrationEntry&&$('#register-tab').hidden)showMessage('التجربة الحالية بالدعوة. استخدم رابط الدعوة المرسل إليك أو سجّل الدخول إلى حسابك.');
    }
    if(approvalRegistration){
      document.title='الحظيرة | التسجيل والدخول';
      $('.intro p').textContent='اختر باقتك وأكمل بيانات مزرعتك دون دفع. يُفعّل الحساب بعد اعتماد إدارة المنصة.';
      document.querySelector('body > footer').textContent='التجربة المغلقة · التسجيل دون دفع · التفعيل باعتماد إدارة المنصة';
      $('#register-form .primary').firstChild.textContent='متابعة إلى بيانات المزرعة ';
      const priceNote=document.createElement('p');priceNote.id='approval-plan-summary';priceNote.className='hint';priceNote.setAttribute('aria-live','polite');$('#plan-select').closest('label').after(priceNote);
      const back=document.createElement('button');back.type='button';back.className='text-button';back.textContent='العودة إلى بيانات الحساب';back.addEventListener('click',()=>showTab('register'));$('#farm-form').append(back);
      for(const steps of [$('#register-form .auth-steps'),$('#farm-form .auth-steps')]){steps.children[1].lastChild.textContent=' المزرعة';steps.children[2].lastChild.textContent=' الاعتماد';}
      $('#farm-form .auth-steps').children[2].classList.remove('current');$('#farm-form .auth-steps').children[1].classList.add('current');
      const countries=$('#farm-country');countries.replaceChildren(...(meta.countries??[]).map(c=>new Option(c.name,c.code)));$('#farm-country-label').hidden=(meta.countries??[]).length<2;
    }
    plans = meta.plans;
    for (const plan of meta.plans) {
      const option = document.createElement('option');
      option.value = plan.code;
      option.textContent = `${plan.name} · حتى ${plan.headLimit} رأس · ${plan.userLimit} مستخدمين`;
      $('#plan-select').append(option);
    }
    const requestedPlan=plans.find(plan=>plan.code===entryParams.get('plan'));
    if(registrationEntry&&requestedPlan)$('#plan-select').value=requestedPlan.code;
    addSite(true);
    const farm = await refresh({ session, workspace, meta });
    if (meta.socialLoginAvailable && (approvalRegistration || meta.localDemo) && !resetFromMail) {
      showGoogleButton();
      if (entryParams.has('google') && !farm && !$('#guest-view').hidden) await showGoogleReturn(entryParams.get('google'), entryParams.get('reason'));
    }
    if (resetFromMail && /^[A-Za-z0-9_-]{43}$/.test(resetFromMail)) {
      if (!session.user) {
        $('#reset-token').value = resetFromMail;
        $('#reset-token').closest('label').hidden = true;
        showTab('reset-confirm');
      } else showMessage('سجّل الخروج من الحساب الحالي ثم افتح رابط الاستعادة مجددًا.');
    }
  } catch (error) { showMessage(error.message, true); }
}
const portalReady = start();
