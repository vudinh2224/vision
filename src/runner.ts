import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { launchBrowser } from './browser';
import { runFlow, validateFlow, type RunSummary } from './engine/engine';
import { CancelledError, type FlowDef, type RunContext, type StepState } from './engine/types';
import { readFlow } from './flows';
import { hub, log } from './logger';
import { dirs } from './paths';
import { loadSettings } from './settings';
import { safeUrl } from './steps/util';
import { NoticeWatcher } from './watch/notices';

export interface RunStatus {
  state: 'idle' | 'running' | 'stopping' | 'needs_attention';
  runId?: string;
  flowId?: string;
  currentStep: string | null;
  states: Record<string, StepState>;
  startedAt?: string;
  last?: { runId: string; flowId: string; status: string; error?: string; endedAt: string };
}

class Runner extends EventEmitter {
  private status: RunStatus = { state: 'idle', currentStep: null, states: {} };
  private cancelled = false;
  private browser: BrowserContext | null = null;

  getStatus(): RunStatus {
    return { ...this.status, states: { ...this.status.states } };
  }

  private set(patch: Partial<RunStatus>): void {
    this.status = { ...this.status, ...patch };
    this.emit('status', this.getStatus());
  }

  start(flowId: string): { ok: boolean; error?: string; runId?: string } {
    if (this.status.state !== 'idle' && this.status.state !== 'needs_attention') return { ok: false, error: 'Đang có một lần chạy khác.' };
    let flow: FlowDef;
    try {
      flow = readFlow(flowId);
    } catch (e) {
      return { ok: false, error: `Không đọc được quy trình: ${(e as Error).message}` };
    }
    const errs = validateFlow(flow);
    if (errs.length) return { ok: false, error: 'Quy trình không hợp lệ: ' + errs.join(' ') };

    const runId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + crypto.randomBytes(2).toString('hex');
    this.cancelled = false;
    this.set({
      state: 'running', runId, flowId, currentStep: null, startedAt: new Date().toISOString(),
      states: Object.fromEntries(flow.steps.map((s) => [s.id, 'pending' as StepState])),
    });
    void this.execute(runId, flow);
    return { ok: true, runId };
  }

  stop(): void {
    if (this.status.state !== 'running') return;
    this.cancelled = true;
    this.set({ state: 'stopping' });
    log.warn('Đã nhận lệnh dừng – sẽ dừng ở thời điểm an toàn gần nhất.', undefined, 'info');
    // nếu bị kẹt trong một thao tác trình duyệt quá lâu thì đóng trình duyệt cho chắc
    setTimeout(() => {
      if (this.status.state === 'stopping') {
        log.warn('Dừng cưỡng bức: đóng trình duyệt.', undefined, 'info');
        void this.closeBrowser();
      }
    }, 10000).unref();
  }

  private async closeBrowser(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await b.close().catch(() => undefined);
  }

  private async execute(runId: string, flow: FlowDef): Promise<void> {
    const settings = loadSettings();
    const rlog = log.child({ runId });
    let summary: RunSummary | undefined;
    let ctx: RunContext | undefined;
    rlog.info(`=== Bắt đầu: ${flow.name} ===`);
    try {
      if (!this.browser) {
        rlog.info(`Mở trình duyệt (${settings.browserChannel}${settings.headless ? ', ẩn' : ''})…`);
        const b = await launchBrowser(settings);
        b.on('close', () => { if (this.browser === b) this.browser = null; });
        this.browser = b;
      }
      const browser = this.browser!;
      const page: Page = browser.pages()[0] ?? (await browser.newPage());

      const sleep = async (ms: number) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (this.cancelled) throw new CancelledError();
          await new Promise((r) => setTimeout(r, Math.min(100, end - Date.now())));
        }
      };
      const watcher = new NoticeWatcher();
      const c: RunContext = {
        runId, flowId: flow.id, settings, log: rlog, browser, page,
        appBase: settings.baseUrl, vars: {}, unauthorized: false, watcher,
        isCancelled: () => this.cancelled,
        checkCancel: () => { if (this.cancelled) throw new CancelledError(); },
        sleep,
        diagnose: (label) => diagnose(c, label),
      };
      ctx = c;
      watcher.attach(c);
      page.on('pageerror', (e) => rlog.debug(`Lỗi JavaScript của trang: ${e.message}`));
      page.on('dialog', (d) => {
        rlog.warn(`Hộp thoại của trang (${d.type()}): "${d.message().slice(0, 120)}" → tự đóng.`, undefined, 'work');
        void d.dismiss().catch(() => undefined);
      });

      summary = await runFlow(flow, c, {
        onState: (stepId, states) => this.set({ currentStep: stepId, states }),
      });
    } catch (e) {
      const err = e as Error;
      rlog.error(`Lỗi hệ thống khi chạy: ${err.message.split('\n')[0]}`, { stack: err.stack }, 'system');
      if (/Executable doesn't exist|Failed to launch|channel/i.test(err.message)) {
        rlog.warn(
          `Không mở được trình duyệt "${settings.browserChannel}". Trên Windows hãy chọn "Microsoft Edge" (có sẵn) hoặc "Google Chrome" (đã cài) trong Cài đặt → Trình duyệt tự động.`,
          undefined, 'work',
        );
      }
      summary = { status: 'failed', error: err.message, states: this.status.states, stepsRun: 0 };
    }

    if (this.cancelled && summary.status === 'failed') summary = { ...summary, status: 'cancelled' };
    const label = { ok: 'HOÀN THÀNH', failed: 'THẤT BẠI', cancelled: 'ĐÃ DỪNG', needs_attention: 'CẦN CAN THIỆP' }[summary.status];
    if (summary.status === 'ok') rlog.info(`=== ${label} (${summary.stepsRun} bước) ===`);
    else rlog.warn(`=== ${label}${summary.error ? ': ' + summary.error : ''} ===`, undefined, summary.status === 'failed' ? 'work' : 'info');

    if (!settings.keepBrowserOpenAfterRun || this.cancelled) await this.closeBrowser();
    this.cancelled = false;
    void ctx;
    this.set({
      state: summary.status === 'needs_attention' ? 'needs_attention' : 'idle', currentStep: null, states: summary.states,
      last: { runId, flowId: flow.id, status: summary.status, error: summary.error, endedAt: new Date().toISOString() },
    });
  }
}

async function diagnose(ctx: RunContext, label: string): Promise<string | undefined> {
  try {
    const dir = path.join(dirs.diag, ctx.runId, `${new Date().toISOString().slice(11, 19).replace(/:/g, '')}-${label}`);
    fs.mkdirSync(dir, { recursive: true });
    const page = ctx.page;
    await page.screenshot({ path: path.join(dir, 'screenshot.png'), fullPage: false, timeout: 8000 }).catch(() => undefined);
    const info = await page
      .evaluate(() => {
        const vis = (e: Element) => {
          const r = (e as HTMLElement).getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const pick = (e: Element) => ({
          tag: e.tagName.toLowerCase(),
          type: (e as HTMLInputElement).type || undefined,
          id: e.id || undefined,
          name: (e as HTMLInputElement).name || undefined,
          placeholder: (e as HTMLInputElement).placeholder || undefined,
          ariaLabel: e.getAttribute('aria-label') || undefined,
          text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) || undefined,
          visible: vis(e),
        });
        return {
          title: document.title,
          inputs: Array.from(document.querySelectorAll('input,textarea,select')).slice(0, 60).map(pick),
          buttons: Array.from(document.querySelectorAll('button,[role="button"],input[type="submit"]')).slice(0, 60).map(pick),
          visibleText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 1500),
          // cây menu bên trái: tiêu đề, mức đang mở/đóng, đuôi data-menu-id (route) – để chỉnh open_menu khi giao diện đổi
          menu: Array.from(document.querySelectorAll('aside [role="menuitem"], aside li.ant-menu-item')).slice(0, 80).map((e) => ({
            text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50),
            expanded: e.getAttribute('aria-expanded') || undefined,
            id: (e.getAttribute('data-menu-id') || '').replace(/^rc-menu-uuid-[\w]+-\d+-/, '') || undefined,
            visible: vis(e),
          })),
          window: { w: innerWidth, h: innerHeight },
          // chuỗi phần tử cha của mục menu đầu tiên: tìm xem lớp nào làm menu bị ẩn (kích thước 0, display none...)
          menuDebug: (() => {
            const el = document.querySelector('aside [role="menuitem"], aside li.ant-menu-item, .ant-menu li');
            const out: unknown[] = [];
            for (let n: Element | null = el; n && out.length < 12; n = n.parentElement) {
              const cs = getComputedStyle(n); const r = n.getBoundingClientRect();
              out.push({ tag: n.tagName.toLowerCase(), cls: (n.getAttribute('class') || '').slice(0, 80), display: cs.display, visibility: cs.visibility, opacity: cs.opacity, overflow: cs.overflow, w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x) });
            }
            return out;
          })(),
          tabs: Array.from(document.querySelectorAll('.keepalive-cache-div.active .ant-tabs-tab')).map((e) => ({
            key: e.getAttribute('data-node-key'), text: (e.textContent || '').trim(), active: e.classList.contains('ant-tabs-tab-active'),
          })),
        };
      })
      .catch(() => ({}));
    const recentNotices = ctx.watcher.recentNotices().map((n) => ({ ...n, text: n.text.slice(0, 120) }));
    const byClass: Record<string, number> = {};
    for (const n of ctx.watcher.classifications(recentNotices)) byClass[n.classification.class] = (byClass[n.classification.class] ?? 0) + 1;
    fs.writeFileSync(path.join(dir, 'page-info.json'), JSON.stringify({ url: safeUrl(page.url()), ...info, recentNotices, recentNetworkErrors: ctx.watcher.recentNetworkErrors(), noticeCounts: byClass }, null, 2));
    return dir;
  } catch {
    return undefined;
  }
}

export const runner = new Runner();
void hub;
