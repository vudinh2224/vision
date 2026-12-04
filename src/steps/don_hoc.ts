import type { Page } from 'playwright';
import type { RunContext } from '../engine/types';
import { assertSession, pollUntil } from './util';

/**
 * Giai đoạn 1 – HỌC TỪ THAO TÁC CỦA PHONG (chỉ ĐỌC, không bấm gì).
 * Chụp "trạng thái" trang sửa đơn trước và sau khi Phong tự nhập + lưu, rồi so sánh để ghi lại "công thức" nhập của hướng đó:
 *  - mọi ô form có id (thongTin*_ / nguoiLienQuan_*): giá trị ô chữ, lựa chọn đang hiện của ô chọn antd, ô tick, nhóm radio;
 *  - các hàng ĐANG ĐƯỢC TICK trong các bảng (vd "Danh sách kết quả giải quyết liên quan" – ô "xem xét lại"), và hàng đang có nút "Hủy trùng";
 *  - thanh tóm tắt kết quả đã lưu (.htd-buoc__phu).
 * Trang sửa/chi tiết đơn KHÔNG nằm trong .keepalive-cache-div; mọi thứ bên trong keepalive (trang danh sách ẩn) bị bỏ qua.
 */
export interface TrangThaiDon {
  url: string;
  oForm: Record<string, string>;
  hangTick: Array<{ bang: string; rowKey: string; moTa: string; tick: string[]; huyTrung: boolean }>;
  tomTat: string;
}

export async function chupTrangThai(page: Page): Promise<TrangThaiDon> {
  return page.evaluate(() => {
    const ngoaiKeepalive = (el: Element) => !el.closest('.keepalive-cache-div');
    const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
    const oForm: Record<string, string> = {};
    const idOk = (id: string) => /^(thongTin\w*|nguoiLienQuan\w*)_/.test(id);
    document.querySelectorAll('[id]').forEach((el) => {
      const id = el.id;
      if (!idOk(id) || !ngoaiKeepalive(el)) return;
      if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio') { oForm[id] = el.checked ? 'có' : 'không'; return; }
        const sel = el.closest('.ant-select');
        if (sel) {
          const items = Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => clean(x.getAttribute('title') || x.textContent));
          oForm[id] = items.filter(Boolean).join(' | ');
          return;
        }
        oForm[id] = clean(el.value);
        return;
      }
      if (el instanceof HTMLTextAreaElement) { oForm[id] = clean(el.value).slice(0, 500); return; }
      if (el.classList.contains('ant-radio-group') || el.classList.contains('ant-checkbox-group')) {
        oForm[id] = Array.from(el.querySelectorAll('input:checked')).map((i) => clean(i.closest('label')?.textContent) || (i as HTMLInputElement).value).join(' | ');
        return;
      }
      if (el.classList.contains('ant-switch')) { oForm[id] = el.classList.contains('ant-switch-checked') ? 'có' : 'không'; }
    });

    const hangTick: Array<{ bang: string; rowKey: string; moTa: string; tick: string[]; huyTrung: boolean }> = [];
    document.querySelectorAll('.ant-table-wrapper').forEach((tw) => {
      if (!ngoaiKeepalive(tw)) return;
      const card = tw.closest('.ant-pro-table, .ant-card, .ant-collapse-item, section, form') ?? tw.parentElement;
      const bang = clean(card?.querySelector('.ant-pro-table-list-toolbar-title, .ant-card-head-title, .ant-collapse-header')?.textContent).slice(0, 80) || '(bảng không tên)';
      const heads = Array.from(tw.querySelectorAll('thead th')).map((th) => clean(th.textContent));
      tw.querySelectorAll('tr[data-row-key]').forEach((tr) => {
        const tick: string[] = [];
        Array.from(tr.children).forEach((td, ci) => {
          const on = td.querySelector('input[type="checkbox"]:checked, .ant-checkbox-checked, .ant-switch-checked, input[type="radio"]:checked');
          if (on) tick.push(clean(on.closest('label')?.textContent) || heads[ci] || `cột ${ci + 1}`);
        });
        const huyTrung = Array.from(tr.querySelectorAll('button, a')).some((b) => /Hủy trùng/i.test(b.textContent || ''));
        if (!tick.length && !huyTrung) return;
        hangTick.push({ bang, rowKey: tr.getAttribute('data-row-key') || '', moTa: clean(tr.textContent).slice(0, 160), tick, huyTrung });
      });
    });
    const tomTat = Array.from(document.querySelectorAll('.htd-buoc__phu')).filter(ngoaiKeepalive).map((e) => clean(e.textContent)).filter(Boolean).join(' | ');
    return { url: location.pathname, oForm, hangTick, tomTat };
  });
}

export interface CongThuc {
  /** Các ô của khối "Xử lý đơn" (thongTinChuyenDonVO_*) thay đổi: id → [trước, sau]. Đây là phần chính của "công thức". */
  xuLyDon: Record<string, [string, string]>;
  /** Ô đơn trùng (idDonTrung / thongTinDonTrung). */
  donTrung: Record<string, [string, string]>;
  /** Hàng bảng được tick / bỏ tick / đang chọn trùng. */
  hangMoiTick: TrangThaiDon['hangTick'];
  hangBoTick: TrangThaiDon['hangTick'];
  /** Các ô khác thay đổi (ghi id + giá trị rút gọn). */
  oKhac: Record<string, [string, string]>;
  tomTatTruoc: string;
  tomTatSau: string;
}

export function soSanhTrangThai(truoc: TrangThaiDon, sau: TrangThaiDon): CongThuc {
  const out: CongThuc = { xuLyDon: {}, donTrung: {}, hangMoiTick: [], hangBoTick: [], oKhac: {}, tomTatTruoc: truoc.tomTat, tomTatSau: sau.tomTat };
  const keys = new Set([...Object.keys(truoc.oForm), ...Object.keys(sau.oForm)]);
  for (const k of keys) {
    const a = truoc.oForm[k] ?? ''; const b = sau.oForm[k] ?? '';
    if (a === b) continue;
    const pair: [string, string] = [a.slice(0, 200), b.slice(0, 200)];
    if (k.startsWith('thongTinChuyenDonVO_')) out.xuLyDon[k] = pair;
    else if (/^thongTinBanAn_(idDonTrung|thongTinDonTrung)$/.test(k)) out.donTrung[k] = pair;
    else out.oKhac[k] = pair;
  }
  const key = (h: TrangThaiDon['hangTick'][number]) => `${h.bang}#${h.rowKey}#${h.tick.join(',')}#${h.huyTrung}`;
  const a = new Set(truoc.hangTick.map(key)); const b = new Set(sau.hangTick.map(key));
  out.hangMoiTick = sau.hangTick.filter((h) => !a.has(key(h)));
  out.hangBoTick = truoc.hangTick.filter((h) => !b.has(key(h)));
  return out;
}

export function congThucRong(c: CongThuc): boolean {
  return !Object.keys(c.xuLyDon).length && !Object.keys(c.donTrung).length && !c.hangMoiTick.length && !c.hangBoTick.length && !Object.keys(c.oKhac).length && c.tomTatTruoc === c.tomTatSau;
}

/**
 * Đọc trạng thái ĐÃ LƯU của đơn bằng một THẺ MỚI (mở trang sửa đơn theo UUID, chỉ đọc, rồi đóng thẻ).
 * Không đụng tới thẻ đang mở (Phong có thể còn đang thao tác ở đó). Đóng thẻ không chạy beforeunload nên không hiện hộp "Rời trang".
 */
export async function docTrangThaiDaLuu(ctx: RunContext, urlDonId: string): Promise<TrangThaiDon> {
  const page = await ctx.page.context().newPage();
  try {
    await page.goto(new URL(`quan-ly-don/them-moi/${urlDonId}`, ctx.appBase).toString(), { waitUntil: 'domcontentloaded', timeout: ctx.settings.navTimeoutMs });
    await assertSession(ctx);
    let on = 0;
    await pollUntil(ctx, 'trang đơn (thẻ đọc lại) tải xong', ctx.settings.stepTimeoutMs, async () => {
      const ready = await page.evaluate(() => /Mã đơn:\s*\S+/.test(document.body?.innerText || '') && !!document.getElementById('thongTinChiTietDon_soHieuDon')).catch(() => false);
      on = ready ? on + 1 : 0;
      return on >= 3; // ổn định vài lượt để các ô chọn kịp nạp giá trị
    }, { intervalMs: 400 });
    return await chupTrangThai(page);
  } finally {
    await page.close({ runBeforeUnload: false }).catch((e) => ctx.log.warn(`Không đóng được thẻ đọc lại đơn: ${(e as Error).message}`, undefined, 'system'));
  }
}

/** Tóm tắt công thức thành vài dòng chữ để báo lại Phong. */
export function moTaCongThuc(c: CongThuc): string[] {
  const out: string[] = [];
  const ten = (k: string) => k.replace(/^thongTin\w*?_/, '');
  for (const [k, [a, b]] of Object.entries(c.xuLyDon)) out.push(`• ${ten(k)}: "${a || '—'}" → "${b || '—'}"`);
  for (const [k, [a, b]] of Object.entries(c.donTrung)) out.push(`• ${ten(k)}: "${(a || '—').slice(0, 80)}" → "${(b || '—').slice(0, 80)}"`);
  for (const h of c.hangMoiTick) out.push(`• ${h.bang}: ${h.huyTrung ? 'chọn làm trùng' : 'tick ' + h.tick.join(', ')} ở hàng "${h.moTa.slice(0, 70)}"`);
  for (const h of c.hangBoTick) out.push(`• ${h.bang}: bỏ ${h.huyTrung ? 'chọn trùng' : 'tick'} ở hàng "${h.moTa.slice(0, 70)}"`);
  const khac = Object.keys(c.oKhac).length;
  if (khac) out.push(`• và ${khac} ô khác thay đổi`);
  if (c.tomTatSau !== c.tomTatTruoc) out.push(`• Thanh tóm tắt: "${c.tomTatSau || '—'}"`);
  return out;
}
