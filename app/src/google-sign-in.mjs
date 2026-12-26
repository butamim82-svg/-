import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createLoginSession, login, normalizeEmail } from './auth.mjs';
import { requestPilotRegistration } from './pilot-registration.mjs';

const flowAge = 600;
const proofAge = 1200;
const flowCookie = '__Host-alhadeera_google_flow';
const proofCookie = '__Host-alhadeera_google_proof';
const issuers = ['https://accounts.google.com', 'accounts.google.com'];
const randomToken = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const expires = age => new Date(Date.now() + age * 1000).toISOString();
const cookie = (name, value, age) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${age}`;
const clearedFlow = cookie(flowCookie, '', 0);
const clearedProof = cookie(proofCookie, '', 0);

function cookieHash(request, name) {
  const value = request.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
  return validToken(value) ? digest(value) : null;
}

async function exchange(code, verifier, config, redirectUri) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirectUri
    }),
    signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) {
    let oauthError = `http_${response.status}`;
    try {
      const payload = await response.json();
      if (typeof payload?.error === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(payload.error)) {
        oauthError = payload.error;
      }
    } catch {
      // Ignore unparseable token error bodies
    }
    throw new Error(`google_exchange_${oauthError}`);
  }
  return (await response.json()).id_token;
}

export async function verifyGoogleIdentity(token, jwks, clientId, nonce) {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: issuers, audience: clientId, algorithms: ['RS256'],
    requiredClaims: ['exp', 'iat', 'sub', 'nonce'], maxTokenAge: '10 minutes', clockTolerance: 5
  });
  const { sub, email_verified, hd, aud, azp } = payload;
  const email = normalizeEmail(payload.email);
  if (!email || email_verified !== true || payload.nonce !== nonce ||
      typeof sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(sub) ||
      (Array.isArray(aud) && aud.length !== 1 && azp !== clientId) ||
      (azp !== undefined && azp !== clientId)) throw new Error('google_identity_invalid');
  return {
    subject: sub, email,
    authoritativeEmail: email.endsWith('@gmail.com') || typeof hd === 'string' && hd.length > 0
  };
}

function resolveRequestOrigin(request, configuredOrigin, preferForwardedHost = false) {
  const forwardedHost = String(request.headers['x-forwarded-host'] || '').split(',')[0].trim();
  if (preferForwardedHost && forwardedHost && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(forwardedHost)) {
    return `https://${forwardedHost}`;
  }
  if (configuredOrigin) return configuredOrigin;
  const rawHost = String(forwardedHost || request.headers.host || 'localhost:3000').split(',')[0].trim();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
  const rawProto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = isLocal ? (rawProto === 'https' ? 'https' : 'http') : 'https';
  return `${proto}://${rawHost}`;
}

export function createGoogleSignIn(db, config, origin, options = {}) {
  const jwks = options.jwks ?? createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 6000 });
  const exchangeCode = options.exchangeCode ?? exchange;
  const allowPopupFallback = Boolean(options.allowPopupFallback);

  async function clear(request) {
    await db.prepare('DELETE FROM google_sign_in_flows WHERE browser_hash=?').run(cookieHash(request, flowCookie));
    await db.prepare('DELETE FROM google_sign_in_proofs WHERE browser_hash=?').run(cookieHash(request, proofCookie));
    return [clearedFlow, clearedProof];
  }

  async function start(request) {
    await clear(request);
    await db.prepare('DELETE FROM google_sign_in_flows WHERE expires_at <= NOW()').run();
    await db.prepare('DELETE FROM google_sign_in_proofs WHERE expires_at <= NOW()').run();
    const redirectUri = new URL('/api/auth/google/callback', resolveRequestOrigin(request, origin, allowPopupFallback)).href;
    const browser = randomToken(), state = randomToken(), nonce = randomToken(), verifier = randomToken();
    await db.prepare(`INSERT INTO google_sign_in_flows(browser_hash,state_hash,nonce,verifier,expires_at)
      VALUES(?,?,?,?,?::timestamptz)`).run(digest(browser), digest(state), nonce, verifier, expires(flowAge));
    const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorization.search = new URLSearchParams({
      client_id: config.clientId, redirect_uri: redirectUri, response_type: 'code',
      scope: 'openid email', state, nonce, code_challenge: digest(verifier),
      code_challenge_method: 'S256', prompt: 'select_account'
    });
    return { url: authorization.href, cookies: [cookie(flowCookie, browser, flowAge), clearedProof] };
  }

  async function callback(request, params) {
    const cookies = [clearedFlow];
    const state = params.get('state');
    if (!validToken(state)) return { status: 'failed', reason: 'invalid_state', cookies };
    const browserHash = cookieHash(request, flowCookie);
    let flow = browserHash
      ? await db.prepare(`DELETE FROM google_sign_in_flows
          WHERE browser_hash=? AND state_hash=? AND expires_at>NOW() RETURNING nonce,verifier`)
          .get(browserHash, digest(state))
      : null;
    if (!flow && allowPopupFallback) {
      flow = await db.prepare(`DELETE FROM google_sign_in_flows
        WHERE state_hash=? AND expires_at>NOW() RETURNING nonce,verifier`)
        .get(digest(state));
    }
    if (!flow) return { status: 'failed', reason: 'flow_not_found', cookies };
    const code = params.get('code');
    if (params.has('error') || !code || code.length > 4096) {
      return { status: params.get('error') === 'access_denied' ? 'cancelled' : 'failed', reason: params.get('error') || 'missing_code', cookies };
    }
    let identity;
    try {
      const redirectUri = new URL('/api/auth/google/callback', resolveRequestOrigin(request, origin, allowPopupFallback)).href;
      const token = await exchangeCode(code, flow.verifier, config, redirectUri);
      identity = await verifyGoogleIdentity(token, jwks, config.clientId, flow.nonce);
    } catch (error) {
      const reason = typeof error?.message === 'string' && /^[a-z0-9_:-]{1,64}$/i.test(error.message)
        ? error.message
        : (error?.code || error?.name || 'exchange_error');
      console.warn('[Alhadeera Google Sign-In] callback failed:', reason);
      return { status: 'failed', reason, cookies };
    }
    const known = await db.prepare('SELECT id FROM users WHERE google_subject=?').get(identity.subject);
    if (known) {
      const session = await createLoginSession(db, known.id);
      return session?.token ? { token: session.token, userId: known.id, cookies } : { status: 'inactive', cookies };
    }
    const pending = await db.prepare('SELECT state FROM pilot_registration_requests WHERE google_subject=?').get(identity.subject);
    if (pending) return { status: pending.state === 'pending' ? 'pending' : 'inactive', cookies };

    const existing = await db.prepare('SELECT id, google_subject AS googleSubject, email_verified_at AS emailVerifiedAt FROM users WHERE email=?').get(identity.email);
    if (existing && allowPopupFallback && identity.authoritativeEmail && existing.emailVerifiedAt && !existing.googleSubject) {
      await db.prepare('UPDATE users SET google_subject=? WHERE id=? AND google_subject IS NULL').run(identity.subject, existing.id);
      const session = await createLoginSession(db, existing.id);
      return session?.token ? { token: session.token, userId: existing.id, cookies } : { status: 'inactive', cookies };
    }
    const purpose = existing ? 'link' : 'register';
    if (!existing && !identity.authoritativeEmail) return { status: 'use_email', cookies };
    const browser = randomToken();
    await db.prepare(`INSERT INTO google_sign_in_proofs(browser_hash,subject,email,purpose,expires_at)
      VALUES(?,?,?,?,?::timestamptz)`).run(digest(browser), identity.subject, identity.email, purpose, expires(proofAge));
    return { status: purpose, cookies: [...cookies, cookie(proofCookie, browser, proofAge)] };
  }

  async function proof(request) {
    return db.prepare(`SELECT email,purpose
      FROM google_sign_in_proofs WHERE browser_hash=? AND expires_at>NOW()`).get(cookieHash(request, proofCookie));
  }

  async function withProof(request, purpose, action) {
    const hash = cookieHash(request, proofCookie);
    if (!hash) return { error: 'google_sign_in_expired' };
    return db.withConnection(async () => {
      await db.exec('BEGIN IMMEDIATE');
      try {
        const row = await db.prepare(`SELECT subject,email FROM google_sign_in_proofs
          WHERE browser_hash=? AND expires_at>NOW() AND purpose=? FOR UPDATE`).get(hash, purpose);
        const result = row ? await action(row) : { error: 'google_sign_in_expired' };
        if (result.error) {
          await db.exec('ROLLBACK');
          return result;
        }
        await db.prepare('DELETE FROM google_sign_in_proofs WHERE browser_hash=?').run(hash);
        await db.exec('COMMIT');
        return { ...result, cookies: [clearedProof] };
      } catch (error) {
        await db.exec('ROLLBACK');
        if (error.code === '23505') return { error: 'google_already_linked' };
        throw error;
      }
    });
  }

  return {
    start, callback, proof, clear,
    register: (request, input) => withProof(request, 'register', row => requestPilotRegistration(db, input, row)),
    completeLocal: (request, displayName) => withProof(request, 'register', async row => {
      const name = typeof displayName === 'string' ? displayName.trim() : '';
      if (name.length < 2 || name.length > 120) return { error: 'invalid_registration' };
      const existing = await db.prepare('SELECT 1 FROM users WHERE email=? OR google_subject=?').get(row.email, row.subject);
      if (existing) return { error: 'registration_exists' };
      const userId = randomUUID();
      const now = new Date().toISOString();
      await db.prepare(`INSERT INTO users(id,email,phone,display_name,password_hash,created_at,email_verified_at,google_subject)
        VALUES(?,?,?,?,?,?,?,?)`).run(userId, row.email, null, name, 'google-only', now, now, row.subject);
      const session = await createLoginSession(db, userId);
      return session?.token ? session : { error: session?.error ?? 'account_inactive' };
    }),
    link: (request, password) => withProof(request, 'link', async row => {
      const session = await login(db, row.email, password);
      if (!session?.token) return { error: session?.error ?? 'invalid_credentials' };
      const bound = await db.prepare(`UPDATE users SET google_subject=?
        WHERE id=? AND email=? AND (google_subject IS NULL OR google_subject=?)`)
        .run(row.subject, session.user.id, row.email, row.subject);
      return bound.changes ? session : { error: 'google_already_linked' };
    })
  };
}
