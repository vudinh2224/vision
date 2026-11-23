import { evalCondition, type Condition } from '../engine/conditions';
import { WorkError, type StepFn } from '../engine/types';
import type { Locator } from 'playwright';
import { assertSession, pollUntil, readTabCounters, safeUrl, scope, waitTableReady } from './util';

/** Mở trang danh sách đơn. Nếu bị chuyển sang SSO → SessionExpired → engine tự đăng nhập lại rồi thử lại. */
export const goto_list: StepFn = async (ctx, params) => {
  const path = String(params.path ?? ctx.settings.listPath).replace(/^\/+/, '');
  const url = ctx.appBase + path;
  await ctx.page.goto(url, { waitUntil: 'domcontentloaded' });
  await ctx.page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await assertSession(ctx);
  const { keys, empty } = await waitTableReady(ctx).catch((e) => {
    if (e instanceof WorkError && e.code === 'timeout') {
      throw new WorkError('list_not_found', `Không thấy bảng danh sách đơn tại ${safeUrl(ctx.page.url())}. Có thể địa chỉ/giao diện đã đổi.`, undefined, 'error');
    }
    throw e;
  });
  return { message: `Đã mở danh sách (${empty ? 'trống' : keys.length + ' hàng ở trang đầu'}).` };
};

/**
 * Chọn tab ở đầu trang danh sách (antd Tabs): data-node-key = tong-so | don-cua-toi | cho-xu-ly | dang-xu-ly | da-xu-ly.
 * Tùy chọn "filter" chọn thêm bộ lọc con (radio "Lọc trong tab theo trạng thái"): TAT_CA | CHO_XU_LY | LANH_DAO_TRA_LAI.
 * (Tương thích bản cũ: nếu chỉ có "value" thì hiểu là bộ lọc radio.)
 */
export const select_tab: StepFn = async (ctx, params) => {
  const tab = params.tab !== undefined ? String(params.tab) : params.value === undefined ? 'cho-xu-ly' : '';
  const filter = params.filter !== undefined ? String(params.filter) : params.tab === undefined && params.value !== undefined ? String(params.value) : '';
  const msgs: string[] = [];

  if (tab) {
    const sc = await scope(ctx);
    const t = sc.locator(`.ant-tabs-tab[data-node-key="${tab}"]`).first();
    if ((await t.count()) === 0) {
      const keys = await sc.locator('.ant-tabs-tab').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-key')));
      throw new WorkError('tab_not_found', `Không thấy tab "${tab}". Các tab hiện có: ${keys.join(', ') || '(không có)'}.`, undefined, 'error');
    }
    const active = await t.evaluate((el) => el.classList.contains('ant-tabs-tab-active'));
    if (!active) {
      await t.click();
      await pollUntil(ctx, `tab "${tab}" được chọn`, ctx.settings.stepTimeoutMs, async () =>
        (await (await scope(ctx)).locator(`.ant-tabs-tab-active[data-node-key="${tab}"]`).count()) > 0);
      await ctx.sleep(300); // cho ứng dụng kịp bắt đầu tải
    }
    msgs.push(active ? `Tab "${tab}" đã được chọn sẵn.` : `Đã chọn tab "${tab}".`);
  }

  if (filter) {
    const label = (await scope(ctx)).locator(`label:has(input.ant-radio-input[value="${filter}"])`).first();
    if ((await label.count()) === 0) {
      throw new WorkError('filter_not_found', `Không thấy bộ lọc "${filter}" trong tab.`, undefined, 'error');
    }
    const already = await label.evaluate((el) => el.classList.contains('ant-radio-wrapper-checked'));
    if (!already) {
      await label.click();
      await ctx.sleep(300);
    }
    msgs.push(already ? `Bộ lọc "${filter}" đã chọn sẵn.` : `Đã chọn bộ lọc "${filter}".`);
  }

  await waitTableReady(ctx);
  return { message: msgs.join(' ') };
};

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleRe = (t: string) => new RegExp('^\\s*' + esc(t.trim()), 'i');

/**
 * Mở một trang bằng cách bấm menu bên trái. Menu là kiểu cha-con (antd inline): các mục con chỉ xuất hiện
 * sau khi bấm mở từng cấp cha. Cách làm:
 *  - route: đường dẫn đích (vd "quan-ly-don/danh-sach-don"); mục lá có data-menu-id kết thúc bằng "/route".
 *  - path (tùy chọn): các tiêu đề từ cha tới lá, vd ["Đơn - HCTP","Tiếp nhận & thụ lý","Quản lý đơn","Đơn đề nghị GĐT/TT"].
 *    Có path thì mở đúng thứ tự đó; không có thì tự mở lần lượt các nhóm đang đóng cho tới khi thấy mục lá.
 *  - wait: "table" (mặc định, chờ bảng danh sách) hoặc "none".
 */
const openMenuAntd: StepFn = async (ctx, params) => {
  const route = String(params.route ?? '').replace(/^\/+|\/+$/g, '');
  const titles: string[] = Array.isArray(params.path) ? params.path.map(String).filter(Boolean) : [];
  if (!route && titles.length === 0) throw new WorkError('bad_params', 'open_menu cần "route" và/hoặc "path".');
  const { page } = ctx;
  const side = (await page.locator('aside').count()) > 0 ? page.locator('aside') : page.locator('body');

  // chờ menu xuất hiện (sau đăng nhập trang chủ có thể còn đang tải)
  const menuShown = async () => (await side.locator('.ant-menu-item:visible, .ant-menu-submenu-title:visible').count()) > 0;
  let menuOk = false;
  try {
    await pollUntil(ctx, 'menu bên trái xuất hiện', ctx.settings.navStrategyTimeoutMs, menuShown);
    menuOk = true;
  } catch (e) {
    if (!(e instanceof WorkError && e.code === 'timeout')) throw e;
  }
  if (!menuOk) {
    // Menu có trong trang nhưng đang bị ẩn (thu gọn/ngăn kéo do cỡ cửa sổ) → thử bấm nút mở menu.
    const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight })).catch(() => ({ w: 0, h: 0 }));
    ctx.log.warn(`Menu đang bị ẩn (cửa sổ ${vp.w}x${vp.h}). Thử bấm nút mở menu…`);
    const togglers = [
      '.ant-layout-sider-trigger', '[aria-label*="menu" i]', '[aria-label*="thu gọn" i]', '[aria-label*="mở rộng" i]',
      '[aria-label*="sidebar" i]', '[class*="trigger"]', '[class*="hamburger"]', 'header button:visible', '.anticon-menu-unfold', '.anticon-menu-fold', '.anticon-menu',
    ];
    for (const sel of togglers) {
      const els = page.locator(sel);
      const n = Math.min(await els.count().catch(() => 0), 3);
      for (let k = 0; k < n && !menuOk; k++) {
        const el = els.nth(k);
        if (!(await el.isVisible().catch(() => false))) continue;
        await el.click({ timeout: 2000 }).catch(() => undefined);
        await ctx.sleep(500);
        if (await menuShown()) { menuOk = true; ctx.log.info(`Đã mở menu bằng nút khớp "${sel}".`); }
      }
      if (menuOk) break;
    }
  }
  if (!menuOk) {
    throw new WorkError('menu_hidden', 'Menu bên trái đang bị ẩn và không mở được. Xem page-info.json (mục menuDebug).', undefined, 'error');
  }

  const leafByRoute = (): Locator | null => (route ? side.locator(`li.ant-menu-item[data-menu-id$="/${route}"]:visible`).first() : null);
  const leafByTitle = (): Locator | null =>
    titles.length ? side.locator('li.ant-menu-item:visible').filter({ hasText: titleRe(titles[titles.length - 1]) }).first() : null;

  // đã ở đúng trang rồi?
  const here = new URL(page.url()).pathname.replace(/\/+$/, '');
  const target = new URL(route, ctx.appBase).pathname.replace(/\/+$/, '');
  if (route && here === target && !params.force) {
    const sel = leafByRoute();
    if (sel && (await sel.count()) > 0 && (await sel.evaluate((e) => e.classList.contains('ant-menu-item-selected')))) {
      if (params.wait !== 'none') await waitTableReady(ctx);
      return { message: 'Đang ở đúng trang rồi, không cần bấm menu.' };
    }
  }

  const tried = new Set<string>();
  let clickedLeaf = false;
  for (let i = 0; i < 25 && !clickedLeaf; i++) {
    ctx.checkCancel();
    await assertSession(ctx);

    // 1) mục lá đã hiện → bấm
    for (const leaf of [leafByRoute(), leafByTitle()]) {
      if (leaf && (await leaf.count()) > 0) {
        const label = ((await leaf.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
        await leaf.click();
        ctx.log.info(`Đã bấm mục menu "${label}".`);
        clickedLeaf = true;
        break;
      }
    }
    if (clickedLeaf) break;

    // 2) chưa thấy mục lá → mở cấp cha kế tiếp đang đóng
    let toOpen: Locator | null = null;
    let name = '';
    if (titles.length > 1) {
      for (const t of titles.slice(0, -1)) {
        const sub = side.locator('.ant-menu-submenu-title:visible').filter({ hasText: titleRe(t) }).first();
        if ((await sub.count()) === 0) break; // cấp này chưa hiện: cấp trước chưa mở xong → vòng sau
        if ((await sub.getAttribute('aria-expanded')) !== 'true') { toOpen = sub; name = t; break; }
      }
    } else {
      const subs = side.locator('.ant-menu-submenu-title:visible[aria-expanded="false"]');
      const n = await subs.count();
      for (let k = 0; k < n; k++) {
        const txt = ((await subs.nth(k).innerText()) || '').replace(/\s+/g, ' ').trim();
        if (!tried.has(txt)) { toOpen = subs.nth(k); name = txt; tried.add(txt); break; }
      }
    }
    if (toOpen) {
      await toOpen.click();
      ctx.log.debug(`Mở nhóm menu "${name}".`);
      await ctx.sleep(300); // chờ hiệu ứng mở và các mục con hiện ra
      continue;
    }
    await ctx.sleep(300); // có thể menu còn đang vẽ; thử lại vài vòng
    if (i >= 8) break;
  }

  if (!clickedLeaf) {
    throw new WorkError(
      'menu_not_found',
      `Không tìm thấy mục menu${route ? ` "${route}"` : ''}${titles.length ? ` (${titles.join(' › ')})` : ''}. ` +
        'Xem cây menu trong file page-info.json ở thư mục chẩn đoán.',
      undefined,
      'error',
    );
  }

  // chờ chuyển trang (SPA đổi địa chỉ, không tải lại trang)
  if (route) {
    await pollUntil(ctx, `chuyển tới "${route}"`, ctx.settings.navTimeoutMs, async () =>
      new URL(page.url()).pathname.replace(/\/+$/, '') === target);
  }
  if (params.wait !== 'none') {
    await waitTableReady(ctx).catch((e) => {
      if (e instanceof WorkError && e.code === 'timeout') {
        throw new WorkError('list_not_found', `Đã bấm menu nhưng không thấy bảng danh sách tại ${safeUrl(page.url())}.`, undefined, 'error');
      }
      throw e;
    });
  }
  return { message: `Đã mở trang ${safeUrl(page.url())}.` };
};

const normalized = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function verifyNavigation(ctx: Parameters<StepFn>[0], route: string): Promise<boolean> {
  const target = new URL(route, ctx.appBase).pathname.replace(/\/$/, '');
  if (new URL(ctx.page.url()).pathname.replace(/\/$/, '') !== target) return false;
  const sc = await scope(ctx);
  if ((await sc.locator('.ant-tabs-tab[data-node-key="cho-xu-ly"]').count()) === 0) return false;
  const counters = await readTabCounters(ctx);
  return 'cho-xu-ly' in counters;
}

async function railV3(ctx: Parameters<StepFn>[0], route: string, titles: string[]): Promise<boolean> {
  const rail = ctx.page.locator('aside[aria-label="Menu chính"]:visible').first();
  if ((await rail.count()) === 0) return false;
  const last = titles[titles.length - 1] ?? '';
  const fav = rail.locator('#sbFavs button.sb-area.fav:visible').filter({ hasText: new RegExp(esc(last), 'i') }).first();
  if ((await fav.count()) > 0) await fav.click();
  else {
    const first = titles[0] ?? '';
    const area = rail.locator('button.sb-area:visible').filter({ hasText: new RegExp(esc(first), 'i') }).first();
    if ((await area.count()) === 0) return false;
    await area.hover().catch(() => undefined); await area.click().catch(() => undefined);
    const leaf = ctx.page.locator(`[data-menu-id$="/${route}"]:visible`).first();
    const byText = ctx.page.locator('[role="menuitem"]:visible, button:visible, a:visible').filter({ hasText: new RegExp(esc(last), 'i') }).first();
    if ((await leaf.count()) > 0) await leaf.click(); else if ((await byText.count()) > 0) await byText.click(); else return false;
  }
  return pollUntil(ctx, 'menu v3 chuyển trang', ctx.settings.navStrategyTimeoutMs, () => verifyNavigation(ctx, route), { intervalMs: 150 }).then(() => true).catch(() => false);
}

async function searchBox(ctx: Parameters<StepFn>[0], route: string, titles: string[]): Promise<boolean> {
  const input = ctx.page.locator('input[placeholder^="Tìm trong menu"]:visible').first();
  if ((await input.count()) === 0) return false;
  const last = titles[titles.length - 1] ?? route;
  await input.fill(last.replace(/\/TT$/i, '').trim());
  const routeHit = ctx.page.locator(`[data-menu-id$="/${route}"]:visible`).first();
  const textHit = ctx.page.locator('[role="option"]:visible, [role="menuitem"]:visible, button:visible, a:visible').filter({ hasText: new RegExp(esc(last), 'i') }).first();
  const hit = (await routeHit.count()) > 0 ? routeHit : textHit;
  if ((await hit.count()) === 0) return false;
  await hit.click();
  return pollUntil(ctx, 'kết quả tìm menu chuyển trang', ctx.settings.navStrategyTimeoutMs, () => verifyNavigation(ctx, route), { intervalMs: 150 }).then(() => true).catch(() => false);
}

/** Chuỗi điều hướng có kiểm chứng: không chiến lược nào được tin chỉ vì click không lỗi. */
export const open_menu: StepFn = async (ctx, params) => {
  const route = String(params.route ?? '').replace(/^\/+|\/+$/g, '');
  const titles = Array.isArray(params.path) ? params.path.map(String).filter(Boolean) : [];
  if (!route) throw new WorkError('bad_params', 'open_menu cần "route".');
  for (const strategy of ctx.settings.navStrategyOrder) {
    ctx.log.info(`Điều hướng: thử chiến lược ${strategy}.`);
    let ok = false;
    try {
      if (strategy === 'antd_menu') { await openMenuAntd(ctx, { ...params, wait: 'none' }, {} as any); ok = await verifyNavigation(ctx, route); }
      else if (strategy === 'rail_v3') ok = await railV3(ctx, route, titles);
      else if (strategy === 'search_box') ok = await searchBox(ctx, route, titles);
      else if (strategy === 'direct_url') { await ctx.page.goto(new URL(route, ctx.appBase).toString(), { waitUntil: 'domcontentloaded' }); await assertSession(ctx); ok = await verifyNavigation(ctx, route); }
    } catch (e) { ctx.log.debug(`Chiến lược ${strategy} không thành công: ${(e as Error).message}`); }
    if (ok) { ctx.vars.navStrategyUsed = strategy; if (params.wait !== 'none') await waitTableReady(ctx); ctx.log.info(`Điều hướng: ${strategy} đã được kiểm chứng.`); return { message: `Đã mở trang bằng ${strategy}.` }; }
    ctx.log.warn(`Điều hướng: ${strategy} không qua kiểm chứng, thử chiến lược tiếp theo.`, undefined, 'work');
  }
  throw new WorkError('menu_not_found', `Không chiến lược nào mở được trang "${route}" có kiểm chứng.`, undefined, 'error');
};

export const branch: StepFn = async (ctx, params) => {
  const list = (params.conditions ?? []) as { when: Condition; outcome: string }[];
  for (const c of list) {
    if (evalCondition(c.when, ctx.vars)) {
      ctx.log.debug(`Điều kiện khớp → kết quả "${c.outcome}"`);
      return { outcome: c.outcome };
    }
  }
  return { outcome: String(params.else ?? 'else') };
};

export const log_message: StepFn = async (ctx, params) => {
  const text = String(params.message ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, p: string) => {
    const v = p.split('.').reduce<any>((o, k) => (o == null ? o : o[k]), ctx.vars);
    return v === undefined ? '' : String(v);
  });
  const level = String(params.level ?? 'info');
  if (level === 'warn') ctx.log.warn(text, undefined, 'work');
  else if (level === 'error') ctx.log.error(text, undefined, 'work');
  else ctx.log.info(text);
};

export const set_var: StepFn = async (ctx, params) => {
  const name = String(params.name ?? '');
  if (!name) throw new WorkError('bad_params', 'set_var thiếu "name".');
  ctx.vars[name] = params.value;
};

export const wait: StepFn = async (ctx, params) => {
  const ms = Math.min(Math.max(Number(params.ms ?? 1000), 0), 600000);
  await ctx.sleep(ms);
};

/** Dừng flow bằng lỗi công việc có chủ đích, dùng cho điều kiện an toàn trong JSON flow. */
export const fail: StepFn = async (_ctx, params) => {
  throw new WorkError(String(params.code ?? 'flow_failed'), String(params.message ?? 'Quy trình dừng do điều kiện an toàn.'), undefined, 'error');
};
