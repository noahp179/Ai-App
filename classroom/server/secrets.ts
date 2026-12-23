// A school's AI and payment keys, locked before they are saved. A stolen copy of the database can't be used to spend the school's money.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const MARK = 'locked:1:';

/**
 * The lock comes from TEACHAID_SECRET_KEY when it is set. Otherwise one is made and kept in a file beside the
 * database, readable only by the server's own account. Keep it apart from database backups.
 */
export function secretBox(dbPath: string, given = process.env.TEACHAID_SECRET_KEY) {
  let key: Buffer | null = given?.trim() ? createHash('sha256').update(given.trim()).digest() : null;
  const file = `${dbPath}.key`;
  const lock = (make: boolean): Buffer | null => {
    if (key) return key;
    if (dbPath !== ':memory:' && existsSync(file)) return (key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex'));
    if (!make) return null;
    key = randomBytes(32);
    if (dbPath !== ':memory:') writeFileSync(file, key.toString('hex'), { mode: 0o600, flag: 'wx' });
    return key;
  };
  return {
    isSealed: (saved: string) => saved.startsWith(MARK),
    seal(plain: string): string {
      if (!plain) return '';
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', lock(true)!, iv);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
    },
    /** The key itself, or '' when it can't be unlocked, which the app treats as "no key: enter it again". */
    open(saved: string): string {
      if (!saved.startsWith(MARK)) return saved;
      try {
        const raw = Buffer.from(saved.slice(MARK.length), 'base64');
        const d = createDecipheriv('aes-256-gcm', lock(false)!, raw.subarray(0, 12));
        d.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
      } catch {
        return '';
      }
    },
  };
}
