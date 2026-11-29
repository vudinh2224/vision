import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright';
import { SessionExpiredError, WorkError, type RunContext } from '../engine/types';
import type { NoticeClass } from '../watch/catalog';

/** Đọc ngay các thông báo đã được MutationObserver bắt và đưa lỗi có thể điều khiển lên engine. */
export async function assertNotices(ctx: RunContext): Promise<void> {
  const seen = await ctx.watcher.drain();
  const classes = ctx.watcher.classifications(seen);
  const pick = (c: NoticeClass) => classes.find((x) => x.classification.class === c);
  const session = pick('session'); if (session) throw new SessionExpiredError(`Thông báo hết phiên: ${session.notice.text.slice(0, 120)}`);
  const fatal = pick('fatal'); if (fatal) throw new WorkError('system_fatal', fatal.notice.text, undefined, 'error');
  // Toast (transient/unknown/cosmetic) tự biến mất: chỉ được ghi nhật ký (NoticeWatcher đã làm), không làm hỏng bước.
}

/**
 * Ứng dụng giữ nhiều trang trong DOM (keep-alive): trang đang xem có class "keepalive-cache-div active",
 * các trang đã xem trước đó vẫn nằm trong DOM nhưng bị ẩn. Mọi truy vấn bảng/tab phải giới hạn trong trang đang xem.
 */
export async function scope(ctx: RunContext): Promise<Locator> {
  const active = ctx.page.locator('.keepalive-cache-div.active');
  const n = await active.count().catch(() => 0);
  if (n === 0) return ctx.page.locator('body');
  if (n === 1) return active.first();
  for (let i = n - 1; i >= 0; i--) {
    const cand = active.nth(i);
    if ((await cand.locator('.ant-tabs-tab, tr.ant-table-row').count().catch(() => 0)) > 0) return cand;
  }
  return active.first();
}

export const inApp = (ctx: RunContext, url = ctx.page.url()) => url.startsWith(ctx.appBase);

export async function passwordFieldVisible(page: Page): Promise<boolean> {
  return (await page.locator('input[type="password"]:visible').count().catch(() => 0)) > 0;
}

/** Đã vào được ứng dụng: đúng địa chỉ, không còn ô mật khẩu, và thấy khung giao diện chính. */
export async function isLoggedIn(ctx: RunContext): Promise<boolean> {
  const { page } = ctx;
  if (!inApp(ctx)) return false;
  if (await passwordFieldVisible(page)) return false;
  // Chỉ cần khung giao diện có trong trang (không đòi "đang hiện": thanh menu có thể bị thu/ẩn do cỡ cửa sổ).
  return (await page.locator(ctx.settings.appReadySelector).count().catch(() => 0)) > 0;
}

/** Ném SessionExpiredError nếu có dấu hiệu hết phiên (bị đẩy sang SSO, hiện ô mật khẩu, hoặc nhận 401). */
export async function assertSession(ctx: RunContext): Promise<void> {
  if (ctx.unauthorized) {
    ctx.unauthorized = false;
    throw new SessionExpiredError('Ứng dụng trả về 401 (hết phiên).');
  }
  if (!inApp(ctx)) throw new SessionExpiredError(`Bị chuyển sang trang ngoài ứng dụng (${safeUrl(ctx.page.url())}).`);
  if (await passwordFieldVisible(ctx.page)) throw new SessionExpiredError('Xuất hiện ô nhập mật khẩu.');
}

export function safeUrl(u: string): string {
  try {
    const x = new URL(u);
    return x.origin + x.pathname; // bỏ query (có thể chứa mã đăng nhập tạm)
  } catch {
    return u.slice(0, 80);
  }
}

/** Vòng chờ có kiểm tra hủy và kiểm tra phiên. */
export async function pollUntil<T>(
  ctx: RunContext,
  what: string,
  timeoutMs: number,
  fn: () => Promise<T | undefined | false | null>,
  opts: { checkSession?: boolean; intervalMs?: number } = {},
): Promise<T> {
  const start = Date.now();
  const interval = opts.intervalMs ?? 250;
  let slowReported = false;
  for (;;) {
    ctx.checkCancel();
    await assertNotices(ctx);
    if (opts.checkSession !== false) await assertSession(ctx);
    const v = await fn();
    if (v) return v as T;
    if (Date.now() - start > timeoutMs) {
      throw new WorkError('timeout', `Hết thời gian chờ: ${what} (${Math.round(timeoutMs / 1000)}s).`);
    }
    if (!slowReported && Date.now() - start >= ctx.settings.spinnerSlowMs) {
      slowReported = true;
      ctx.log.warn('Máy chủ đang chậm.', undefined, 'work');
    }
    await ctx.sleep(interval);
  }
}

export const TAB_LABELS: Record<string, string> = {
  'tong-so': 'Tổng số',
  'tat-ca': 'Tất cả',
  'don-cua-toi': 'Đơn của tôi',
  'cho-xu-ly': 'Chờ xử lý',
  'dang-xu-ly': 'Đang xử lý',
  'da-xu-ly': 'Đã xử lý',
  nhap: 'Nháp',
  'cho-duyet': 'Chờ duyệt',
  'cho-ky': 'Chờ ký',
  'da-ky': 'Đã ký',
  'bi-tra-lai': 'Bị trả lại',
  'da-ban-hanh': 'Đã ban hành',
};

/** Đọc bộ đếm độc lập trên nhãn tab; null = chưa có bằng chứng số lượng. */
export async function readTabCounters(ctx: RunContext, extraTabs?: Record<string, string>): Promise<Record<string, number | null>> {
  const sc = await scope(ctx);
  const antd = await sc.locator('.ant-tabs-tab[data-node-key]').evaluateAll((els) => Object.fromEntries(els.map((e) => {
    const txt = (e.textContent || '').replace(/\s+/g, ' ').trim();
    const m = /\((\d+)\)\s*$/.exec(txt) ?? /\((\d+)\)/.exec(txt);
    return [e.getAttribute('data-node-key') || '', m ? Number(m[1]) : null];
  }))).catch((e) => {
    ctx.log.debug(`readTabCounters(antd) lỗi: ${(e as Error).message}`);
    return {} as Record<string, number | null>;
  });

  const labelMap: Record<string, string> = { ...TAB_LABELS, ...(extraTabs ?? {}) };
  const missingEntries = Object.entries(labelMap).filter(([k]) => antd[k] === undefined || antd[k] === null);
  if (missingEntries.length === 0) return antd;

  const fallback = await sc.locator('[role="tab"], .ant-tabs-tab, button, a').evaluateAll((els, pairs) => {
    const out: Record<string, number | null> = {};
    const texts = els.map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => t.length > 0 && t.length < 60);
    for (const [key, label] of pairs as Array<[string, string]>) {
      const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reWithNum = new RegExp(`^${esc}\\s*\\((\\d+)\\)$`, 'i');
      const rePlain = new RegExp(`^${esc}$`, 'i');
      for (const txt of texts) {
        const m = reWithNum.exec(txt);
        if (m) { out[key] = Number(m[1]); break; }
        if (rePlain.test(txt) && !(key in out)) { out[key] = null; }
      }
    }
    return out;
  }, missingEntries).catch((e) => {
    ctx.log.debug(`readTabCounters(fallback) lỗi: ${(e as Error).message}`);
    return {} as Record<string, number | null>;
  });

  const merged: Record<string, number | null> = { ...antd };
  for (const [k, v] of Object.entries(fallback)) {
    if (!(k in merged) || (merged[k] === null && typeof v === 'number')) merged[k] = v;
  }
  return merged;
}

async function activeTab(ctx: RunContext): Promise<string> {
  return (await (await scope(ctx)).locator('.ant-tabs-tab-active[data-node-key]').first().getAttribute('data-node-key').catch(() => null)) || 'cho-xu-ly';
}

/** Rỗng chỉ được chấp nhận khi placeholder ổn định, mạng yên, và counter xác nhận 0 hoặc không có. */
export async function waitTableReady(ctx: RunContext, opts: { tabKey?: string; tabLabel?: string; reloaded?: boolean } = {}): Promise<{ keys: string[]; empty: boolean; counter: number | null }> {
  const rowSel = 'tr.ant-table-row[data-row-key]';
  const tab = opts.tabKey;
  const extra = tab && opts.tabLabel ? { [tab]: opts.tabLabel } : undefined;
  if (tab) await pollUntil(ctx, `bộ đếm tab "${tab}" xuất hiện`, ctx.settings.counterWaitMs, async () => tab in await readTabCounters(ctx, extra)).catch(() => undefined);
  else ctx.log.debug('waitTableReady: không có tabKey nên bỏ qua đối chiếu bộ đếm.');
  let emptySince = 0;
  let result: { n: number; empty: boolean; counter: number | null };
  try { result = await pollUntil(ctx, 'bảng danh sách tải xong', ctx.settings.stepTimeoutMs, async () => {
    const sc = await scope(ctx);
    if ((await sc.locator('.ant-spin-spinning:visible').count()) > 0) return false;
    const n = await sc.locator(rowSel).count();
    const counter = tab ? (await readTabCounters(ctx, extra))[tab] ?? null : null;
    // Counter là tổng của CẢ tab, không phải số hàng mỗi trang. Trang cuối hợp lệ có thể ít hơn PAGE_SIZE.
    // Chỉ dùng counter để bác bỏ trạng thái rỗng khi nó dương; có ít nhất một hàng là bằng chứng dữ liệu đã tải.
    if (n > 0) return { n, empty: false, counter };
    const ph = await sc.locator('.ant-table-placeholder:visible, .ant-empty:visible').count();
    const emptyMsg = ph > 0 ? ph : await sc.locator('text=/Không có (văn bản|đơn) nào/i').count().catch(() => 0);
    if (!emptyMsg || !ctx.watcher.networkQuietFor(ctx.settings.networkQuietMs)) { emptySince = 0; return false; }
    if (!emptySince) emptySince = Date.now();
    return Date.now() - emptySince >= ctx.settings.emptyConfirmMs && (counter === 0 || counter === null) ? { n: 0, empty: true, counter } : false;
  }); } catch (e) {
    const counter = tab ? (await readTabCounters(ctx, extra))[tab] ?? null : null;
    if (e instanceof WorkError && e.code === 'timeout' && counter !== null && counter > 0) {
      if (!opts.reloaded) {
        ctx.log.warn(`Nhãn tab báo ${counter} đơn nhưng bảng chưa có dòng; tải lại trang và kiểm tra lại một lần.`, undefined, 'work');
        await ctx.page.reload({ waitUntil: 'domcontentloaded' }); await assertSession(ctx);
        const target = (await scope(ctx)).locator(`.ant-tabs-tab[data-node-key="${tab}"]`).first();
        if ((await target.count()) > 0 && !(await target.evaluate((e) => e.classList.contains('ant-tabs-tab-active')))) await target.click();
        return waitTableReady(ctx, { tabKey: tab, tabLabel: opts.tabLabel, reloaded: true });
      }
      throw new WorkError('list_count_mismatch', `Nhãn tab báo ${counter} đơn nhưng bảng không có dòng nào.`, { tab, counter }, 'error');
    }
    throw e;
  }
  // chờ ổn định: chữ ký các hàng không đổi trong 2 lần đọc cách nhau 350ms
  let prev = await rowKeys(ctx);
  for (let i = 0; i < 6; i++) {
    await ctx.sleep(350);
    await assertSession(ctx);
    const cur = await rowKeys(ctx);
    if (cur.join('|') === prev.join('|')) return { keys: cur, empty: result.empty && cur.length === 0, counter: result.counter };
    prev = cur;
  }
  return { keys: prev, empty: prev.length === 0, counter: result.counter };
}

export async function rowKeys(ctx: RunContext): Promise<string[]> {
  const sc = await scope(ctx);
  return sc.locator('tr.ant-table-row[data-row-key]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-row-key') ?? ''),
  );
}

/** Ghi bổ sung danh sách urlDonId vào file danh mục cục bộ (vd cases-he-cu.json, cases-khong-xem-duoc.json). */
export function recordCaseUuids(filePath: string, uuids: string[], nowIso = new Date().toISOString()): void {
  const clean = uuids.map((u) => u.trim()).filter(Boolean);
  if (clean.length === 0) return;
  let list: Array<{ urlDonId: string; lanDau: string; soLan: number }> = [];
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    }
  } catch { /* bỏ qua file hỏng */ }
  const byId = new Map<string, number>(list.map((x, idx) => [String(x?.urlDonId ?? ''), idx]));
  for (const id of clean) {
    const idx = byId.get(id);
    if (idx !== undefined) {
      list[idx] = { ...list[idx], soLan: (Number(list[idx].soLan) || 1) + 1 };
    } else {
      byId.set(id, list.length);
      list.push({ urlDonId: id, lanDau: nowIso, soLan: 1 });
    }
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(list, null, 2));
}
