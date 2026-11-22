import { chromium, type BrowserContext } from 'playwright';
import { dirs } from './paths';
import type { Settings } from './settings';

/**
 * Mở trình duyệt với hồ sơ RIÊNG (data/browser-profile) – tách khỏi Chrome/Edge cá nhân của bạn.
 * Hồ sơ này giữ cookie đăng nhập giữa các lần chạy; muốn bắt đăng nhập lại thì dùng step login với force=true.
 * Mặc định dùng Microsoft Edge có sẵn trên Windows (không phải tải thêm).
 */
export async function launchBrowser(s: Settings): Promise<BrowserContext> {
  const channel = s.browserChannel === 'chromium' ? undefined : s.browserChannel;
  const executablePath = process.env.QLTA_BROWSER_PATH || undefined;
  const ctx = await chromium.launchPersistentContext(dirs.profile, {
    channel,
    executablePath,
    headless: s.headless,
    slowMo: s.slowMoMs || undefined,
    viewport: s.headless ? { width: 1366, height: 900 } : null,
    args: s.headless ? [] : ['--start-maximized'],
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  });
  // tsx/esbuild bọc các hàm có tên bằng __name(); hàm chạy trong trang không có sẵn nó → khai báo giúp.
  await ctx.addInitScript('window.__name = window.__name || function (f) { return f; };');
  ctx.setDefaultTimeout(s.stepTimeoutMs);
  ctx.setDefaultNavigationTimeout(s.navTimeoutMs);
  return ctx;
}
