import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const hash = input => createHash('sha256').update(input).digest('hex');
const derive = promisify(scrypt);
const cookieOptions = (secure, maxAge) => ({ httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge });
const sessionLength = 7 * 24 * 60 * 60 * 1000;
const tokenPattern = /^[a-f0-9]{64}$/;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(password, salt, 64)).toString('hex');
}

export async function checkPassword(password, encoded = '0'.repeat(32) + ':' + '0'.repeat(128)) {
  const [salt, signature] = encoded.split(':');
  return timingSafeEqual(await derive(password, salt, 64), Buffer.from(signature, 'hex'));
}

export function session(db, res, organizationId, secure) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), organizationId, new Date(Date.now() + sessionLength).toISOString());
  res.cookie('fieldgate_session', token, cookieOptions(secure, sessionLength));
}

export function endSession(db, req, res, secure) {
  if (req.sessionToken) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(req.sessionToken));
  res.clearCookie('fieldgate_session', { ...cookieOptions(secure), maxAge: undefined });
}

export function cookieContext(db, secure) {
  const find = db.prepare(`
    SELECT o.id, o.name, o.email, o.logo FROM organizations o JOIN sessions s ON s.organization_id = o.id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `);
  return (req, res, next) => {
    const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map(item => {
      const [name, content] = item.trim().split('=', 2);
      return [name, content];
    }));
    const sessionToken = cookies.fieldgate_session;
    const supplied = cookies.fieldgate_csrf;
    const csrf = tokenPattern.test(supplied || '') ? supplied : randomBytes(32).toString('hex');
    if (csrf !== supplied) res.cookie('fieldgate_csrf', csrf, cookieOptions(secure, sessionLength));
    req.sessionToken = tokenPattern.test(sessionToken || '') ? sessionToken : null;
    req.organization = req.sessionToken ? find.get(hash(req.sessionToken), new Date().toISOString()) : null;
    res.locals.org = req.organization;
    res.locals.csrf = csrf;
    next();
  };
}
