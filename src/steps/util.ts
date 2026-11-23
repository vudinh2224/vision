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
  const transient = pick('transient'); if (transient) throw new WorkError('notice_transient', transient.notice.text, undefined, 'error');
  const unknown = pick('unknown'); if (unknown) throw new WorkError('unknown_notice_signal', unknown.notice.text, undefined, 'error');
}

/**
 * Ứng dụng giữ nhiều trang trong DOM (keep-alive): trang đang xem có class "keepalive-cache-div active",
 * các trang đã xem trước đó vẫn nằm trong DOM nhưng bị ẩn. Mọi truy vấn bảng/tab phải giới hạn trong trang đang xem.
 */
export async function scope(ctx: RunContext): Promise<Locator> {
  const active = ctx.page.locator('.keepalive-cache-div.active');
  return (await active.count().catch(() => 0)) > 0 ? active.first() : ctx.page.locator('body');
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
      throw new WorkError('notice_transient', 'Máy chủ đang chậm.', undefined, 'error');
    }
    await ctx.sleep(interval);
  }
}

/** Chờ bảng danh sách tải xong: hết spinner và có hàng dữ liệu hoặc thông báo rỗng; rồi chờ ổn định. */
export async function waitTableReady(ctx: RunContext): Promise<{ keys: string[]; empty: boolean }> {
  const rowSel = 'tr.ant-table-row[data-row-key]';
  const result = await pollUntil(ctx, 'bảng danh sách tải xong', ctx.settings.stepTimeoutMs, async () => {
    const sc = await scope(ctx);
    if ((await sc.locator('.ant-spin-spinning:visible').count()) > 0) return false;
    const n = await sc.locator(rowSel).count();
    if (n > 0) return { n, empty: false };
    const ph = await sc.locator('.ant-table-placeholder:visible, .ant-empty:visible').count();
    return ph > 0 ? { n: 0, empty: true } : false;
  });
  // chờ ổn định: chữ ký các hàng không đổi trong 2 lần đọc cách nhau 350ms
  let prev = await rowKeys(ctx);
  for (let i = 0; i < 6; i++) {
    await ctx.sleep(350);
    await assertSession(ctx);
    const cur = await rowKeys(ctx);
    if (cur.join('|') === prev.join('|')) return { keys: cur, empty: result.empty && cur.length === 0 };
    prev = cur;
  }
  return { keys: prev, empty: prev.length === 0 };
}

export async function rowKeys(ctx: RunContext): Promise<string[]> {
  const sc = await scope(ctx);
  return sc.locator('tr.ant-table-row[data-row-key]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-row-key') ?? ''),
  );
}
