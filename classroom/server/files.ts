// Sends the built web app: compressed, and kept by the browser for as long as each file can't change.
import type http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SQUEEZE = new Set(['.html', '.js', '.css', '.svg']);

/** The request's address, or null when it can't be read, such as "//" or "/%zz". */
export function readUrl(raw: string | undefined): URL | null {
  try {
    const url = new URL(raw ?? '/', 'http://localhost');
    decodeURIComponent(url.pathname);
    return url;
  } catch {
    return null;
  }
}
export function badAddress(res: http.ServerResponse): void {
  res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('That web address isn’t right. Check the link and try again.');
}

export function staticFiles(dir: string | undefined) {
  const packed = new Map<string, Buffer>();
  return (req: http.IncomingMessage, url: URL, res: http.ServerResponse): void => {
    if (!dir || !existsSync(dir)) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Web app not built. Run npm run classroom:build.');
      return;
    }
    let file = path.join(dir, path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(dir) || file.includes('\0') || !existsSync(file) || statSync(file).isDirectory()) file = path.join(dir, 'index.html');
    const ext = path.extname(file);
    // Vite puts a hash of the contents in every name under assets, so those never change.
    const cache = file.startsWith(path.join(dir, 'assets') + path.sep) ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    const headers: http.OutgoingHttpHeaders = { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': cache };
    const accepts = String(req.headers['accept-encoding'] ?? '');
    const how = !SQUEEZE.has(ext) ? '' : /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
    if (SQUEEZE.has(ext)) headers.vary = 'accept-encoding';
    if (!how) return void res.writeHead(200, headers).end(readFileSync(file));
    const key = `${how}:${file}:${statSync(file).mtimeMs}`;
    let body = packed.get(key);
    if (!body) {
      const raw = readFileSync(file);
      body = how === 'br' ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : gzipSync(raw, { level: 9 });
      packed.set(key, body);
    }
    res.writeHead(200, { ...headers, 'content-encoding': how }).end(body);
  };
}
