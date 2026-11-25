import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { validateFlow } from './engine/engine';
import { listFlows, readFlowText, resetFlow, saveFlowText } from './flows';
import { hub, log, type LogEntry } from './logger';
import { dirs, files } from './paths';
import { loadSettings, publicSettings, updateSettings } from './settings';
import { isLoginLocked, loadState, MAX_BAD_LOGINS, resetBadLogins } from './state';
import { actionDocs } from './steps';
import { runner } from './runner';
import { telegramBot } from './telegram';
import { validateCatalog } from './watch/catalog';

export const TOKEN = process.env.QLTA_TOKEN || crypto.randomBytes(16).toString('hex');

function json(res: http.ServerResponse, code: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(s);
}

function readBody(req: http.IncomingMessage, max = 2_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > max) { reject(new Error('Dữ liệu quá lớn')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function openFolder(p: string): void {
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  try {
    spawn(cmd, [p], { detached: true, stdio: 'ignore' }).unref();
  } catch { /* bỏ qua */ }
}

export function startServer(preferredPort = 4747): Promise<{ port: number; url: string; close: () => void }> {
  const clients = new Set<http.ServerResponse>();
  const sse = (event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(msg);
  };
  hub.on('entry', (e: LogEntry) => sse('log', e));
  runner.on('status', (s) => sse('status', s));
  const hb = setInterval(() => { for (const c of clients) c.write(': hb\n\n'); }, 20000);
  hb.unref();

  let port = preferredPort;
  const server = http.createServer(async (req, res) => {
    try {
      const host = (req.headers.host ?? '').toLowerCase();
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) { res.writeHead(403).end('forbidden'); return; }
      const origin = req.headers.origin;
      if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) { res.writeHead(403).end('forbidden'); return; }

      const url = new URL(req.url ?? '/', `http://${host}`);
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(fs.readFileSync(`${dirs.ui}/index.html`));
        return;
      }
      if (url.pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
      if (!url.pathname.startsWith('/api/')) { res.writeHead(404).end('not found'); return; }

      const tok = (req.headers['x-qlta-token'] as string | undefined) ?? url.searchParams.get('t');
      if (tok !== TOKEN) { json(res, 401, { error: 'Thiếu hoặc sai mã truy cập. Hãy mở lại bằng Chay.bat.' }); return; }
      const p = url.pathname;

      if (p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: status\ndata: ${JSON.stringify(runner.getStatus())}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (p === '/api/status' && req.method === 'GET') {
        return json(res, 200, { run: runner.getStatus(), login: { locked: isLoginLocked(), bad: loadState().consecutiveBadLogins, max: MAX_BAD_LOGINS }, telegram: telegramBot.getStatus() });
      }
      if (p === '/api/logs' && req.method === 'GET') {
        return json(res, 200, hub.since(Number(url.searchParams.get('after') ?? 0), Number(url.searchParams.get('limit') ?? 1000)));
      }
      if (p === '/api/settings' && req.method === 'GET') return json(res, 200, publicSettings(loadSettings()));
      if (p === '/api/settings' && req.method === 'PUT') {
        const body = JSON.parse(await readBody(req));
        const { credentialsChanged, telegramChanged } = updateSettings(body);
        if (credentialsChanged) {
          resetBadLogins();
          log.info('Đã lưu cài đặt (thông tin đăng nhập thay đổi → mở khóa đăng nhập).');
        } else log.info('Đã lưu cài đặt.');
        if (telegramChanged) await telegramBot.syncConfig();
        return json(res, 200, publicSettings(loadSettings()));
      }
      if (p === '/api/notices-user' && req.method === 'GET') {
        return json(res, 200, { text: fs.existsSync(files.noticesUser) ? fs.readFileSync(files.noticesUser, 'utf8') : '[]\n' });
      }
      if (p === '/api/notices-user' && req.method === 'PUT') {
        const body = JSON.parse(await readBody(req)) as { text?: string };
        let value: unknown;
        try { value = JSON.parse(String(body.text ?? '')); } catch (e) { return json(res, 400, { errors: [`JSON sai cú pháp: ${(e as Error).message}`] }); }
        const errors = validateCatalog(value); if (errors.length) return json(res, 400, { errors });
        fs.writeFileSync(files.noticesUser, JSON.stringify(value, null, 2) + '\n');
        log.info('Đã lưu danh mục thông báo người dùng.');
        return json(res, 200, { ok: true });
      }
      if (p === '/api/unlock-login' && req.method === 'POST') {
        resetBadLogins();
        log.info('Đã mở khóa đăng nhập theo yêu cầu.');
        return json(res, 200, { ok: true });
      }
      if (p === '/api/flows' && req.method === 'GET') return json(res, 200, listFlows());
      if (p === '/api/actions' && req.method === 'GET') return json(res, 200, actionDocs);
      const fm = /^\/api\/flows\/([\w-]+)(\/reset)?$/.exec(p);
      if (fm) {
        const id = fm[1];
        if (fm[2] && req.method === 'POST') {
          const ok = resetFlow(id);
          if (ok) log.info(`Đã khôi phục quy trình "${id}" về mặc định.`);
          return json(res, ok ? 200 : 404, { ok });
        }
        if (req.method === 'GET') {
          try { return json(res, 200, { id, text: readFlowText(id) }); } catch { return json(res, 404, { error: 'Không có quy trình này.' }); }
        }
        if (req.method === 'PUT') {
          const body = JSON.parse(await readBody(req)) as { text: string };
          const errs = saveFlowText(id, body.text);
          if (errs.length) return json(res, 400, { errors: errs });
          log.info(`Đã lưu quy trình "${id}".`);
          return json(res, 200, { ok: true });
        }
      }
      if (p === '/api/validate-flow' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req)) as { text: string };
        try { return json(res, 200, { errors: validateFlow(JSON.parse(body.text)) }); } catch (e) { return json(res, 200, { errors: [`JSON sai cú pháp: ${(e as Error).message}`] }); }
      }
      if (p === '/api/run' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as { flowId?: string };
        const r = runner.start(String(body.flowId ?? ''));
        return json(res, r.ok ? 200 : 400, r);
      }
      if (p === '/api/stop' && req.method === 'POST') { runner.stop(); return json(res, 200, { ok: true }); }
      if (p === '/api/last-run' && req.method === 'GET') {
        if (!fs.existsSync(files.lastRun)) return json(res, 200, null);
        const last = JSON.parse(fs.readFileSync(files.lastRun, 'utf8'));
        const itemFile = last.runId ? path.join(dirs.runs, last.runId, 'items.json') : '';
        const sumFile = last.runId ? path.join(dirs.runs, last.runId, 'don-summary.json') : '';
        return json(res, 200, { ...last, items: itemFile && fs.existsSync(itemFile) ? JSON.parse(fs.readFileSync(itemFile, 'utf8')) : [], donSummary: sumFile && fs.existsSync(sumFile) ? JSON.parse(fs.readFileSync(sumFile, 'utf8')) : [] });
      }
      if (p === '/api/open-data' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}') as { what?: string };
        openFolder(body.what === 'logs' ? dirs.logs : body.what === 'diag' ? dirs.diag : body.what === 'snapshots' ? dirs.snapshots : body.what === 'runs' ? dirs.runs : dirs.data);
        return json(res, 200, { ok: true });
      }
      json(res, 404, { error: 'Không có API này.' });
    } catch (e) {
      log.error(`Lỗi xử lý yêu cầu giao diện: ${(e as Error).message}`, { stack: (e as Error).stack }, 'system');
      if (!res.headersSent) json(res, 500, { error: (e as Error).message });
    }
  });

  return new Promise((resolve, reject) => {
    const tryListen = (attempt: number) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && attempt < 20) { port += 1; tryListen(attempt + 1); } else reject(err);
      });
      server.listen(port, '127.0.0.1', () => {
        port = (server.address() as AddressInfo).port;
        resolve({
          port,
          url: `http://127.0.0.1:${port}/#t=${TOKEN}`,
          close: () => { clearInterval(hb); for (const c of clients) c.end(); server.close(); },
        });
      });
    };
    tryListen(0);
  });
}
