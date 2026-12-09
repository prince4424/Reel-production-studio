import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { sign, verify } from '../lib/crypto.js';

const COOKIE = 'rps_session';
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const attempts = new Map<string, { count: number; until: number }>();

function isAuthed(req: Request) {
  if (!config.appPassword) return true;
  const v = verify(req.cookies?.[COOKIE]);
  if (!v) return false;
  const ts = Number(v.split(':')[1]);
  return Number.isFinite(ts) && Date.now() - ts < MAX_AGE_MS;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: 'Login required', code: 'auth_required' });
}

export const authRouter = Router();

authRouter.get('/status', (req, res) => {
  res.json({ required: !!config.appPassword, authenticated: isAuthed(req) });
});

authRouter.post('/login', (req, res) => {
  const ip = req.ip ?? 'x';
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
  const pw = String(req.body?.password ?? '');
  const ok =
    !!config.appPassword &&
    pw.length === config.appPassword.length &&
    crypto.timingSafeEqual(Buffer.from(pw), Buffer.from(config.appPassword));
  if (!ok) {
    const count = (a?.count ?? 0) + 1;
    attempts.set(ip, { count, until: count >= 5 ? Date.now() + 60_000 : 0 });
    return res.status(401).json({ error: 'Wrong password' });
  }
  attempts.delete(ip);
  res.cookie(COOKIE, sign(`s:${Date.now()}`), {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: MAX_AGE_MS,
  });
  res.json({ ok: true });
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});
