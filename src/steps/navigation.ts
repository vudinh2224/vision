import { evalCondition, type Condition } from '../engine/conditions';
import { WorkError, type StepFn } from '../engine/types';
import type { Locator } from 'playwright';
import fs from 'node:fs';
import { files } from '../paths';
import { assertSession, pollUntil, readTabCounters, safeUrl, scope, TAB_LABELS, waitTableReady } from './util';
import { safeClick } from './guard';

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
  const tabLabel = params.label ? String(params.label) : (tab ? TAB_LABELS[tab] : '') || '';
  const filter = params.filter !== undefined ? String(params.filter) : params.tab === undefined && params.value !== undefined ? String(params.value) : '';
  const msgs: string[] = [];

  if (tab || tabLabel) {
    const sc = await scope(ctx);
    let t = tab ? sc.locator(`.ant-tabs-tab[data-node-key="${tab}"]`).first() : sc.locator('__none__');
    let byNodeKey = (await t.count()) > 0;
    if (!byNodeKey && tabLabel) {
      const labelRe = new RegExp(`^\\s*${esc(tabLabel)}(?:\\s*\\(\\d+\\))?\\s*$`, 'i');
      t = sc.locator('[role="tab"], .ant-tabs-tab, button, a').filter({ hasText: labelRe }).first();
    }
    if ((await t.count()) === 0) {
      const keys = await sc.locator('.ant-tabs-tab').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-key')));
      throw new WorkError('tab_not_found', `Không thấy tab "${tab || tabLabel}". Các tab hiện có: ${keys.join(', ') || '(không có)'}.`, undefined, 'error');
    }
    const active = await t.evaluate((el) =>
      el.classList.contains('ant-tabs-tab-active') ||
      el.classList.contains('active') ||
      el.getAttribute('aria-selected') === 'true' ||
      !!el.querySelector('[aria-selected="true"]'),
    );
    if (!active) {
      await t.click();
      if (byNodeKey && tab) {
        await pollUntil(ctx, `tab "${tab}" được chọn`, ctx.settings.stepTimeoutMs, async () =>
          (await (await scope(ctx)).locator(`.ant-tabs-tab-active[data-node-key="${tab}"]`).count()) > 0);
      }
      await ctx.sleep(300); // cho ứng dụng kịp bắt đầu tải
    }
    msgs.push(active ? `Tab "${tab || tabLabel}" đã được chọn sẵn.` : `Đã chọn tab "${tab || tabLabel}".`);
    if (tab) ctx.vars.activeTab = tab;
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

  await waitTableReady(ctx, { tabKey: tab || undefined, tabLabel: tabLabel || undefined });
  if (params.giuBoLoc !== true) {
    const xoa = await xoaBoLocNeuCo(ctx);
    if (xoa) { msgs.push(xoa); await waitTableReady(ctx, { tabKey: tab || undefined, tabLabel: tabLabel || undefined }); }
  }
  return { message: msgs.join(' ') };
};

/**
 * Hệ thật 03/12: ô tìm kiếm của trang danh sách có thể đang được điền sẵn (e-QLTA khôi phục "Lần tìm gần nhất" của tài khoản,
 * hoặc ai đó tìm trong cửa sổ của Vision) → tab "Chờ xử lý (0)", Vision không thấy đơn. Vision không bao giờ tự lọc, nên khi thấy
 * ô tìm kiếm có giá trị thì bấm "Xóa bộ lọc" (Phong cho phép 03/12). KHÔNG bấm "Bỏ ghi nhớ lần tìm gần nhất".
 * Trả về câu báo (đã xóa gì) hoặc null nếu không có bộ lọc.
 */
export async function xoaBoLocNeuCo(ctx: Parameters<StepFn>[0]): Promise<string | null> {
  const sc = await scope(ctx);
  const btn = sc.locator('button:visible').filter({ hasText: /^\s*Xóa bộ lọc\s*$/ }).first();
  if (!(await btn.count())) return null;
  const docLoc = () => btn.evaluate((b) => {
    // Khung bộ lọc = tổ tiên gần nhất của nút chứa nhiều ô form.
    let box: Element | null = b.parentElement;
    while (box && box.querySelectorAll('.ant-form-item').length < 3) box = box.parentElement;
    if (!box) return [] as string[];
    const out: string[] = [];
    for (const it of Array.from(box.querySelectorAll('.ant-form-item'))) {
      const nhan = ((it.querySelector('.ant-form-item-label') as HTMLElement | null)?.innerText || '').trim().replace(/\s+/g, ' ');
      const vals: string[] = [];
      for (const inp of Array.from(it.querySelectorAll('input')) as HTMLInputElement[]) {
        if (inp.type === 'hidden' || inp.type === 'radio') continue;
        if (inp.type === 'checkbox') { if (inp.checked) vals.push('✓'); continue; }
        if (inp.closest('.ant-select')) continue; // ô gõ tìm của Select: giá trị nằm ở selection-item
        if (inp.value.trim()) vals.push(inp.value.trim());
      }
      for (const s of Array.from(it.querySelectorAll('.ant-select-selection-item'))) {
        const t = ((s as HTMLElement).getAttribute('title') || (s as HTMLElement).innerText || '').trim();
        if (t && !/^[-\s]*(Tất cả|Chọn)(?=$|[\s-])/i.test(t)) vals.push(t);
      }
      if (vals.length) out.push(`${nhan || '?'}: ${vals.join(', ')}`);
    }
    return out;
  }).catch(() => [] as string[]);
  const truoc = await docLoc();
  if (!truoc.length) return null;
  ctx.log.warn(`Danh sách đang bị lọc sẵn (${truoc.join('; ')}) — Vision không tự lọc; bấm "Xóa bộ lọc" để thấy đủ đơn.`, undefined, 'work');
  await safeClick(ctx, btn, { allow: ['Xóa bộ lọc'] });
  let sau: string[] = truoc;
  await pollUntil(ctx, 'bộ lọc danh sách được xóa', ctx.settings.stepTimeoutMs, async () => {
    await assertSession(ctx);
    sau = await docLoc();
    return sau.length < truoc.length && (await (await scope(ctx)).locator('.ant-spin-spinning:visible').count()) === 0;
  }, { intervalMs: 200 }).catch((e) => { if (!(e instanceof WorkError && e.code === 'timeout')) throw e; });
  if (sau.length) ctx.log.warn(`Sau khi bấm "Xóa bộ lọc" vẫn còn: ${sau.join('; ')} (có thể là giá trị mặc định của e-QLTA).`, undefined, 'work');
  return `Đã xóa bộ lọc có sẵn (${truoc.join('; ')}).`;
}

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
      if (params.wait === 'table') await waitTableReady(ctx);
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

async function verifyNavigation(ctx: Parameters<StepFn>[0], route: string, expectedTab = 'cho-xu-ly', expectedLabel?: string): Promise<boolean> {
  const cleanRoute = route.split('?')[0].replace(/^\/+|\/+$/g, '');
  const target = new URL(cleanRoute, ctx.appBase).pathname.replace(/\/$/, '');
  if (new URL(ctx.page.url()).pathname.replace(/\/$/, '') !== target) return false;
  if (!expectedTab || expectedTab === 'none') return true;
  const label = expectedLabel || TAB_LABELS[expectedTab];
  const sc = await scope(ctx);
  const byKey = (await sc.locator(`.ant-tabs-tab[data-node-key="${expectedTab}"]`).count()) > 0;
  const byLabel = !byKey && label
    ? (await sc.locator('[role="tab"], .ant-tabs-tab, button, a').filter({ hasText: new RegExp(`^\\s*${esc(label)}(?:\\s*\\(\\d+\\))?\\s*$`, 'i') }).count()) > 0
    : false;
  if (!byKey && !byLabel) return false;
  const counters = await readTabCounters(ctx, label ? { [expectedTab]: label } : undefined);
  return expectedTab in counters;
}

async function menuV3(ctx: Parameters<StepFn>[0], route: string, expectedTab: string, expectedLabel?: string): Promise<boolean> {
  const aside = ctx.page.locator('aside[aria-label="Menu chính"]:visible').first();
  if ((await aside.count()) === 0) return false;
  const cleanRoute = route.split('?')[0].replace(/^\/+|\/+$/g, '');
  const target = `/${cleanRoute}`;
  const visibleTarget = () => aside.locator(`a.nav-item[data-id="${target}"]:visible`).first();
  const clickTarget = async () => { const t = visibleTarget(); if ((await t.count()) === 0) return false; await t.locator('span.sb-t').first().click().catch(() => t.click()); return true; };
  if (!(await clickTarget())) {
    const any = aside.locator(`a.nav-item[data-id="${target}"]`).first();
    const card = any.locator('xpath=ancestor::section[contains(@class,"bk-card")]').first();
    if ((await card.count()) > 0 && !(await card.evaluate((e) => e.classList.contains('open')))) { await card.locator('button.bk-hd').first().click(); ctx.log.info('menu_v3: đã mở nhóm Đơn - HCTP.'); }
    const parent = aside.locator('a.nav-item[data-id="/quan-ly-don"][href="#"]').first();
    if ((await parent.count()) > 0 && (await visibleTarget().count()) === 0) { await parent.click(); ctx.log.info('menu_v3: đã bung mục Quản lý đơn.'); }
    if ((await visibleTarget().count()) === 0) { const tree = aside.locator('button[data-lay="tree"]:visible').first(); if ((await tree.count()) > 0) { await tree.click(); ctx.log.info('menu_v3: đã đổi kiểu menu sang tree.'); } }
    if ((await visibleTarget().count()) === 0) { await aside.hover().catch(() => undefined); }
    if (!(await clickTarget())) return false;
  }
  return pollUntil(ctx, 'menu v3 chuyển trang', ctx.settings.navStrategyTimeoutMs, () => verifyNavigation(ctx, cleanRoute, expectedTab, expectedLabel), { intervalMs: 100 }).then(() => true).catch(() => false);
}

async function searchBox(ctx: Parameters<StepFn>[0], route: string, titles: string[], expectedTab: string, expectedLabel?: string): Promise<boolean> {
  const input = ctx.page.locator('input[placeholder^="Tìm trong menu"]:visible').first();
  if ((await input.count()) === 0) return false;
  const cleanRoute = route.split('?')[0].replace(/^\/+|\/+$/g, '');
  const last = titles[titles.length - 1] ?? cleanRoute;
  await input.fill(last.replace(/\/TT$/i, '').trim());
  const routeHit = ctx.page.locator(`[data-menu-id$="/${cleanRoute}"]:visible, a.nav-item[data-id="/${cleanRoute}"]:visible`).first();
  const textHit = ctx.page.locator('[role="option"]:visible, [role="menuitem"]:visible, button:visible, a:visible').filter({ hasText: new RegExp(esc(last), 'i') }).first();
  const hit = (await routeHit.count()) > 0 ? routeHit : textHit;
  if ((await hit.count()) === 0) return false;
  await hit.click();
  return pollUntil(ctx, 'kết quả tìm menu chuyển trang', ctx.settings.navStrategyTimeoutMs, () => verifyNavigation(ctx, cleanRoute, expectedTab, expectedLabel), { intervalMs: 150 }).then(() => true).catch(() => false);
}

/** Chuỗi điều hướng có kiểm chứng: không chiến lược nào được tin chỉ vì click không lỗi. */
export const open_menu: StepFn = async (ctx, params) => {
  const rawRoute = String(params.route ?? '').replace(/^\/+|\/+$/g, '');
  const query = params.query ? (String(params.query).startsWith('?') ? String(params.query) : '?' + String(params.query)) : '';
  const route = rawRoute.split('?')[0];
  const directRoute = rawRoute.includes('?') ? rawRoute : rawRoute + query;
  const expectedTab = params.expectedTab !== undefined ? String(params.expectedTab) : 'cho-xu-ly';
  const expectedLabel = params.expectedLabel ? String(params.expectedLabel) : undefined;
  const titles = Array.isArray(params.path) ? params.path.map(String).filter(Boolean) : [];
  if (!route) throw new WorkError('bad_params', 'open_menu cần "route".');
  let memory: Record<string, { strategy: string; failures?: number }> = {};
  try { memory = JSON.parse(fs.readFileSync(files.navMemory, 'utf8')); } catch { /* chưa có memory */ }
  const remembered = memory[route]?.strategy;
  // Vừa đăng nhập xong, ứng dụng còn ở màn hình "Đang tải dữ liệu…": chưa có menu nào hiện. Chờ menu hiện rồi mới chọn cách đi,
  // nếu không sẽ chọn nhầm cách (hoặc gõ thẳng địa chỉ giữa lúc ứng dụng đang tự xác thực → kẹt ở màn hình tải).
  const bootStart = Date.now();
  let noSplashSince = 0;
  await pollUntil(ctx, 'ứng dụng tải xong menu', 40000, async () => {
    await assertSession(ctx);
    if ((await ctx.page.locator('aside[aria-label="Menu chính"]:visible').count()) > 0) return true; // menu v3 đã vẽ xong
    const splash = await ctx.page.evaluate(() => /Đang tải dữ liệu/.test(document.body?.innerText || '')).catch(() => false);
    if (splash) { noSplashSince = 0; return false; }
    if (!noSplashSince) noSplashSince = Date.now();
    // Hết màn hình tải nhưng menu v3 chưa hiện: ứng dụng còn đang dựng giao diện → chờ thêm 10 giây liên tục rồi mới coi là "không có menu v3".
    return Date.now() - noSplashSince > 10000;
  }, { intervalMs: 300 }).catch((e) => {
    if (e instanceof WorkError && e.code === 'timeout') { ctx.log.warn('Chờ 40 giây vẫn chưa thấy menu nào hiện; thử các cách điều hướng còn lại.', undefined, 'work'); return; }
    throw e;
  });
  ctx.log.info(`Điều hướng: sau ${Math.round((Date.now() - bootStart) / 1000)} giây chờ, menu v3 ${(await ctx.page.locator('aside[aria-label="Menu chính"]:visible').count()) > 0 ? 'đã hiện' : 'CHƯA hiện'}.`);
  const strategies = [...new Set([...(remembered ? [remembered] : []), ...ctx.settings.navStrategyOrder])];
  let attempted = 0;
  for (const strategy of strategies) {
    const applicable = strategy === 'menu_v3' ? (await ctx.page.locator('aside[aria-label="Menu chính"]:visible').count()) > 0
      : strategy === 'antd_menu' ? (await ctx.page.locator('.ant-menu-item').count()) > 0 && (await ctx.page.locator('aside[aria-label="Menu chính"]:visible').count()) === 0
      : strategy === 'search_box' ? (await ctx.page.locator('input[placeholder^="Tìm trong menu"]:visible').count()) > 0 : true;
    if (!applicable) { ctx.log.debug(`Điều hướng: bỏ qua ${strategy} vì không áp dụng được.`); continue; }
    if (strategy === remembered) ctx.log.info(`Điều hướng: dùng lại chiến lược đã nhớ (${strategy}).`);
    ctx.log.info(`Điều hướng: thử chiến lược ${strategy}.`);
    let ok = false;
    if (strategy !== 'direct_url') attempted += 1;
    try {
      if (strategy === 'antd_menu') { await openMenuAntd(ctx, { ...params, route, wait: 'none' }, {} as any); ok = await verifyNavigation(ctx, route, expectedTab, expectedLabel); }
      else if (strategy === 'menu_v3') ok = await menuV3(ctx, route, expectedTab, expectedLabel);
      else if (strategy === 'search_box') ok = await searchBox(ctx, route, titles, expectedTab, expectedLabel);
      else if (strategy === 'direct_url') {
        // direct_url đưa trình duyệt đi chỗ khác: lưu chẩn đoán ngay tại trang menu để giữ lại cây menu lúc các chiến lược trước thất bại.
        if (attempted > 0) { const where = await ctx.diagnose('menu-truoc-direct-url'); if (where) ctx.log.info(`Đã lưu chẩn đoán trang menu trước khi thử địa chỉ trực tiếp: ${where}`); }
        await ctx.page.goto(new URL(directRoute, ctx.appBase).toString(), { waitUntil: 'domcontentloaded' }); await assertSession(ctx); ok = await verifyNavigation(ctx, route, expectedTab, expectedLabel);
      }
    } catch (e) { ctx.log.debug(`Chiến lược ${strategy} không thành công: ${(e as Error).message}`); }
    if (ok) { memory[route] = { strategy, failures: 0 }; try { fs.writeFileSync(files.navMemory, JSON.stringify(memory, null, 2)); } catch { /* memory là tối ưu, không chặn điều hướng */ } ctx.vars.navStrategyUsed = strategy; if (params.wait === 'table') await waitTableReady(ctx, { tabKey: expectedTab && expectedTab !== 'none' ? expectedTab : undefined, tabLabel: expectedLabel }); ctx.log.info(`Điều hướng: ${strategy} đã được kiểm chứng.`); return { message: `Đã mở trang bằng ${strategy}.` }; }
    if (strategy === remembered) { const f = (memory[route].failures ?? 0) + 1; if (f >= 2) delete memory[route]; else memory[route].failures = f; try { fs.writeFileSync(files.navMemory, JSON.stringify(memory, null, 2)); } catch { /* không chặn */ } }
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
/** foreach do engine điều phối để có cô lập item và circuit breaker. */
export const foreach: StepFn = async () => { throw new WorkError('foreach_engine_only', 'foreach phải được engine điều phối.'); };

/**
 * Đổi số dòng/trang trên bảng danh sách (chỉ thay đổi cách hiển thị, không ghi dữ liệu).
 * Nếu không tìm thấy bộ chọn hoặc không đổi được: chỉ cảnh báo và đi tiếp, không làm hỏng flow.
 */
export const dat_so_dong: StepFn = async (ctx, params) => {
  const soDong = Math.max(1, Number(params.soDong ?? 500) || 500);
  const rawList = Array.isArray(params.thuCacSo) ? params.thuCacSo : [1000, 500, 100, 50];
  const thuCacSo = rawList.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= soDong && n !== soDong).sort((a, b) => b - a);
  const candidates = [soDong, ...thuCacSo];

  const sc = await scope(ctx);
  const select = sc.locator('.ant-select:has([aria-label="kích thước trang"]), [aria-label="kích thước trang"]').first();
  if ((await select.count()) === 0) {
    const msg = 'Không đổi được số dòng/trang; tiếp tục với mặc định.';
    ctx.log.warn(msg, undefined, 'work');
    return { outcome: 'ok', message: msg };
  }

  const currentLabel = (await select.locator('.ant-select-selection-item').first().innerText().catch(() => '')).trim() || 'mặc định';
  try {
    const trigger = select.locator('.ant-select-selector').first();
    await ((await trigger.count()) > 0 ? trigger : select).click({ timeout: 5000 });

    const dropdown = ctx.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await pollUntil(ctx, 'danh sách tùy chọn số dòng/trang', 4000, async () => (await dropdown.locator('.ant-select-item-option').count()) > 0, { intervalMs: 100 });

    const optionTexts = await dropdown.locator('.ant-select-item-option').evaluateAll((els) =>
      els.map((el) => (el.getAttribute('title') ?? el.textContent ?? '').trim()).filter(Boolean),
    );
    if (!ctx.vars._loggedPageSizeOptions) {
      ctx.vars._loggedPageSizeOptions = true;
      ctx.log.info(`Tùy chọn số dòng/trang hệ thống có: ${optionTexts.join(', ') || '(trống)'}`);
    }

    let chosen: number | null = null;
    for (const n of candidates) {
      if (optionTexts.some((t) => t === `${n} / trang` || t.startsWith(`${n} `))) {
        chosen = n;
        break;
      }
    }
    if (chosen === null) {
      await ctx.page.keyboard.press('Escape').catch(() => undefined);
      const msg = `Không đổi được số dòng/trang; tiếp tục với ${currentLabel}.`;
      ctx.log.warn(msg, { candidates, optionTexts }, 'work');
      return { outcome: 'ok', message: msg };
    }

    const opt = dropdown.locator(`.ant-select-item-option[title="${chosen} / trang"]`).first();
    if ((await opt.count()) > 0) {
      await opt.click({ timeout: 5000 });
    } else {
      await dropdown.locator('.ant-select-item-option').filter({ hasText: new RegExp(`^${chosen}\\s*/\\s*trang$`) }).first().click({ timeout: 5000 });
    }

    const activeTab = await sc.locator('.ant-tabs-tab-active').first().getAttribute('data-node-key').catch(() => null);
    await waitTableReady(ctx, { tabKey: activeTab ?? undefined });
    await pollUntil(ctx, `nhãn số dòng/trang đổi thành ${chosen} / trang`, 5000, async () => {
      const lbl = (await select.locator('.ant-select-selection-item').first().innerText().catch(() => '')).trim();
      return lbl.startsWith(`${chosen}`);
    }, { intervalMs: 150 });

    const msg = `Đã đặt ${chosen} dòng/trang.`;
    ctx.log.info(msg);
    return { outcome: 'ok', message: msg };
  } catch (e) {
    await ctx.page.keyboard.press('Escape').catch(() => undefined);
    const msg = `Không đổi được số dòng/trang; tiếp tục với ${currentLabel}.`;
    ctx.log.warn(msg, { err: (e as Error).message }, 'work');
    return { outcome: 'ok', message: msg };
  }
};
