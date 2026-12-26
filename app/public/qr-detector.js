let fallbackDecoder;

function loadFallbackDecoder() {
  fallbackDecoder ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/jsqr-1.4.0.js';
    script.onload = () => typeof window.jsQR === 'function' ? resolve(window.jsQR) : reject(new Error('QR decoder unavailable'));
    script.onerror = () => {
      script.remove();
      reject(new Error('QR decoder unavailable'));
    };
    document.head.append(script);
  }).catch((error) => {
    fallbackDecoder = undefined;
    throw error;
  });
  return fallbackDecoder;
}

export async function createQrDetector() {
  if (typeof window.BarcodeDetector === 'function') {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) return new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch { /* Use the local decoder when native QR detection is unavailable. */ }
  }

  const decode = await loadFallbackDecoder();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let nextFrameAt = 0;
  return {
    detect(video) {
      const now = performance.now();
      if (now < nextFrameAt || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return [];
      nextFrameAt = now + 125;
      const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      context.drawImage(video, 0, 0, width, height);
      const image = context.getImageData(0, 0, width, height);
      const result = decode(image.data, width, height, { inversionAttempts: 'dontInvert' });
      return result ? [{ rawValue: result.data }] : [];
    },
  };
}

// Haptic vibration + crisp visual confirmation pulse when a QR code is detected.
export function signalQrScanSuccess(viewEl) {
  try { navigator.vibrate?.(65); } catch { /* Ignore unsupported vibrate contexts. */ }
  if (!viewEl || typeof viewEl.animate !== 'function') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    viewEl.animate([
      { outline: '4px solid #48c87e', outlineOffset: '-4px' },
      { outline: '4px solid transparent', outlineOffset: '-4px' },
    ], { duration: 280, easing: 'ease-out' });
  } catch { /* Ignore animation errors on detached nodes. */ }
}

function torchIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z');
  svg.append(path);
  return svg;
}

// Attaches a compact flashlight/torch toggle inside the camera viewfinder ONLY
// when the active camera track supports torch control.
export function attachCameraTorch(stream, hostEl) {
  const track = stream?.getVideoTracks?.()[0];
  if (!track || !hostEl || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
    return () => {};
  }
  let supportsTorch = false;
  try {
    supportsTorch = Boolean(track.getCapabilities()?.torch);
  } catch {
    supportsTorch = false;
  }
  if (!supportsTorch) return () => {};

  hostEl.querySelector('.qr-torch-btn')?.remove();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'qr-torch-btn';
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', 'تشغيل الفلاش');
  button.title = 'تشغيل الفلاش';
  const label = document.createElement('span');
  label.textContent = 'الفلاش';
  button.append(torchIconSvg(), label);
  hostEl.append(button);

  let torchOn = false;
  let toggling = false;
  button.addEventListener('click', async () => {
    if (toggling || track.readyState !== 'live') return;
    toggling = true;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      torchOn = next;
      button.classList.toggle('is-on', torchOn);
      button.setAttribute('aria-pressed', String(torchOn));
      button.setAttribute('aria-label', torchOn ? 'إيقاف الفلاش' : 'تشغيل الفلاش');
      button.title = torchOn ? 'إيقاف الفلاش' : 'تشغيل الفلاش';
      try { navigator.vibrate?.(20); } catch { /* Ignore */ }
    } catch {
      button.hidden = true;
    } finally {
      toggling = false;
    }
  });

  return () => {
    if (torchOn && track.readyState === 'live') {
      track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
    }
    button.remove();
  };
}
