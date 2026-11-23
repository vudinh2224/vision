import fs from 'node:fs';
import type { RunContext } from '../engine/types';
import { files } from '../paths';
import { classify, loadCatalog, type Classification, type Notice } from './catalog';

export interface NetworkError { method: string; path: string; status?: number; ms?: number; }
const cleanPath = (u: string) => { try { return new URL(u).pathname.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id'); } catch { return '/'; } };
export class NoticeWatcher {
  private ctx!: RunContext; private pending: Notice[] = []; private recent: Notice[] = []; private network: NetworkError[] = []; private catalog = loadCatalog(); private cosmeticLogged = new Set<string>(); private inflight = new Set<any>(); private quietSince = Date.now();
  attach(ctx: RunContext): void {
    this.ctx = ctx;
    ctx.page.on('response', (r) => { const status = r.status(); if (status === 401 && r.url().startsWith(ctx.appBase)) ctx.unauthorized = true; if (status >= 400) { const t = r.request().timing(); this.pushNetwork({ method: r.request().method(), path: cleanPath(r.url()), status, ms: t.responseEnd >= 0 ? Math.round(t.responseEnd - t.startTime) : undefined }); } });
    ctx.page.on('requestfailed', (r) => this.pushNetwork({ method: r.method(), path: cleanPath(r.url()) }));
    // __toast-pop chỉ là kênh chuyển toast của mock kiểm thử, không phải request ứng dụng cần chờ yên.
    const tracked = (r: any) => ['fetch', 'xhr'].includes(r.resourceType()) && !r.url().includes('/__toast-pop');
    ctx.page.on('request', (r) => { if (tracked(r)) this.inflight.add(r); });
    const done = (r: any) => { if (this.inflight.delete(r) && this.inflight.size === 0) this.quietSince = Date.now(); };
    ctx.page.on('requestfinished', done); ctx.page.on('requestfailed', done);
  }
  private pushNetwork(e: NetworkError) { this.network.push(e); if (this.network.length > 50) this.network.splice(0, this.network.length - 50); }
  private async collect(): Promise<void> { const ns = await this.ctx.page.evaluate(() => { const a = ((window as any).__vision?.notices || []) as any[]; (window as any).__vision.notices = []; return a; }).catch(() => [] as Notice[]); for (const n of ns) { const x: Notice = { ...n, text: String(n.text || '').replace(/\s+/g, ' ').trim().slice(0, 300) }; if (!x.text) continue; this.pending.push(x); this.recent.push(x); if (this.recent.length > 100) this.recent.shift(); const c = classify(x, this.catalog); this.log(x, c); } }
  private log(n: Notice, c: Classification) { const short = n.text.slice(0, 120); const line = `THÔNG BÁO MÁY CHỦ [${c.class}]: ${short}`; const duplicateCosmetic = c.class === 'cosmetic' && this.cosmeticLogged.has(n.text); if (c.class === 'cosmetic') this.cosmeticLogged.add(n.text); if (!duplicateCosmetic) { if (c.class === 'info' || c.class === 'cosmetic') this.ctx.log.debug(line); else this.ctx.log.warn(line, { noticeClass: c.class, entryId: c.entryId }, c.class === 'unknown' || c.class === 'fatal' ? 'work' : 'system'); } try { fs.appendFileSync(files.noticesSeen, JSON.stringify({ at: new Date(n.t).toISOString(), level: n.level, text: n.text, stepId: this.ctx.stepId, flowId: this.ctx.flowId, class: c.class, entryId: c.entryId }) + '\n'); } catch { /* bộ nhớ/logger vẫn hoạt động */ } }
  async drain(): Promise<Notice[]> { await this.collect(); return this.pending.splice(0); }
  async peek(): Promise<Notice[]> { await this.collect(); return [...this.pending]; }
  async waitFor(matcher: (n: Notice) => boolean, timeoutMs: number): Promise<Notice | undefined> { const end = Date.now() + timeoutMs; while (Date.now() < end) { for (const n of await this.peek()) if (matcher(n)) return n; await this.ctx.sleep(Math.min(100, end - Date.now())); } return undefined; }
  classifications(ns: Notice[]): Array<{ notice: Notice; classification: Classification }> { return ns.map((notice) => ({ notice, classification: classify(notice, this.catalog) })); }
  recentNotices(): Notice[] { return this.recent.slice(-20); }
  recentNetworkErrors(): NetworkError[] { return this.network.slice(-50); }
  networkQuietFor(ms: number): boolean { return this.inflight.size === 0 && Date.now() - this.quietSince >= ms; }
}
