// Passwords and slowing down people who guess them.
import type http from 'node:http';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { HttpError } from './core';

/** Off the main thread, so a whole school signing in at 9:00 doesn't freeze everyone else's pages. */
const derive = (pw: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => scrypt(pw, salt, 32, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPasswordAsync(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(pw, salt)).toString('hex')}`;
}
export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = await derive(pw, Buffer.from(salt, 'hex'));
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The caller's address. Behind a host's proxy the socket is private, and the proxy adds the real address last. */
export function addressOf(req: http.IncomingMessage): string {
  const socket = (req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
  const isPrivate = /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(socket);
  const forwarded = isPrivate ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
  return forwarded || socket;
}

const WINDOW_MS = 15 * 60_000;
/** Wrong tries allowed in 15 minutes: one person on one network, one account from anywhere, one network for all accounts. */
const LIMITS = { pair: 10, account: 50, network: 200 };

/** Counts wrong passwords in memory. Restarting the server forgets them, which is fine for a 15 minute pause. */
export function signInGuard(clock: () => number = Date.now) {
  const wrong = new Map<string, number[]>();
  const keys = (email: string, ip: string): [string, number][] => [
    [`pair:${email}|${ip}`, LIMITS.pair],
    [`account:${email}`, LIMITS.account],
    [`network:${ip}`, LIMITS.network],
  ];
  const recent = (key: string) => (wrong.get(key) ?? []).filter((t) => clock() - t < WINDOW_MS);
  return {
    /** Counts this try as wrong until `right` says otherwise, so many tries at the same instant can't slip past. */
    attempt(email: string, ip: string): void {
      if (wrong.size > 20_000) for (const k of wrong.keys()) if (!recent(k).length) wrong.delete(k);
      for (const [k, max] of keys(email, ip)) {
        const r = recent(k);
        if (r.length >= max) {
          const min = Math.max(1, Math.ceil((r[0]! + WINDOW_MS - clock()) / 60_000));
          throw new HttpError(429, `Too many wrong passwords. Wait ${min} minute${min === 1 ? '' : 's'} and try again, or ask your teacher or school office for a new password.`);
        }
      }
      for (const [k] of keys(email, ip)) wrong.set(k, [...recent(k), clock()]);
    },
    right(email: string, ip: string): void {
      const [pair, account, network] = keys(email, ip).map(([k]) => k) as [string, string, string];
      wrong.delete(pair);
      for (const k of [account, network]) wrong.set(k, recent(k).slice(0, -1));
    },
    /** A new password from the office clears the way straight away. */
    forget(email: string): void {
      for (const k of wrong.keys()) if (k === `account:${email}` || k.startsWith(`pair:${email}|`)) wrong.delete(k);
    },
  };
}
