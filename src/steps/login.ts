import type { Locator, Page } from 'playwright';
import { getPassword } from '../settings';
import { isLoginLocked, MAX_BAD_LOGINS, recordBadLogin, resetBadLogins } from '../state';
import { WorkError, type StepFn } from '../engine/types';
import { inApp, isLoggedIn, passwordFieldVisible, pollUntil, safeUrl } from './util';

/**
 * Step "login" – idempotent:
 *  1) vào địa chỉ gốc; nếu đã ở trong ứng dụng thì bỏ qua (trừ khi force=true → xóa cookie rồi đăng nhập lại);
 *  2) nếu bị chuyển sang SSO: điền số CCCD + mật khẩu, bấm đăng nhập;
 *  3) chờ vào được ứng dụng. Sai mật khẩu → dừng ngay, KHÔNG thử lại (tránh khóa tài khoản).
 */
export const login: StepFn = async (ctx, params) => {
  const { page, settings, log } = ctx;
  const force = !!params.force;

  if (force) {
    await ctx.browser.clearCookies();
    log.debug('Đã xóa cookie phiên cũ để đăng nhập lại từ đầu.');
  }

  try {
    await page.goto(ctx.appBase, { waitUntil: 'domcontentloaded' });
  } catch (e) {
    if (!/interrupted by another navigation/i.test((e as Error).message)) throw e;
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await page.goto(ctx.appBase, { waitUntil: 'domcontentloaded' });
  }
  // Có thể còn chuyển hướng nhiều lần (callback, SSO...). Chờ trạng thái ổn định.
  await settle(ctx);

  if (!force && (await isLoggedIn(ctx))) {
    return { message: 'Đã đăng nhập sẵn (phiên còn hiệu lực).' };
  }
  if (await isLoggedIn(ctx)) return { message: 'Đã ở trong ứng dụng.' };

  // Trang /qla/ đôi khi tải hỏng (tệp JS không về → trang trắng, không có ô mật khẩu, không có khung ứng dụng).
  // Tải lại tối đa 2 lần trước khi coi là lỗi giao diện (chỉ là thao tác ĐỌC, an toàn).
  for (let i = 0; i < 2 && inApp(ctx) && !(await passwordFieldVisible(page)) && !(await isLoggedIn(ctx)); i++) {
    log.warn(`Trang ${safeUrl(page.url())} chưa hiện đủ (có thể tệp giao diện tải lỗi); tải lại lần ${i + 1}/2.`, undefined, 'system');
    await page.goto(ctx.appBase, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
    await settle(ctx);
    if (await isLoggedIn(ctx)) return { message: 'Đã đăng nhập sẵn (phiên còn hiệu lực).' };
  }

  if (!settings.username || !settings.passwordEnc) {
    throw new WorkError('no_credentials', 'Chưa cấu hình tên đăng nhập/mật khẩu trong mục Cài đặt.', undefined, 'no_credentials');
  }
  if (isLoginLocked()) {
    throw new WorkError(
      'login_locked',
      `Đã đăng nhập sai ${MAX_BAD_LOGINS} lần liên tiếp nên chương trình tạm dừng để tránh khóa tài khoản. ` +
        'Hãy kiểm tra lại thông tin trong Cài đặt (lưu lại sẽ tự mở khóa) hoặc bấm "Mở khóa đăng nhập".',
      undefined,
      'login_locked',
    );
  }

  const password = getPassword();
  log.info(`Trang đăng nhập: ${safeUrl(page.url())}`);

  const form = await findLoginForm(ctx, page);
  await form.user.fill(settings.username);
  await form.pass.fill(password);
  const submittedAt = Date.now();
  if (form.submit) await form.submit.click();
  else await form.pass.press('Enter');
  log.info('Đã gửi thông tin đăng nhập, đang chờ vào ứng dụng…');

  // Chờ kết quả
  const BAD_AFTER_MS = 6000;
  let bad = false; let reloads = 0; let lastReloadAt = Date.now();
  await pollUntil(
    ctx,
    'đăng nhập hoàn tất',
    settings.loginWaitMs,
    async () => {
      if (await isLoggedIn(ctx)) return true;
      // Sau đăng nhập mà trang /qla/ trắng trơn (tệp giao diện tải lỗi): tải lại tối đa 2 lần, mỗi lần sau ≥8 giây.
      if (inApp(ctx) && reloads < 2 && Date.now() - lastReloadAt > 8000 && !(await passwordFieldVisible(page))) {
        reloads++; lastReloadAt = Date.now();
        log.warn(`Sau đăng nhập trang ${safeUrl(page.url())} chưa hiện đủ; tải lại lần ${reloads}/2.`, undefined, 'system');
        await page.goto(ctx.appBase, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
        return false;
      }
      const stillOnForm = !inApp(ctx) && (await passwordFieldVisible(page));
      if (stillOnForm && Date.now() - submittedAt > BAD_AFTER_MS) {
        bad = true;
        return true;
      }
      return false;
    },
    { checkSession: false },
  ).catch((e) => {
    if (e instanceof WorkError && e.code === 'timeout') {
      throw new WorkError('login_timeout', 'Đăng nhập quá lâu không có phản hồi (mạng chậm hoặc trang SSO đổi giao diện).', undefined, 'error');
    }
    throw e;
  });

  if (bad) {
    const hint = await readErrorText(page);
    const st = recordBadLogin();
    throw new WorkError(
      'bad_credentials',
      `Đăng nhập không thành công${hint ? ` (trang báo: "${hint}")` : ''}. Kiểm tra số CCCD/mật khẩu. ` +
        `Lần sai liên tiếp: ${st.consecutiveBadLogins}/${MAX_BAD_LOGINS}.`,
      undefined,
      'bad_credentials',
    );
  }

  resetBadLogins();
  ctx.unauthorized = false; // bỏ các 401 tồn đọng từ trước khi đăng nhập
  return { message: 'Đăng nhập thành công.' };
};

async function settle(ctx: Parameters<StepFn>[0]): Promise<void> {
  const { page } = ctx;
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  // thêm một nhịp để các lần chuyển hướng bằng JS kịp xảy ra
  await ctx.sleep(400);
  await page.waitForLoadState('domcontentloaded').catch(() => undefined);
}

interface LoginForm {
  user: Locator;
  pass: Locator;
  submit?: Locator;
}

/** Tìm ô tên đăng nhập, ô mật khẩu và nút gửi. Ưu tiên selector người dùng cấu hình, nếu không thì tự nhận diện. */
async function findLoginForm(ctx: Parameters<StepFn>[0], page: Page): Promise<LoginForm> {
  const sel = ctx.settings.loginSelectors;
  const passLoc = page.locator(sel.password || 'input[type="password"]:visible').first();
  try {
    await passLoc.waitFor({ state: 'visible', timeout: Math.min(ctx.settings.navTimeoutMs, 20000) });
  } catch {
    throw new WorkError(
      'login_form_not_found',
      `Không thấy ô mật khẩu trên trang ${safeUrl(page.url())}. Có thể trang đăng nhập đã đổi giao diện – ` +
        'hãy gửi ảnh chụp/thông tin chẩn đoán vừa lưu để chỉnh lại, hoặc nhập selector thủ công trong Cài đặt.',
      undefined,
      'error',
    );
  }

  let user: Locator;
  if (sel.username) {
    user = page.locator(sel.username).first();
  } else {
    // ô nhập chữ/số hiển thị, nằm ngay TRƯỚC ô mật khẩu theo thứ tự trong trang
    const handle = await passLoc.evaluateHandle((pw) => {
      const all = Array.from(document.querySelectorAll('input')) as HTMLInputElement[];
      const ok = (i: HTMLInputElement) => {
        const t = (i.type || 'text').toLowerCase();
        if (!['text', 'tel', 'number', 'email', 'search', ''].includes(t)) return false;
        const r = i.getBoundingClientRect();
        const cs = getComputedStyle(i);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !i.disabled && !i.readOnly;
      };
      const idx = all.indexOf(pw as HTMLInputElement);
      for (let k = idx - 1; k >= 0; k--) if (ok(all[k])) return all[k];
      return all.find(ok) ?? null;
    });
    const el = handle.asElement();
    if (!el) {
      throw new WorkError('login_form_not_found', 'Không tìm thấy ô nhập số CCCD/tên đăng nhập trên trang đăng nhập.', undefined, 'error');
    }
    user = await locatorFromHandle(page, el);
  }

  let submit: Locator | undefined;
  if (sel.submit) submit = page.locator(sel.submit).first();
  else {
    const byType = page.locator('button[type="submit"]:visible, input[type="submit"]:visible').first();
    if ((await byType.count()) > 0) submit = byType;
    else {
      const byText = page.locator('button:visible, [role="button"]:visible, a:visible').filter({ hasText: /đăng\s*nhập|login|sign\s*in/i }).first();
      if ((await byText.count()) > 0) submit = byText;
    }
  }
  return { user, pass: passLoc, submit };
}

/** Chuyển ElementHandle thành Locator ổn định bằng cách gắn thuộc tính tạm. */
async function locatorFromHandle(page: Page, el: import('playwright').ElementHandle): Promise<Locator> {
  const tag = 'qlta-login-user';
  await el.evaluate((e, t) => (e as Element).setAttribute('data-qlta', t), tag);
  return page.locator(`[data-qlta="${tag}"]`).first();
}

async function readErrorText(page: Page): Promise<string> {
  try {
    const t = await page
      .locator('[role="alert"]:visible, .error:visible, .alert:visible, .text-danger:visible, .invalid-feedback:visible, .ant-message-notice:visible, .ant-form-item-explain-error:visible, .notification:visible')
      .first()
      .innerText({ timeout: 800 });
    return t.replace(/\s+/g, ' ').trim().slice(0, 160);
  } catch {
    return '';
  }
}
