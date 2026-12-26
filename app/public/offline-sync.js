// Automatic, zero-configuration offline caching and background sync queue
// for daily farm tasks and field reports. Activates silently whenever network
// connectivity drops and flushes idempotently once connectivity returns.

const QUEUE_PREFIX = 'alhadeera.auto-offline.queue.';
const SNAPSHOT_PREFIX = 'alhadeera.auto-offline.snapshot.';
const MAX_QUEUE_SIZE = 200;

const inFlight = new Map();

export function isNetworkOfflineError(error) {
  if (!navigator.onLine) return true;
  if (!error) return false;
  if (error.name === 'AbortError') return false;
  return error instanceof TypeError;
}

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function saveTaskSnapshot(farmId, snapshot) {
  if (!farmId || !snapshot) return;
  writeStorage(`${SNAPSHOT_PREFIX}${farmId}`, {
    ...snapshot,
    cachedAt: new Date().toISOString(),
  });
}

export function loadTaskSnapshot(farmId) {
  if (!farmId) return null;
  const cached = readStorage(`${SNAPSHOT_PREFIX}${farmId}`, null);
  return cached && Array.isArray(cached.tasks) ? cached : null;
}

export function readOfflineQueue(farmId) {
  if (!farmId) return [];
  const items = readStorage(`${QUEUE_PREFIX}${farmId}`, []);
  return Array.isArray(items) ? items : [];
}

function writeOfflineQueue(farmId, items) {
  writeStorage(`${QUEUE_PREFIX}${farmId}`, items.slice(-MAX_QUEUE_SIZE));
  window.dispatchEvent(new CustomEvent('alhadeera:offline-queue-changed', {
    detail: { farmId, count: items.length },
  }));
}

export function enqueueOfflineAction(farmId, { endpoint, payload, taskKey = null, label = '' }) {
  if (!farmId || !endpoint || !payload) return null;
  const queue = readOfflineQueue(farmId);
  if (taskKey) {
    const existing = queue.find((item) => item.taskKey === taskKey && !item.conflictError);
    if (existing) return existing;
  }
  const entry = {
    id: payload.id || crypto.randomUUID(),
    farmId,
    endpoint,
    payload: { ...payload, farmId, id: payload.id || crypto.randomUUID() },
    taskKey,
    label,
    queuedAt: new Date().toISOString(),
    conflictError: null,
  };
  queue.push(entry);
  writeOfflineQueue(farmId, queue);
  return entry;
}

export function dismissOfflineQueueItem(farmId, entryId) {
  if (!farmId || !entryId) return;
  const next = readOfflineQueue(farmId).filter((item) => item.id !== entryId);
  writeOfflineQueue(farmId, next);
}

export function clearFarmOfflineData(farmId) {
  if (!farmId) return;
  try {
    localStorage.removeItem(`${QUEUE_PREFIX}${farmId}`);
    localStorage.removeItem(`${SNAPSHOT_PREFIX}${farmId}`);
  } catch { /* Ignore storage errors. */ }
}

export async function flushOfflineQueue(farmId) {
  if (!farmId || !navigator.onLine) {
    const queue = readOfflineQueue(farmId);
    return { synced: 0, remaining: queue.filter((i) => !i.conflictError).length, conflicts: queue.filter((i) => i.conflictError).length, authRequired: false };
  }
  if (inFlight.has(farmId)) return inFlight.get(farmId);

  const run = (async () => {
    let queue = readOfflineQueue(farmId);
    const pending = queue.filter((item) => !item.conflictError);
    if (!pending.length) {
      return { synced: 0, remaining: 0, conflicts: queue.length, authRequired: false };
    }

    let synced = 0;
    let authRequired = false;
    let hadWeight = false;
    let hadTask = false;

    for (const entry of pending) {
      if (!navigator.onLine) break;
      let response;
      try {
        response = await fetch(entry.endpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Alhadeera-Request': '1' },
          body: JSON.stringify(entry.payload),
        });
      } catch {
        // Network dropped again mid-sync; preserve remaining items untouched.
        break;
      }

      if (response.ok) {
        queue = queue.filter((item) => item.id !== entry.id);
        synced += 1;
        if (entry.endpoint === '/api/farm-tasks/change') {
          hadTask = true;
          if (entry.payload?.kind === 'weight') hadWeight = true;
        } else if (entry.endpoint === '/api/feed/operations/dispatch' || entry.endpoint === '/api/herd/pen-audit' || entry.endpoint === '/api/farm-tasks/field-report') {
          hadTask = true;
        }
        writeOfflineQueue(farmId, queue);
      } else if (response.status === 401 || response.status === 403) {
        authRequired = true;
        break;
      } else if ([400, 404, 409].includes(response.status)) {
        let serverError = '';
        try { serverError = (await response.json())?.error || ''; } catch { /* Ignore */ }
        const message = serverError === 'farm_task_changed'
          ? 'تغيّرت حالة المهمة على الخادم أو أُنجزت مسبقاً.'
          : serverError === 'feed_stock_shortage'
            ? 'رصيد العلف الصالح لم يعد كافياً لصرف هذه الحصة.'
            : 'تعذّر قبول التسجيل تلقائياً لتغيّر بياناته على الخادم.';
        queue = queue.map((item) => item.id === entry.id ? { ...item, conflictError: message } : item);
        writeOfflineQueue(farmId, queue);
      } else {
        // 5xx transient server error — retry next cycle.
        break;
      }
    }

    const remaining = queue.filter((i) => !i.conflictError).length;
    const conflicts = queue.filter((i) => i.conflictError).length;
    if (synced > 0) {
      window.dispatchEvent(new CustomEvent('alhadeera:offline-synced', {
        detail: { farmId, synced, remaining, conflicts, hadTask, hadWeight },
      }));
      if (hadTask) window.dispatchEvent(new CustomEvent('alhadeera:tasks-updated'));
    }
    return { synced, remaining, conflicts, authRequired };
  })();

  inFlight.set(farmId, run);
  try {
    return await run;
  } finally {
    if (inFlight.get(farmId) === run) inFlight.delete(farmId);
  }
}
