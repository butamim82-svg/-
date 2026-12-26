import { createDecipheriv } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inTransaction } from './farm-operations.mjs';

const appRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const varDir = path.resolve(appRoot, 'var');
const defaultStatePath = path.resolve(varDir, 'platform-admin-state.json');

function resolveStatePath(customPath) {
  if (!customPath) return defaultStatePath;
  return path.resolve(customPath);
}

function canDecryptSecret(encrypted, key, accountId) {
  if (typeof encrypted !== 'string' || !encrypted || encrypted === 'local-demo-totp' || !key || typeof accountId !== 'string') {
    return false;
  }
  const parts = encrypted.split('.');
  if (parts.length !== 3) return false;
  try {
    const [iv, tag, blob] = parts.map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(accountId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(blob), decipher.final()]).length > 0;
  } catch {
    return false;
  }
}

// Persists ONLY account credentials (hashed passwords, encrypted TOTP secrets, hashed recovery codes).
// Active sessions are intentionally NEVER persisted to disk or restored across restarts.
export async function saveEmbeddedPlatformAdminState(db, config, { statePath = config?.statePath } = {}) {
  if (!db?.isEmbedded || !config?.key) return false;
  const targetPath = resolveStatePath(statePath);
  if (!statePath && !targetPath.startsWith(varDir + path.sep)) return false;

  const snapshot = await db.withConnection(async () => {
    const accounts = await db.prepare(`
      SELECT id, email, display_name, role, password_hash, totp_secret, last_step,
             created_at, last_login_at, disabled_at, disable_reason, reactivated_at,
             version, country_code
      FROM platform_admin_accounts
      ORDER BY record_order ASC
    `).all();
    const validAccounts = accounts.filter((row) => canDecryptSecret(row.totp_secret, config.key, row.id));
    if (!validAccounts.length) return null;

    const validIds = new Set(validAccounts.map((row) => row.id));
    const recoveryCodes = (await db.prepare(`
      SELECT id, account_id, code_hash, used_at, created_at
      FROM platform_admin_recovery_codes
      ORDER BY record_order ASC
    `).all()).filter((row) => validIds.has(row.account_id));

    return {
      savedAt: new Date().toISOString(),
      accounts: validAccounts,
      recoveryCodes,
    };
  });

  if (!snapshot) return false;

  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.tmp`;
  await writeFile(tempPath, JSON.stringify(snapshot), { mode: 0o600 });
  await rename(tempPath, targetPath);
  await db.checkpoint?.();
  return true;
}

export async function restoreEmbeddedPlatformAdminState(db, config, { statePath = config?.statePath } = {}) {
  if (!db?.isEmbedded || !config?.key) return { restored: false };
  const targetPath = resolveStatePath(statePath);
  if (!statePath && !targetPath.startsWith(varDir + path.sep)) return { restored: false };

  let parsed;
  try {
    parsed = JSON.parse(await readFile(targetPath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return { restored: false };
    console.warn('[Alhadeera] Could not read persistent platform admin state:', error?.message ?? error);
    return { restored: false };
  }

  const savedAccounts = Array.isArray(parsed?.accounts)
    ? parsed.accounts.filter((row) =>
      row &&
      typeof row.id === 'string' &&
      typeof row.email === 'string' &&
      typeof row.password_hash === 'string' &&
      canDecryptSecret(row.totp_secret, config.key, row.id))
    : [];
  if (!savedAccounts.length) return { restored: false };

  const savedCodes = Array.isArray(parsed?.recoveryCodes) ? parsed.recoveryCodes : [];
  const nowIso = new Date().toISOString();
  let restoredAccounts = 0;

  await db.withConnection(() => inTransaction(db, async () => {
    // Always invalidate prior admin sessions on restart; only account credentials persist.
    await db.prepare('DELETE FROM platform_admin_sessions').run();

    const existingRows = await db.prepare('SELECT id, email, role, totp_secret, version, last_step FROM platform_admin_accounts').all();
    const byId = new Map(existingRows.map((row) => [row.id, row]));

    for (const acc of savedAccounts) {
      const live = byId.get(acc.id);
      const liveValid = live && canDecryptSecret(live.totp_secret, config.key, live.id);
      const liveNewer = liveValid && Number(live.version ?? 0) > Number(acc.version ?? 0);
      if (liveNewer) continue;

      if (!liveValid || live.email !== acc.email || Number(live.version ?? 0) < Number(acc.version ?? 0)) {
        if (live) {
          await db.prepare(`
            UPDATE platform_admin_accounts
            SET email=?, display_name=?, role=?, password_hash=?, totp_secret=?,
                last_step=GREATEST(last_step, ?), last_login_at=?, disabled_at=?,
                disable_reason=?, reactivated_at=?, failures=0, failure_until=0,
                version=GREATEST(version, ?), country_code=?
            WHERE id=?
          `).run(
            acc.email,
            acc.display_name ?? '',
            acc.role,
            acc.password_hash,
            acc.totp_secret,
            Number(acc.last_step ?? 0),
            acc.last_login_at ?? null,
            acc.disabled_at ?? null,
            acc.disable_reason ?? null,
            acc.reactivated_at ?? null,
            Number(acc.version ?? 1),
            acc.country_code ?? null,
            acc.id
          );
        } else {
          const emailConflict = existingRows.find((row) => row.email === acc.email && row.id !== acc.id && !canDecryptSecret(row.totp_secret, config.key, row.id));
          if (emailConflict) {
            await db.prepare('UPDATE platform_admin_accounts SET email=? WHERE id=?')
              .run(`archived-${emailConflict.id.slice(0, 8)}@local.invalid`, emailConflict.id);
          }
          await db.prepare(`
            INSERT INTO platform_admin_accounts
              (id, email, display_name, role, password_hash, totp_secret, last_step,
               created_at, last_login_at, disabled_at, disable_reason, reactivated_at,
               failures, failure_until, version, country_code)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,?)
            ON CONFLICT (id) DO UPDATE SET
              email=excluded.email,
              display_name=excluded.display_name,
              role=excluded.role,
              password_hash=excluded.password_hash,
              totp_secret=excluded.totp_secret,
              last_step=GREATEST(platform_admin_accounts.last_step, excluded.last_step),
              last_login_at=excluded.last_login_at,
              disabled_at=excluded.disabled_at,
              disable_reason=excluded.disable_reason,
              reactivated_at=excluded.reactivated_at,
              failures=0,
              failure_until=0,
              version=GREATEST(platform_admin_accounts.version, excluded.version),
              country_code=excluded.country_code
          `).run(
            acc.id,
            acc.email,
            acc.display_name ?? '',
            acc.role,
            acc.password_hash,
            acc.totp_secret,
            Number(acc.last_step ?? 0),
            acc.created_at ?? nowIso,
            acc.last_login_at ?? null,
            acc.disabled_at ?? null,
            acc.disable_reason ?? null,
            acc.reactivated_at ?? null,
            Number(acc.version ?? 1),
            acc.country_code ?? null
          );
        }
        restoredAccounts++;

        const accountCodes = savedCodes.filter((c) => c && c.account_id === acc.id && typeof c.id === 'string' && typeof c.code_hash === 'string');
        if (accountCodes.length) {
          await db.prepare('DELETE FROM platform_admin_recovery_codes WHERE account_id=?').run(acc.id);
          for (const code of accountCodes) {
            await db.prepare(`
              INSERT INTO platform_admin_recovery_codes(id, account_id, code_hash, used_at, created_at)
              VALUES (?,?,?,?,?)
              ON CONFLICT (id) DO NOTHING
            `).run(code.id, code.account_id, code.code_hash, code.used_at ?? null, code.created_at ?? nowIso);
          }
        }
      }
    }
    return { ok: true, restoredAccounts };
  }));

  if (restoredAccounts > 0) {
    await db.checkpoint?.();
    console.log(`[Alhadeera] Restored persistent platform admin account credentials (${restoredAccounts} accounts; sessions require fresh sign-in).`);
    return { restored: true, restoredAccounts };
  }
  return { restored: false };
}
