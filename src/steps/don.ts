import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { CancelledError, SessionExpiredError, WorkError, type StepFn } from '../engine/types';
import { formatDonLabel } from '../util/don-label';
import { assertNotices, assertSession, pollUntil, scope } from './util';
import { safeClick } from './guard';
import { open_menu, select_tab } from './navigation';
import { dismissKnownModals } from '../watch/modals';

// Hộp thoại đã có trong danh mục thì bấm đúng nút khai báo; hộp thoại lạ thì dừng, KHÔNG bấm gì.
const clearModals = async (ctx: Parameters<StepFn>[0], msg = 'Xuất hiện hộp thoại lạ; không bấm gì trong hộp thoại.') => {
  if ((await dismissKnownModals(ctx)) === 'unknown') throw new WorkError('unexpected_modal', msg, undefined, 'error');
};

const pageNumber = async (ctx: Parameters<StepFn>[0]) => Number(await (await scope(ctx)).locator('.ant-pagination-item-active').innerText().catch(() => '1')) || 1;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function recordUnviewableDon(urlDonId: string): void {
  const filePath = path.join(dirs.data, 'cases-khong-xem-duoc.json');
  let list: Array<{ urlDonId: string; lanDau: string; soLan: number }> = [];
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    }
  } catch { /* bỏ qua file hỏng */ }
  const now = new Date().toISOString();
  const idx = list.findIndex((x) => x.urlDonId === urlDonId);
  if (idx >= 0) {
    list[idx] = { ...list[idx], soLan: (Number(list[idx].soLan) || 1) + 1 };
  } else {
    list.push({ urlDonId, lanDau: now, soLan: 1 });
  }
  fs.mkdirSync(dirs.data, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(list, null, 2));
}

async function waitEditForm(ctx: Parameters<StepFn>[0], pageKind: 'them-moi' | 'chi-tiet', wanted: string, view: boolean): Promise<void> {
  let viewSince: number | undefined;
  await pollUntil(ctx, 'trang chỉnh sửa đơn tải xong', ctx.settings.stepTimeoutMs, async () => {
    await clearModals(ctx);
    await assertNotices(ctx);
    await assertSession(ctx);
    const okUrl = new URL(ctx.page.url()).pathname.endsWith(`/qla/quan-ly-don/${pageKind}/${wanted}`);
    if (okUrl) {
      const noPerm = await ctx.page.evaluate(() => {
        const t = document.body?.innerText || '';
        return /không có quyền|truy cập bị từ chối|\b403\b|\b404\b|không tìm thấy đơn/i.test(t)
          || !!document.querySelector('.ant-result-403, .ant-result-404');
      }).catch(() => false);
      if (noPerm) throw new WorkError('don_khong_xem_duoc', 'Không xem được đơn này (hạn chế quyền hoặc không tồn tại).', undefined, 'error');
    }
    if (!okUrl || (await ctx.page.locator('[id="thongTinChiTietDon_nguoiGuiDon"], [id="thongTinChiTietDon_soHieuDon"]').count()) === 0) return false;
    if (view) {
      // Trang xem: thanh tiến trình có dòng tóm tắt VÀ ô "Số hiệu" đã có giá trị (dữ liệu đã nạp); quá 2 giây chưa có tóm tắt (vd đơn Chờ xử lý) vẫn kiểm tra Số hiệu; quá 8 giây vẫn rỗng thì cho qua.
      const st = await ctx.page.evaluate(() => ({
        phu: (document.querySelector('.htd-buoc__phu')?.textContent || '').trim().length > 0,
        so: ((document.getElementById('thongTinChiTietDon_soHieuDon') as HTMLInputElement | null)?.value || '').length > 0,
      })).catch(() => ({ phu: false, so: false }));
      const elapsed = Date.now() - (viewSince ??= Date.now());
      if (!st.phu && elapsed <= 2000) return false;
      const ready = st.so || elapsed > 8000;
      if (!ready) return false;
      await clearModals(ctx);
      return true;
    }
    // Dữ liệu đã nạp khi tiêu đề trang có "Mã đơn: <số>". Không đòi hết mọi vòng xoay: khung xem PDF có thể quay mãi/báo "Không thể tải file".
    const ready = await ctx.page.evaluate(() => /Mã đơn:\s*\S+/.test(document.body?.innerText || '')).catch(() => false);
    if (!ready) return false;
    await clearModals(ctx);
    return true;
  });
}

export const open_don: StepFn = async (ctx, params) => {
  if (!ctx.settings.readOnlyGuard) throw new WorkError('guard_off', 'Bộ chặn chỉ-đọc (readOnlyGuard) đang tắt; quy trình đọc đơn từ chối chạy.', undefined, 'error');
  const rows = Array.isArray(ctx.vars.rows) ? ctx.vars.rows : [];
  const wanted = params.rowKey ? String(params.rowKey) : params.index !== undefined ? rows[Number(params.index)]?.rowKey : params.maDon !== undefined ? rows.find((x: any) => x.maDon === String(params.maDon))?.rowKey : ctx.vars.item?.rowKey;
  if (!wanted) return { outcome: 'not_found', message: 'Không xác định được đơn cần mở.' };
  await clearModals(ctx);
  // mode=view: mở trang CHI TIẾT (nút "Xem"), ưu tiên điều hướng thẳng /chi-tiet/<uuid>, chỉ fallback rê chuột/ba chấm khi không dùng được.
  const view = params.mode === 'view'; const pageKind = view ? 'chi-tiet' : 'them-moi';
  // Đang ở trang sửa/chi tiết của đơn KHÁC (item trước bị bỏ qua giữa chừng): quay về danh sách trước.
  const here = new URL(ctx.page.url()).pathname;
  if (/\/qla\/quan-ly-don\/(?:them-moi|chi-tiet)\//.test(here) && !here.endsWith(`/${wanted}`) && ctx.vars.openedDon) {
    ctx.log.info('Đang ở trang đơn khác; quay về danh sách trước khi mở đơn mới.');
    await back_to_list(ctx, {}, { id: 'open_don_back', action: 'back_to_list' });
  }
  // Được thử lại khi đang ở đúng trang sửa của đơn này (vd trang tải lỗi tạm thời): tải lại trang, không tìm lại hàng trong danh sách.
  if (new URL(ctx.page.url()).pathname.endsWith(`/qla/quan-ly-don/${pageKind}/${wanted}`)) {
    ctx.log.info('Đang ở trang sửa của đơn này; tải lại trang để mở lại.');
    await ctx.page.reload({ waitUntil: 'domcontentloaded' });
    await waitEditForm(ctx, pageKind, wanted, view);
    return { message: `Đã mở đơn ${wanted}.` };
  }
  const rowMeta = rows.find((x: any) => x.rowKey === wanted);
  const currentTab = await (async () => {
    try {
      const p = new URL(ctx.page.url()).pathname;
      if (p.endsWith('/quan-ly-don/danh-sach-don')) {
        const active = await (await scope(ctx)).locator('.ant-tabs-tab-active').getAttribute('data-node-key').catch(() => null);
        if (active) return active;
      }
    } catch { /* bỏ qua lỗi đọc URL */ }
    return String(ctx.vars.item?.tab ?? ctx.vars.activeTab ?? 'cho-xu-ly');
  })();
  const itemIdx = params.index ?? rows.findIndex((x: any) => x.rowKey === wanted);
  const itemLabel = formatDonLabel(rowMeta?.soHieu ?? ctx.vars.item?.soHieu, wanted);

  if (view && !params.forceMenu && UUID_RE.test(wanted)) {
    ctx.vars.openedDon = { rowKey: wanted, maDon: rowMeta?.maDon ?? ctx.vars.item?.maDon ?? null, tab: currentTab, index: itemIdx, viaUrl: true };
    const base = ctx.appBase.endsWith('/') ? ctx.appBase : `${ctx.appBase}/`;
    const targetUrl = `${base}quan-ly-don/chi-tiet/${wanted}`;
    try {
      ctx.log.info(`Mở thẳng trang chi tiết đơn ${itemLabel}.`);
      await ctx.page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      await waitEditForm(ctx, 'chi-tiet', wanted, true);
      return { message: `Đã mở đơn ${wanted}.` };
    } catch (e) {
      if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
      if (e instanceof WorkError && e.code === 'don_khong_xem_duoc') {
        recordUnviewableDon(wanted);
        throw e;
      }
      if (e instanceof WorkError && (e.code === 'unexpected_modal' || e.code === 'notice_transient' || e.code === 'unknown_notice_signal')) throw e;
      ctx.log.warn(`Không mở thẳng được đơn ${itemLabel} (${(e as Error).message}); chuyển sang cách mở menu hàng đơn.`, undefined, 'work');
      const onListNow = (() => {
        try { return new URL(ctx.page.url()).pathname.endsWith('/quan-ly-don/danh-sach-don'); } catch { return false; }
      })();
      if (!onListNow) {
        await open_menu(ctx, { route: 'quan-ly-don/danh-sach-don', path: ['Đơn - HCTP', 'Tiếp nhận & thụ lý', 'Quản lý đơn', 'Đơn đề nghị GĐT/TT'], wait: 'none' }, { id: 'open_don_fallback_menu', action: 'open_menu' });
        await select_tab(ctx, { tab: currentTab }, { id: 'open_don_fallback_tab', action: 'select_tab' });
      }
    }
  }

  // collect_rows để danh sách ở trang cuối; muốn tìm đơn ở trang trước phải quay về trang 1 rồi lật tới.
  if (!(await (await scope(ctx)).locator(`tr.ant-table-row[data-row-key="${wanted}"]:visible`).count())) {
    for (let i = 0; i < ctx.settings.maxPages; i++) {
      const sc = await scope(ctx); const prev = sc.locator('li.ant-pagination-prev:not(.ant-pagination-disabled) button').first();
      if (!(await prev.count())) break;
      const before = await pageNumber(ctx);
      await safeClick(ctx, prev, { allow: ['.ant-pagination-prev'] });
      await pollUntil(ctx, 'quay về trang trước của danh sách', ctx.settings.stepTimeoutMs, async () => { await assertSession(ctx); return (await pageNumber(ctx)) !== before && (await (await scope(ctx)).locator('.ant-spin-spinning:visible').count()) === 0; });
    }
  }
  for (let i = 0; i < ctx.settings.maxPages; i++) {
    const sc = await scope(ctx); const row = sc.locator(`tr.ant-table-row[data-row-key="${wanted}"]:visible`).first();
    if (await row.count()) {
      const tab = await sc.locator('.ant-tabs-tab-active').getAttribute('data-node-key') || currentTab;
      ctx.vars.openedDon = { rowKey: wanted, tab, page: await pageNumber(ctx), index: itemIdx };
      if (view) {
        // Cách dự phòng: mở menu ẩn ba chấm và bấm "Xem", thử lại tối đa 3 lần với chờ tăng dần, không chờ 30 giây một lần.
        const more = row.locator('[data-icon="more"], .anticon-more, .ant-dropdown-trigger').first();
        if (!(await more.count())) return { outcome: 'not_found', message: 'Không thấy biểu tượng menu (ba chấm) ở cuối hàng.' };
        const menu = ctx.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)');
        const retryDelays = [300, 900, 2000];
        let clickedXem = false;
        let lastMenuErr: unknown;
        for (let attempt = 1; attempt <= 3; attempt++) {
          ctx.checkCancel();
          try {
            await more.hover({ timeout: 3000 });
            const opened = await pollUntil(ctx, 'menu của hàng đơn hiện ra', 2500, async () => (await menu.getByText('Xem', { exact: true }).count()) > 0, { intervalMs: 120 })
              .then(() => true)
              .catch((e) => { if (e instanceof WorkError && e.code === 'timeout') return false; throw e; });
            if (!opened) {
              ctx.log.info(`Lần ${attempt}/3: rê chuột chưa mở menu hàng đơn; thử bấm vào biểu tượng ba chấm (chỉ mở menu).`);
              await safeClick(ctx, more, { allow: ['.anticon-more', '.ant-dropdown-trigger'], timeout: 3000 });
            }
            const xem = menu.getByText('Xem', { exact: true });
            await pollUntil(ctx, 'mục "Xem" trong menu hàng đơn', 3000, async () => (await xem.count()) > 0 && (await xem.first().isVisible().catch(() => false)), { intervalMs: 100 });
            await safeClick(ctx, xem.first(), { allow: ['Xem'], timeout: 3000 });
            clickedXem = true;
            break;
          } catch (e) {
            if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
            if (e instanceof WorkError && e.code === 'forbidden_click') throw e;
            lastMenuErr = e;
            ctx.log.warn(`Lần ${attempt}/3 mở mục "Xem" cho đơn ${itemLabel} chưa thành công: ${(e as Error).message}`, undefined, 'work');
            if (attempt < 3) await ctx.sleep(retryDelays[attempt - 1]);
          }
        }
        if (!clickedXem) {
          throw new WorkError('open_menu_item_failed', `Không bấm được mục "Xem" cho đơn ${itemLabel} sau 3 lần thử: ${(lastMenuErr as Error)?.message ?? 'không rõ lỗi'}`, undefined, 'error');
        }
      } else {
        const edit = row.locator('button[aria-label="Sửa đơn"]');
        if (!(await edit.count())) return { outcome: 'not_found', message: 'Không thấy nút Sửa đơn.' };
        await safeClick(ctx, edit.first(), { allow: ['Sửa đơn'] });
      }
      await waitEditForm(ctx, pageKind, wanted, view);
      return { message: `Đã mở đơn ${wanted}.` };
    }
    const next = sc.locator('li.ant-pagination-next:not(.ant-pagination-disabled) button').first(); if (!(await next.count())) break;
    const beforePage = await pageNumber(ctx);
    await safeClick(ctx, next, { allow: ['.ant-pagination-next'] });
    await pollUntil(ctx, 'chuyển sang trang sau của danh sách', ctx.settings.stepTimeoutMs, async () => { await assertSession(ctx); return (await pageNumber(ctx)) !== beforePage && (await (await scope(ctx)).locator('.ant-spin-spinning:visible').count()) === 0; });
  }
  return { outcome: 'not_found', message: `Không thấy đơn ${wanted} trong danh sách.` };
};

/** Mở thẳng trang chi tiết đơn theo UUID (chỉ đọc, không qua danh sách, không bấm nút nào). */
export const open_don_url: StepFn = async (ctx, params) => {
  if (!ctx.settings.readOnlyGuard) throw new WorkError('guard_off', 'Bộ chặn chỉ-đọc (readOnlyGuard) đang tắt; quy trình đọc đơn từ chối chạy.', undefined, 'error');
  const wanted = String(params.rowKey ?? ctx.vars.item?.rowKey ?? '').trim();
  if (!UUID_RE.test(wanted)) {
    throw new WorkError('bad_don_id', `Mã UUID đơn không hợp lệ: "${wanted || '(rỗng)'}".`, undefined, 'error');
  }
  await clearModals(ctx);
  ctx.vars.openedDon = {
    rowKey: wanted,
    maDon: ctx.vars.item?.maDon ?? null,
    tab: ctx.vars.item?.tab ?? null,
    viaUrl: true,
  };
  const base = ctx.appBase.endsWith('/') ? ctx.appBase : `${ctx.appBase}/`;
  const targetUrl = `${base}quan-ly-don/chi-tiet/${wanted}`;
  await ctx.page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  await waitEditForm(ctx, 'chi-tiet', wanted, true);
  return { message: `Đã mở thẳng trang chi tiết đơn ${wanted}.` };
};

export const back_to_list: StepFn = async (ctx) => {
  const opened = ctx.vars.openedDon; if (!opened) throw new WorkError('bad_state', 'Chưa có thông tin đơn đang mở.', undefined, 'error');
  await clearModals(ctx, 'Xuất hiện hộp thoại xác nhận khi rời trang.');
  const arrived = async () => {
    await assertSession(ctx); const sc = await scope(ctx);
    const onTab = new URL(ctx.page.url()).pathname.endsWith('/quan-ly-don/danh-sach-don') && (await sc.locator(`.ant-tabs-tab-active[data-node-key="${opened.tab}"]`).count()) > 0;
    if (!onTab) return false;
    if (opened.viaUrl) {
      const spinning = await sc.locator('.ant-spin-spinning:visible').count();
      const hasRows = (await sc.locator('tr.ant-table-row[data-row-key]:visible').count()) > 0;
      const hasEmpty = (await sc.locator('.ant-empty:visible').count()) > 0;
      return spinning === 0 && (hasRows || hasEmpty);
    }
    return (await sc.locator(`tr.ant-table-row[data-row-key="${opened.rowKey}"]:visible`).count()) > 0;
  };
  const noModal = async () => clearModals(ctx, 'Xuất hiện hộp thoại xác nhận khi rời trang; không bấm gì trong hộp thoại.');
  const shortWait = async () => pollUntil(ctx, 'quay lại danh sách', Math.min(2500, ctx.settings.stepTimeoutMs), async () => {
    await noModal();
    if (!(await arrived())) return false;
    await noModal();
    return true;
  }, { intervalMs: 100 })
    .then(() => true).catch((e) => { if (e instanceof WorkError && e.code === 'timeout') return false; throw e; });
  const back = ctx.page.locator('button[aria-label="Quay lại"]:visible').first();
  const onView = /\/qla\/quan-ly-don\/chi-tiet\//.test(new URL(ctx.page.url()).pathname);
  if (onView) ctx.log.info('Quay lại danh sách: trang Chi tiết, dùng lịch sử trình duyệt.');
  if (!onView && (await back.count())) { ctx.log.info('Quay lại danh sách: dùng nút Quay lại.'); await safeClick(ctx, back, { allow: ['Quay lại'] }); if (await shortWait()) return { message: 'Đã quay lại danh sách.' }; }
  if (!onView) ctx.log.warn('Quay lại danh sách: nút Quay lại không thành công, dùng lịch sử trình duyệt.', undefined, 'work');
  await ctx.page.goBack().catch(() => null); if (await shortWait()) return { message: 'Đã quay lại danh sách.' };
  const alreadyOnList = await pollUntil(ctx, 'trang danh sách hiển thị', 2000, async () => {
    try {
      if (!new URL(ctx.page.url()).pathname.endsWith('/quan-ly-don/danh-sach-don')) return false;
      return (await (await scope(ctx)).locator('.ant-tabs-tab').count()) > 0;
    } catch { return false; }
  }, { intervalMs: 100 }).then(() => true).catch(() => false);
  if (!alreadyOnList) {
    ctx.log.warn('Quay lại danh sách: lịch sử không thành công, mở lại danh sách.', undefined, 'work');
    await open_menu(ctx, { route: 'quan-ly-don/danh-sach-don', path: ['Đơn - HCTP', 'Tiếp nhận & thụ lý', 'Quản lý đơn', 'Đơn đề nghị GĐT/TT'], wait: 'none' }, { id: 'back_open_menu', action: 'open_menu' });
  }
  await select_tab(ctx, { tab: opened.tab }, { id: 'back_select_tab', action: 'select_tab' });
  if (!opened.viaUrl) {
    for (let p = 1; p < Number(opened.page ?? 1); p++) { const next = (await scope(ctx)).locator('li.ant-pagination-next:not(.ant-pagination-disabled) button').first(); if (!(await next.count())) break; await safeClick(ctx, next, { allow: ['.ant-pagination-next'] }); }
  }
  await pollUntil(ctx, 'quay lại đúng hàng danh sách', ctx.settings.stepTimeoutMs, arrived);
  return { message: 'Đã quay lại danh sách.' };
};
