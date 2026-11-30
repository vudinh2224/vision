import { chromium, type BrowserContext } from 'playwright';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { dirs } from './paths';
import type { Settings } from './settings';

/**
 * Mở trình duyệt với hồ sơ RIÊNG (data/browser-profile) – tách khỏi Chrome/Edge cá nhân của bạn.
 * Hồ sơ này giữ cookie đăng nhập giữa các lần chạy; muốn bắt đăng nhập lại thì dùng step login với force=true.
 * Mặc định dùng Microsoft Edge có sẵn trên Windows (không phải tải thêm).
 */
export async function launchBrowser(s: Settings): Promise<BrowserContext> {
  try { return await launchBrowserRaw(s); } catch (e) {
    const m = (e as Error).message || '';
    if (/existing browser session|already in use|ProcessSingleton|profile.*in use/i.test(m)) {
      throw new Error('Hồ sơ trình duyệt của Vision đang được một cửa sổ Edge khác dùng (có thể là lượt chạy trước hoặc cửa sổ bạn mở tay). Hãy đóng cửa sổ Edge đó (hoặc bấm Dừng trong Vision) rồi chạy lại.');
    }
    throw e;
  }
}

async function launchBrowserRaw(s: Settings): Promise<BrowserContext> {
  const testing = process.env.QLTA_TEST === '1';
  const testChannel = process.env.QLTA_TEST_CHANNEL;
  const chosen = testing && ['msedge', 'chrome', 'chromium'].includes(String(testChannel)) ? testChannel as Settings['browserChannel'] : s.browserChannel;
  const channel = chosen === 'chromium' ? undefined : chosen;
  const executablePath = process.env.QLTA_BROWSER_PATH || undefined;
  const profile = testing ? path.join(os.tmpdir(), `vision-e2e-profile-${process.pid}`) : dirs.profile;
  const args = testing ? ['--no-proxy-server', '--proxy-bypass-list=<-loopback>'] : [];
  if (testing) console.log(`[E2E] Browser=${chosen}; args=${JSON.stringify(args)}; profile=${profile}`);
  clearDownloadHistory(profile);
  const ctx = await chromium.launchPersistentContext(profile, {
    channel,
    executablePath,
    headless: s.headless,
    slowMo: s.slowMoMs || undefined,
    // Cỡ cố định: giao diện e-QLTA co/ẩn thanh menu khi cửa sổ hẹp, nên không để cửa sổ tự do.
    viewport: { width: 1440, height: 900 },
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    acceptDownloads: true,
    args,
  });
  // tsx/esbuild bọc các hàm có tên bằng __name(); hàm chạy trong trang không có sẵn nó → khai báo giúp.
  await ctx.addInitScript(`
    window.__name = window.__name || function (f) { return f; };
    (function () {
      var w = window; w.__vision = w.__vision || {}; w.__vision.notices = w.__vision.notices || [];
      function text(e) { return ((e && e.textContent) || '').replace(/\\s+/g, ' ').trim().slice(0, 300); }
      function level(e) { var c = (e && e.className) || ''; var m = /ant-(?:message|notification)-(?:notice-)?(error|warning|success|info|loading)/.exec(String(c)); return m ? m[1] : 'info'; }
      function add(e, kind) {
        if (!e || e.__visionNoticeSeen) return; e.__visionNoticeSeen = true;
        var v = { kind: kind, level: level(e), text: text(e), t: Date.now() }; if (!v.text) return;
        var a = w.__vision.notices; var last = a[a.length - 1];
        if (last && last.text === v.text && v.t - last.t < 1000) return;
        a.push(v); if (a.length > 100) a.splice(0, a.length - 100);
      }
      function scan(root) {
        if (!root || !root.querySelectorAll) return;
        if (root.matches && root.matches('.ant-message-notice')) add(root, 'message');
        if (root.matches && root.matches('.ant-notification-notice')) add(root, 'notification');
        if (root.matches && root.matches('.ant-modal-wrap')) add(root, 'modal');
        if (root.matches && root.matches('.ant-empty-description')) add(root, 'message');
        root.querySelectorAll('.ant-message-notice').forEach(function (e) { add(e, 'message'); });
        root.querySelectorAll('.ant-notification-notice').forEach(function (e) { add(e, 'notification'); });
        root.querySelectorAll('.ant-modal-wrap').forEach(function (e) { add(e, 'modal'); });
        root.querySelectorAll('.ant-empty-description').forEach(function (e) { add(e, 'message'); });
      }
      function start() { if (!document.body || w.__vision.observer) return; scan(document); w.__vision.observer = new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) scan(n); }); }); }); w.__vision.observer.observe(document.body, { childList: true, subtree: true }); }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
    })();
  `);
  ctx.setDefaultTimeout(s.stepTimeoutMs);
  ctx.setDefaultNavigationTimeout(s.navTimeoutMs);
  return ctx;
}

/**
 * Xóa lịch sử TẢI XUỐNG của hồ sơ trình duyệt (tệp Default/History) trước khi mở.
 * Lý do (đã tái hiện bằng Playwright thuần): sau khi hồ sơ đã tải 1 tệp, các lần mở lại hồ sơ đó sau này
 * báo mọi lần tải là "Target page, context or browser has been closed" → bước tải PDF hỏng từ lần chạy thứ 2.
 * Xóa tệp lịch sử duyệt web KHÔNG ảnh hưởng đăng nhập (cookie nằm ở tệp khác).
 */
function clearDownloadHistory(profile: string): void {
  for (const name of ['History', 'History-journal']) {
    const f = path.join(profile, 'Default', name);
    try {
      fs.rmSync(f, { force: true });
    } catch (err) {
      console.warn(`[Vision] Không xóa được ${name} của hồ sơ trình duyệt (có thể trình duyệt cũ còn đang mở): ${(err as Error).message}`);
    }
  }
}
