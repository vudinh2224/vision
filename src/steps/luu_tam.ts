import fs from 'node:fs';
import type { Page } from 'playwright';
import { CancelledError, SessionExpiredError, WorkError, type RunContext, type StepFn } from '../engine/types';
import { llmSuaGiaTri } from '../llm/sua-loi';
import { LlmLoi } from '../llm/ollama';
import { files } from '../paths';
import { sanitizeTelegramError, telegramBot } from '../telegram';
import {
  chuanHoaSdt, fold, gioiTinhTuCccd, gioiTinhTuDanhXung, gioiTinhTuDong, ID_XU_LY, khopDiaDanh, kiemTraXuLyAnToan, laDiaChiCu, laTenCoQuanNhanDon,
  banGhiCuaLuot, moTaLuuTam, timDiaDanhTrongChuoi, tomTatLuotLuuTam, XU_LY_AN_TOAN, type GiaTriXuLy, type KetQuaLuu, type KetQuaNhapLieu, type MucNhap,
} from '../util/nhap-lieu';
import { chonAntSelect, docGiaTriChon, nhanO, oChon } from './dien_form';
import { guiDonChoAnhMotLan } from './ocr';
import type { RuntimeSuggestionEntry } from './don_suggest';
import { assertSession, pollUntil } from './util';

/**
 * NHẬP LIỆU BÙ + LƯU TẠM (Phong giao 03/12).
 * Quy trình mỗi đơn chờ xử lý: OCR lại → Vision điền các ô BẮT BUỘC còn trống mà có căn cứ chắc chắn → đặt khối "Xử lý đơn"
 * (hoặc "Xử lý công văn chuyển đơn") đúng bộ an toàn Nội bộ · Phòng Tiếp công dân… · Đơn đủ điều kiện · Thụ lý "Không"
 * → bấm "Lưu thông tin" → nếu e-QLTA báo lỗi nhập liệu thì tự sửa (luật trước, LLM cục bộ sau, có kiểm chứng) rồi lưu lại.
 *  - nhap_lieu_bu : GHI vào form (chưa lưu) – cần Cài đặt choPhepDienForm.
 *  - luu_an_toan  : bấm "Lưu thông tin" – cần Cài đặt choPhepLuuTam; CHỈ bấm khi đọc lại thấy khối Xử lý đơn đúng bộ an toàn.
 *    Không bao giờ bấm "Lưu và tạo văn bản", "Chọn làm đơn trùng", hay nút nào khác. Kết quả không rõ → dừng cả lượt, chờ người.
 * Mọi đơn đã xử lý được ghi vào data/luu-tam.jsonl (lần sau bỏ qua đơn đã lưu tạm).
 */

const hetGio = (e: unknown) => { if (e instanceof WorkError && e.code === 'timeout') return null; throw e; };
const hoTenId = (i: number) => `nguoiLienQuan_dsNguoiDungDon_${i}_tenDoiTuongLienQuan`;

/** Khóa nhận diện ĐƠN đang làm (UUID; mã đơn chỉ là dự phòng) — dùng để nhớ câu trả lời/đánh dấu không trả lời theo từng đơn. */
function khoaDon(ctx: RunContext): string {
  return String(ctx.vars.don?.urlDonId ?? (ctx.vars.item as any)?.rowKey ?? maDon(ctx));
}

function maDon(ctx: RunContext): string {
  return String(ctx.vars.don?.tieuDe?.maDon ?? (ctx.vars.item as any)?.maDon ?? String(ctx.vars.don?.urlDonId ?? (ctx.vars.item as any)?.rowKey ?? '').slice(0, 8));
}

/** Giá trị của một ô theo id, KỂ CẢ ô ẩn (vd tenTinh/tenXa – chữ OCR điền nhưng chưa chọn vào ô chọn). Bỏ qua trang ẩn trong keep-alive. */
async function docGiaTriAn(page: Page, id: string): Promise<string> {
  return page.evaluate((id) => {
    const el = Array.from(document.querySelectorAll(`[id="${id}"]`)).find((e) => !e.closest('.keepalive-cache-div:not(.active)')) as HTMLInputElement | undefined;
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked ? 'x' : '';
    const sel = el.closest('.ant-select');
    if (sel) return Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => (x.getAttribute('title') || x.textContent || '').trim()).filter(Boolean).join(' | ');
    return String(el.value ?? '').trim();
  }, id).catch(() => '');
}

export interface OTrong { id: string; nhan: string; laChon: boolean }

/** Ô BẮT BUỘC (nhãn có *) đang hiện mà còn trống, kèm id để Vision biết cách điền. */
export async function docBatBuocTrong(page: Page): Promise<OTrong[]> {
  return page.evaluate(() => {
    const out: Array<{ id: string; nhan: string; laChon: boolean }> = [];
    document.querySelectorAll('label.ant-form-item-required[for]').forEach((lb) => {
      if (lb.closest('.keepalive-cache-div:not(.active)') || !(lb as HTMLElement).getClientRects().length) return;
      const id = lb.getAttribute('for') || '';
      const el = document.getElementById(id);
      let val = ''; let laChon = false;
      if (el) {
        const sel = el.closest('.ant-select');
        if (sel) { laChon = true; val = Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => (x.textContent || '').trim()).join(''); }
        else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) val = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? 'x' : '') : el.value.trim();
        else val = el.querySelector('input:checked') ? 'x' : (el.textContent || '').trim();
      }
      if (!val && !out.some((o) => o.id === id)) out.push({ id, nhan: (lb.getAttribute('title') || lb.textContent || id).trim(), laChon });
    });
    return out;
  }).catch(() => []);
}

/** Đọc toàn bộ mục của một ô chọn antd (cuộn danh sách ảo tới hết), rồi đóng danh sách. Không chọn gì. */
export async function docMucChon(ctx: RunContext, id: string): Promise<string[]> {
  const page = ctx.page;
  const box = oChon(page, id);
  if (!(await box.count())) return [];
  if (await box.evaluate((el) => el.classList.contains('ant-select-disabled')).catch(() => true)) return [];
  await box.evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => undefined); // tránh thanh đầu trang cố định che ô (hệ thật 03/12: bấm ô Thủ tục bị hết giờ)
  await box.locator('.ant-select-selector').first().click({ timeout: 5000 });
  const dd = page.locator(`.ant-select-dropdown:not(.ant-select-dropdown-hidden):has([id="${id}_list"])`).filter({ visible: true }).first();
  const docMot = async () => dd.locator('.ant-select-item-option').evaluateAll((xs) => xs.map((x) => (x.getAttribute('title') || x.textContent || '').trim()).filter(Boolean)).catch(() => [] as string[]);
  try {
    const san = await pollUntil(ctx, `danh sách của ô ${id}`, 8000, async () => (await dd.count()) > 0 && !(await dd.locator('.ant-spin-spinning').count()) && (await docMot()).length > 0, { intervalMs: 200 }).catch(hetGio);
    if (!san) return [];
    const thay = new Set<string>(await docMot());
    for (let i = 0; i < 100; i++) {
      const cuoi = await dd.locator('.rc-virtual-list-holder').first().evaluate((h) => { const b = h.scrollTop; h.scrollTop += Math.max(60, h.clientHeight - 20); return h.scrollTop === b; }).catch(() => true);
      if (cuoi) break;
      const truoc = thay.size;
      // chờ danh sách ảo vẽ các mục mới sau khi cuộn
      await pollUntil(ctx, `danh sách ô ${id} vẽ thêm mục`, 1500, async () => { for (const t of await docMot()) thay.add(t); return thay.size > truoc; }, { intervalMs: 100 }).catch(hetGio);
    }
    return [...thay];
  } finally {
    await page.keyboard.press('Escape').catch(() => undefined);
    await dd.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => undefined);
  }
}

/** Ghi giá trị vào ô chữ (input/textarea) và đọc lại xác nhận. */
async function datOChu(ctx: RunContext, id: string, giaTri: string): Promise<boolean> {
  const el = ctx.page.locator(`[id="${id}"]`).filter({ visible: true }).first();
  if (!(await el.count()) || !(await el.isEditable().catch(() => false))) return false;
  await el.fill(giaTri, { timeout: 5000 });
  await el.evaluate((e) => (e as HTMLElement).blur()).catch(() => undefined);
  return (await docGiaTriAn(ctx.page, id)) === giaTri;
}


function entryDon(ctx: RunContext): RuntimeSuggestionEntry | undefined {
  const urlDonId = String(ctx.vars.don?.urlDonId ?? (ctx.vars.item as any)?.rowKey ?? '');
  return (Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : []).find((x) => x.urlDonId === urlDonId);
}

/** Tick ô "Không có thông tin CCCD" của người đứng đơn thứ i (ô tick nằm cạnh ô Số CCCD, không có id riêng). */
async function tickKhongCccd(ctx: RunContext, i: number): Promise<'da_tick' | 'khong_thay' | 'van_bat_buoc'> {
  const page = ctx.page; const id = `nguoiLienQuan_dsNguoiDungDon_${i}_soCccd`; const dau = `cccd-${i}`;
  const tt = await page.evaluate(({ id, dau }) => {
    const f = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
    const inp = Array.from(document.querySelectorAll(`[id="${id}"]`)).find((e) => !e.closest('.keepalive-cache-div:not(.active)'));
    let el: Element | null = inp ?? null;
    for (let k = 0; el && k < 10; k++, el = el.parentElement) {
      const lb = Array.from(el.querySelectorAll('label.ant-checkbox-wrapper')).find((l) => f(l.textContent || '') === 'khong co thong tin cccd');
      if (lb) {
        lb.setAttribute('data-vision-tick', dau);
        const cb = lb.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
        return (cb?.checked || lb.classList.contains('ant-checkbox-wrapper-checked')) ? 'da_tick_san' : 'chua_tick';
      }
    }
    return 'khong_thay';
  }, { id, dau }).catch(() => 'khong_thay');
  if (tt === 'khong_thay') return 'khong_thay';
  if (tt === 'chua_tick') {
    const lb = page.locator(`[data-vision-tick="${dau}"]`).first();
    await lb.evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => undefined);
    await lb.click({ timeout: 5000 });
  }
  const conBatBuoc = async () => (await docBatBuocTrong(page)).some((o) => o.id === id);
  const ok = await pollUntil(ctx, 'ô Số CCCD hết bắt buộc', 3000, async () => !(await conBatBuoc()), { intervalMs: 200 }).catch(hetGio);
  if (ok) ctx.log.info(`Tick "Không có thông tin CCCD" (người đứng đơn ${i + 1}).`);
  return ok ? 'da_tick' : 'van_bat_buoc';
}

const ID_BAN_AN = { so: 'thongTinBanAn_soBanAnQd', ngay: 'thongTinBanAn_ngayBanAnQd', toa: 'thongTinBanAn_maToaXetXu' } as const;

/**
 * OCR không đọc được thông tin bản án (số, ngày, tòa ban hành) ở đơn "Đơn đề nghị GĐT/TT": Phong dặn 03/12 → chuyển Hình thức đơn sang "Đơn khác".
 * Thiếu CẢ BA → tự chuyển. Thiếu một phần → hỏi Phong (chuyển "Đơn khác" hay giữ để anh tự nhập). Đơn không phải GĐT/TT (vd CV chuyển đơn) → không đụng.
 */
async function xuLyThieuBanAn(ctx: RunContext, opts: { hoi: boolean }): Promise<MucNhap | { lyDo: string } | null> {
  const page = ctx.page;
  const hinhThuc = await docGiaTriAn(page, 'loaiDon');
  if (!/gdt/.test(fold(hinhThuc))) return null;
  const nhan = { so: 'Số bản án', ngay: 'Ngày bản án', toa: 'Tòa án ra bản án' } as const;
  const thieu: Array<keyof typeof ID_BAN_AN> = [];
  const coGiaTri: Partial<Record<keyof typeof ID_BAN_AN, string>> = {};
  for (const k of Object.keys(ID_BAN_AN) as Array<keyof typeof ID_BAN_AN>) { const v = await docGiaTriAn(page, ID_BAN_AN[k]); if (v) coGiaTri[k] = v; else thieu.push(k); }
  if (!thieu.length) return null;
  let nguon = 'OCR không đọc được số, ngày, tòa của bản án — theo cách anh dặn';
  if (thieu.length < 3) {
    if (!opts.hoi) return { lyDo: `thiếu ${thieu.map((k) => nhan[k]).join(', ')} của bản án` };
    const da = (Object.keys(coGiaTri) as Array<keyof typeof ID_BAN_AN>).map((k) => `${nhan[k]}: ${coGiaTri[k]}`).join('; ');
    const chon = await hoiNhanh(ctx, `Đơn ${maDon(ctx)}: OCR không đọc được ${thieu.map((k) => nhan[k]).join(', ')} (đã có ${da}). Anh chọn:`, ['Chuyển sang "Đơn khác"', 'Giữ, anh tự nhập'], 'loaiDon');
    if (chon !== 'Chuyển sang "Đơn khác"') return { lyDo: `thiếu ${thieu.map((k) => nhan[k]).join(', ')} của bản án` };
    nguon = `thiếu ${thieu.map((k) => nhan[k]).join(', ')} — anh chọn qua Telegram`;
  }
  const muc = await docMucChon(ctx, 'loaiDon');
  const dich = muc.filter((m) => fold(m) === 'don khac');
  if (dich.length !== 1) return { lyDo: `không thấy đúng một mục "Đơn khác" trong Hình thức đơn (thấy: ${muc.slice(0, 8).join(' · ')})` };
  await chonAntSelect(ctx, 'loaiDon', dich[0]);
  // Đổi hình thức đơn → e-QLTA vẽ lại form: chờ khối Xử lý đơn hiện lại và mạng yên.
  await pollUntil(ctx, 'form vẽ lại sau khi đổi Hình thức đơn', 15000, async () => (await oChon(page, ID_XU_LY.noiChuyenDen).count()) > 0 && ctx.watcher.networkQuietFor(800), { intervalMs: 250 }).catch(hetGio);
  ctx.log.info(`Đổi Hình thức đơn "${hinhThuc}" → "${dich[0]}" (${nguon}).`);
  return { id: 'loaiDon', nhan: 'Hình thức đơn', giaTri: dich[0], nguon };
}

async function hoiNhanh(ctx: RunContext, cauHoi: string, luaChon: string[], khoa?: string): Promise<string | null> {
  // Hệ thật 04/12 (đơn 122069): ô bấm lỗi rồi thử lại → hỏi anh LẦN NỮA cùng câu. Nhớ câu trả lời theo đơn + ô để không hỏi lặp.
  const nho = (ctx.vars.traLoiAnh ??= {}) as Record<string, string | null>;
  const k = khoa ? `${khoaDon(ctx)}|${khoa}` : '';
  if (k && k in nho) { ctx.log.info(`Dùng lại câu trả lời anh đã chọn cho đơn ${maDon(ctx)} (${khoa}): ${nho[k] ?? 'Bỏ qua'}.`); return nho[k]; }
  if (!telegramBot.isConfigured() || !ctx.settings.hoiTelegramKhiLoiDon) return null;
  // Phong 04/12: anh đã không trả lời một câu của đơn này → không hỏi thêm, đơn sẽ được bỏ qua ở bước lưu.
  if (ctx.vars.khongTraLoiDon === khoaDon(ctx)) return null;
  await guiDonChoAnhMotLan(ctx, maDon(ctx));
  ctx.log.info(`Hỏi Telegram: ${cauHoi.split('\n')[0]}`);
  const idx = await telegramBot.askChoice(null, cauHoi, [...luaChon, 'Bỏ qua'], ctx.settings.hoiTelegramChoMs, () => ctx.checkCancel(), { cols: Math.min(3, luaChon.length + 1) });
  if (idx === null) {
    ctx.vars.khongTraLoiDon = khoaDon(ctx);
    ctx.log.warn(`Anh chưa trả lời sau ${phutCho(ctx)} phút: bỏ qua đơn ${maDon(ctx)}, làm đơn kế.`, undefined, 'work');
    return null;
  }
  const traLoi = idx < luaChon.length ? luaChon[idx] : null;
  if (k) nho[k] = traLoi;
  return traLoi;
}

/**
 * Điền MỘT ô bắt buộc đang trống nếu có căn cứ. Trả về mục đã điền hoặc lý do không điền.
 * Căn cứ được dùng (theo thứ tự): dữ liệu khác trên chính form (CCCD, chữ địa danh OCR đã đọc) → nội dung đơn → hỏi Phong (1 chạm, chỉ ô chọn ít lựa chọn).
 */
async function dienMotO(ctx: RunContext, o: OTrong, opts: { hoi: boolean }): Promise<MucNhap | { lyDo: string }> {
  const page = ctx.page; const id = o.id;
  const noiDung = String(ctx.vars.don?.noiDung?.text ?? (await docGiaTriAn(page, 'thongTinChiTietDon_noiDung')));

  const g = /^nguoiLienQuan_dsNguoiDungDon_(\d+)_gioiTinh$/.exec(id);
  if (g) {
    const i = Number(g[1]);
    const ten = await docGiaTriAn(page, hoTenId(i));
    if (laTenCoQuanNhanDon(ten)) return { lyDo: `ô tên người đứng đơn là tên cơ quan ("${ten.slice(0, 80)}") — có thể OCR ghi nhầm phần "Kính gửi"` };
    const ngaySinh = await docGiaTriAn(page, `nguoiLienQuan_dsNguoiDungDon_${i}_ngaySinh`);
    const nam = /(\d{4})\s*$/.exec(ngaySinh)?.[1];
    const soNguoi = Array.isArray(ctx.vars.don?.nguoiDungDon) ? ctx.vars.don.nguoiDungDon.length : 1;
    let gt = gioiTinhTuCccd(await docGiaTriAn(page, `nguoiLienQuan_dsNguoiDungDon_${i}_soCccd`), nam ? Number(nam) : null); let nguon = 'theo số CCCD';
    if (!gt) { gt = gioiTinhTuDanhXung(ten, noiDung); nguon = 'đơn ghi "ông/bà" trước họ tên'; }
    if (!gt && soNguoi <= 1) { gt = gioiTinhTuDong(noiDung); nguon = 'đơn ghi "Giới tính"'; }
    if (!gt && opts.hoi) { gt = (await hoiNhanh(ctx, `Đơn ${maDon(ctx)}: em chưa rõ giới tính của "${ten || `người đứng đơn ${i + 1}`}" (không có CCCD, đơn không ghi ông/bà). Anh chọn giúp:`, ['Nam', 'Nữ'], id)) as 'Nam' | 'Nữ' | null; nguon = 'anh chọn qua Telegram'; }
    if (!gt) return { lyDo: 'không có CCCD, đơn không ghi ông/bà' };
    await chonAntSelect(ctx, id, gt);
    return { id, nhan: o.nhan, giaTri: gt, nguon };
  }

  // Số CCCD trống (OCR không đọc được): Phong dặn 03/12 → tick "Không có thông tin CCCD" để bỏ bắt buộc.
  const cc = /^nguoiLienQuan_dsNguoiDungDon_(\d+)_soCccd$/.exec(id);
  if (cc) {
    const r = await tickKhongCccd(ctx, Number(cc[1]));
    if (r !== 'da_tick') return { lyDo: r === 'khong_thay' ? 'không thấy ô "Không có thông tin CCCD"' : 'tick "Không có thông tin CCCD" nhưng ô vẫn bắt buộc' };
    return { id, nhan: o.nhan, giaTri: 'tick "Không có thông tin CCCD"', nguon: 'OCR không đọc được CCCD — theo cách anh dặn' };
  }

  const dc = /^(thongTinChiTietDon_(diaChiLienLac|diaChiBiThu))_ma(Tinh|Xa)$/.exec(id);
  if (dc) {
    const p = dc[1]; const loai = dc[3] === 'Tinh' ? 'tinh' : 'xa';
    if (await docGiaTriAn(page, `${p}_isDiaDanhTruocSapNhap`)) return { lyDo: 'đơn đánh dấu "Địa danh trước sáp nhập"' };
    const tenOcr = await docGiaTriAn(page, `${p}_ten${dc[3]}`);
    const diaChi = await docGiaTriAn(page, `${p}_diaChi`);
    const huyen = await docGiaTriAn(page, `${p}_tenHuyen`);
    if (loai === 'xa' && (huyen || laDiaChiCu(diaChi, tenOcr))) return { lyDo: 'địa chỉ theo địa danh cũ (còn quận/huyện), em không tự chọn Phường/Xã mới' };
    if (loai === 'xa' && !(await docGiaTriChon(page, `${p}_maTinh`))) return { lyDo: 'chưa có Tỉnh/Thành phố' };
    const muc = await docMucChon(ctx, id);
    if (!muc.length) return { lyDo: 'không đọc được danh sách địa danh' };
    let chon = tenOcr ? khopDiaDanh(tenOcr, muc, loai) : null; let nguon = `theo chữ OCR "${tenOcr}"`;
    if (!chon) { chon = timDiaDanhTrongChuoi(diaChi, muc, loai); nguon = 'theo địa chỉ trên đơn'; }
    if (!chon) return { lyDo: tenOcr ? `chữ OCR "${tenOcr}" không khớp đúng một mục trong danh sách` : 'không thấy tên địa danh trên đơn' };
    await chonAntSelect(ctx, id, chon);
    return { id, nhan: o.nhan, giaTri: chon, nguon };
  }

  if (id === 'thongTinBanAn_thuTucGiaiQuyet') {
    const entry = entryDon(ctx);
    const doan = Boolean(entry?.goi_y?.canh_bao_hoi?.includes('thu_tuc_vision_doan') || (entry?.facts_tom_tat as Record<string, unknown> | undefined)?.thu_tuc_vision_doan);
    let gt: string | null = doan ? 'Giám đốc thẩm' : null; let nguon = 'đơn không có dấu hiệu tái thẩm — em đoán, anh xác nhận';
    if (!gt && opts.hoi) {
      const llm = ctx.vars.don?.llm?.thu_tuc as string | undefined;
      gt = await hoiNhanh(ctx, `Đơn ${maDon(ctx)}: ô "Thủ tục giải quyết" trống${llm && llm !== 'khong_ro' ? ` (LLM đọc đơn thấy: ${llm.replace(/_/g, ' ')})` : ''}. Anh chọn giúp:`, ['Giám đốc thẩm', 'Tái thẩm', 'Giám đốc thẩm, tái thẩm'], id);
      nguon = 'anh chọn qua Telegram';
    }
    if (!gt) return { lyDo: 'đơn có dấu hiệu tái thẩm/khác thường, em không đoán' };
    await chonAntSelect(ctx, id, gt);
    return { id, nhan: o.nhan, giaTri: gt, nguon };
  }

  return { lyDo: 'em chưa có cách điền ô này' };
}


/** Điền các ô bắt buộc còn trống (2 lượt: Phường/Xã chỉ chọn được sau Tỉnh). */
async function nhapLieuBu(ctx: RunContext, opts: { hoi: boolean; boQuaIds?: Set<string> }): Promise<KetQuaNhapLieu> {
  const daDien: MucNhap[] = []; const lyDo = new Map<string, { id: string; nhan: string; lyDo: string }>();
  const daThu = new Set<string>(opts.boQuaIds ?? []);
  // Hệ thật 04/12: sau khi OCR xong e-QLTA còn tự tra cứu/liên kết bản án ("Đã tự tra cứu và liên kết bản án … theo kết quả OCR") và vẽ lại form
  // → bấm ô lúc đó bị kẹt. Chờ mạng yên 1,5 giây (tối đa 20 giây) trước khi điền.
  await pollUntil(ctx, 'e-QLTA xử lý xong sau OCR (mạng yên)', 20000, async () => ctx.watcher.networkQuietFor(1500), { intervalMs: 250 }).catch(hetGio);
  // Trước hết: thiếu thông tin bản án → (theo cách Phong dặn) đổi Hình thức đơn; việc này vẽ lại form nên làm TRƯỚC các ô khác.
  try {
    const ba = await xuLyThieuBanAn(ctx, opts);
    if (ba && 'lyDo' in ba) { for (const id of Object.values(ID_BAN_AN)) lyDo.set(id, { id, nhan: await nhanO(ctx.page, id), lyDo: ba.lyDo }); for (const id of Object.values(ID_BAN_AN)) daThu.add(id); }
    else if (ba) daDien.push(ba);
  } catch (e) {
    if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
    await ctx.page.keyboard.press('Escape').catch(() => undefined);
    ctx.log.warn(`Không đổi được Hình thức đơn: ${(e as Error).message.split('\n')[0]}`, undefined, e instanceof WorkError ? 'work' : 'system');
  }
  // Hệ thật 03/12 (đơn 121142): ô Thủ tục bấm lỗi "Timeout" ngay sau OCR (form còn đang vẽ lại), lần sau bấm được → lỗi THAO TÁC được thử lại 1 lần ở lượt sau.
  const daThuLaiKyThuat = new Set<string>();
  for (let luot = 0; luot < 3; luot++) {
    const trong = (await docBatBuocTrong(ctx.page)).filter((o) => !daThu.has(o.id) && !Object.values(ID_XU_LY).includes(o.id as any));
    if (!trong.length) break;
    let coMoi = false;
    for (const o of trong) {
      ctx.checkCancel();
      // Phường/Xã chờ lượt sau nếu Tỉnh cũng đang trống (danh sách xã phụ thuộc tỉnh)
      if (/_maXa$/.test(o.id) && trong.some((x) => x.id === o.id.replace(/_maXa$/, '_maTinh'))) continue;
      daThu.add(o.id);
      try {
        const r = await dienMotO(ctx, o, opts);
        if ('lyDo' in r) { lyDo.set(o.id, { id: o.id, nhan: o.nhan, lyDo: r.lyDo }); continue; }
        daDien.push(r); lyDo.delete(o.id); coMoi = true;
        ctx.log.info(`Nhập bù: ${r.nhan} = "${r.giaTri}" (${r.nguon}).`);
      } catch (e) {
        if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
        const m = e instanceof WorkError ? e.message : `lỗi khi thao tác ô: ${(e as Error).message.split('\n')[0]}`;
        await ctx.page.keyboard.press('Escape').catch(() => undefined);
        lyDo.set(o.id, { id: o.id, nhan: o.nhan, lyDo: m });
        ctx.log.warn(`Nhập bù ô ${o.id}: ${m}`, undefined, e instanceof WorkError ? 'work' : 'system');
        if (!(e instanceof WorkError) && !daThuLaiKyThuat.has(o.id)) { daThuLaiKyThuat.add(o.id); daThu.delete(o.id); coMoi = true; await pollUntil(ctx, 'form yên trước khi thử lại ô', 10000, async () => ctx.watcher.networkQuietFor(800), { intervalMs: 250 }).catch(hetGio); }
      }
    }
    if (!coMoi && luot > 0) break;
  }
  const conTrongIds = new Set((await docBatBuocTrong(ctx.page)).map((o) => o.id));
  const conTrong = [...conTrongIds].filter((id) => !Object.values(ID_XU_LY).includes(id as any)).map((id) => lyDo.get(id) ?? { id, nhan: id, lyDo: 'chưa thử' });
  return { daDien, conTrong };
}

export const nhap_lieu_bu: StepFn = async (ctx, params) => {
  if (!ctx.settings.choPhepDienForm) { ctx.log.warn('Nhập liệu bù đang bị chặn (Cài đặt: choPhepDienForm = tắt).', undefined, 'work'); return { message: 'Nhập liệu bù bị chặn bởi cài đặt.' }; }
  if (!/\/quan-ly-don\/them-moi\//.test(ctx.page.url())) throw new WorkError('dien_form_sai_trang', 'Không ở trang sửa đơn; không nhập liệu.', undefined, 'error');
  await assertSession(ctx);
  const kq = await nhapLieuBu(ctx, { hoi: params.hoiTelegram !== false });
  ctx.vars.nhapLieu = kq;
  const msg = `Nhập bù ${kq.daDien.length} ô; ô bắt buộc còn trống: ${kq.conTrong.length ? kq.conTrong.map((x) => `${x.nhan} (${x.lyDo})`).join('; ') : 'không'}.`;
  ctx.log.info(msg);
  return { message: msg };
};

async function docXuLy(page: Page): Promise<GiaTriXuLy> {
  return {
    noiChuyenDen: await docGiaTriChon(page, ID_XU_LY.noiChuyenDen),
    donVi: await docGiaTriChon(page, ID_XU_LY.donVi),
    trangThaiDon: await docGiaTriChon(page, ID_XU_LY.trangThaiDon),
    trangThaiThuLyDon: await docGiaTriChon(page, ID_XU_LY.trangThaiThuLyDon),
  };
}

/** Đặt khối Xử lý đơn về đúng bộ an toàn; trả về danh sách ô còn sai (rỗng = đã đúng). */
async function datXuLyAnToan(ctx: RunContext): Promise<string[]> {
  const page = ctx.page;
  const loi: string[] = [];
  const chon = async (id: string, giaTri: string) => {
    try { await chonAntSelect(ctx, id, giaTri); }
    catch (e) { if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e; await page.keyboard.press('Escape').catch(() => undefined); loi.push((e as Error).message.split('\n')[0]); }
  };
  await chon(ID_XU_LY.noiChuyenDen, XU_LY_AN_TOAN.noiChuyenDen);
  await chon(ID_XU_LY.trangThaiDon, XU_LY_AN_TOAN.trangThaiDon);
  await chon(ID_XU_LY.trangThaiThuLyDon, XU_LY_AN_TOAN.trangThaiThuLyDon);
  // Đơn vị SAU cùng: đổi các ô trên có thể làm e-QLTA tự đổi đơn vị.
  const dv = await docGiaTriChon(page, ID_XU_LY.donVi);
  if (!fold(dv).startsWith(fold(XU_LY_AN_TOAN.donViBatDau))) {
    const muc = (await docMucChon(ctx, ID_XU_LY.donVi).catch((e) => { if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e; return [] as string[]; }))
      .filter((m) => fold(m).startsWith(fold(XU_LY_AN_TOAN.donViBatDau)));
    if (muc.length === 1) await chon(ID_XU_LY.donVi, muc[0]);
    else loi.push(`không tìm được đúng một đơn vị "${XU_LY_AN_TOAN.donViBatDau}…" (thấy ${muc.length})`);
  }
  const sai = kiemTraXuLyAnToan(await docXuLy(page));
  return sai.length ? [...sai, ...loi] : [];
}

const LA_O_SDT = /(^|_)(sdt|soDienThoai\w*)$/i;

/** Chuẩn hóa mọi ô số điện thoại đang hiện (0912.345.678 → 0912345678). */
async function chuanHoaSdtTrenForm(ctx: RunContext): Promise<string[]> {
  const ids = await ctx.page.evaluate(() => Array.from(document.querySelectorAll('input[id]')).filter((e) => !e.closest('.keepalive-cache-div:not(.active)') && (e as HTMLElement).getClientRects().length > 0).map((e) => e.id)).catch(() => [] as string[]);
  const out: string[] = [];
  for (const id of ids.filter((x) => LA_O_SDT.test(x))) {
    const cu = await docGiaTriAn(ctx.page, id); const moi = chuanHoaSdt(cu);
    if (!moi) continue;
    if (await datOChu(ctx, id, moi)) { const nhan = await nhanO(ctx.page, id); out.push(`${nhan}: ${cu} → ${moi}`); ctx.log.info(`Chuẩn hóa số điện thoại ô ${nhan}: "${cu}" → "${moi}".`); }
  }
  return out;
}

interface LoiO { id: string; nhan: string; loi: string; laChon: boolean; giaTri: string }
interface KetQuaBamLuu { loai: 'thanh_cong' | 'loi_nhap' | 'loi_he_thong' | 'hop_thoai' | 'khong_ro'; thongBao: string; loiO: LoiO[] }

async function docLoiO(page: Page): Promise<LoiO[]> {
  return page.evaluate(() => Array.from(document.querySelectorAll('.ant-form-item-has-error')).filter((fi) => !fi.closest('.keepalive-cache-div:not(.active)') && (fi as HTMLElement).getClientRects().length > 0).map((fi) => {
    const lb = fi.querySelector('label[for]');
    const inp = fi.querySelector('input[id], textarea[id]') as HTMLInputElement | null;
    const id = lb?.getAttribute('for') || inp?.id || '';
    const el = id ? document.getElementById(id) as HTMLInputElement | null : null;
    const sel = el?.closest('.ant-select');
    const giaTri = sel ? Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => (x.textContent || '').trim()).join('') : String(el?.value ?? '').trim();
    return { id, nhan: (lb?.getAttribute('title') || lb?.textContent || id).trim(), loi: (fi.querySelector('.ant-form-item-explain-error')?.textContent || '').trim(), laChon: !!sel, giaTri };
  }).filter((x) => x.id && x.loi)).catch(() => []);
}

/** Bấm "Lưu thông tin" đúng MỘT lần và chờ phản hồi: toast thành công / lỗi ô nhập / toast lỗi / hộp thoại. */
async function bamLuuVaCho(ctx: RunContext): Promise<KetQuaBamLuu> {
  const page = ctx.page;
  const nut = page.locator('button').filter({ hasText: /^\s*Lưu thông tin\s*$/ }).filter({ visible: true });
  const ung = await nut.evaluateAll((xs) => xs.filter((b) => !b.closest('.ant-modal') && !(b as HTMLButtonElement).disabled).length).catch(() => 0);
  if (ung !== 1) throw new WorkError('khong_thay_nut_luu', `Cần đúng một nút "Lưu thông tin" dùng được trên trang, thấy ${ung}. Không bấm.`, undefined, 'error');
  // Ghi mọi toast/hộp thoại xuất hiện SAU khi bấm (toast tự biến mất sau vài giây)
  await page.evaluate(() => {
    const w = window as any; w.__visionLuu = []; w.__visionLuuObs?.disconnect?.();
    const cu = new WeakSet<Element>(); document.querySelectorAll('.ant-message-notice, .ant-notification-notice, .ant-modal-wrap').forEach((n) => cu.add(n));
    const grab = (root: Element) => {
      const ds = [root, ...Array.from(root.querySelectorAll?.('.ant-message-notice, .ant-notification-notice, .ant-modal-wrap') ?? [])].filter((n) => n.matches?.('.ant-message-notice, .ant-notification-notice, .ant-modal-wrap'));
      for (const n of ds) {
        if (cu.has(n)) continue; cu.add(n);
        const kind = n.matches('.ant-modal-wrap') ? 'modal' : (/ant-(?:message|notification)-notice-(\w+)/.exec(n.className)?.[1] ?? (n.querySelector('[class*="-icon-error"], .anticon-close-circle') ? 'error' : n.querySelector('.anticon-check-circle') ? 'success' : 'info'));
        w.__visionLuu.push({ kind, text: (n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300) });
      }
    };
    w.__visionLuuObs = new MutationObserver((ms) => { for (const m of ms) m.addedNodes.forEach((x) => { if (x.nodeType === 1) grab(x as Element); }); });
    w.__visionLuuObs.observe(document.body, { childList: true, subtree: true });
  });
  const btn = nut.first();
  await btn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
  ctx.log.info(`Bấm "Lưu thông tin" (đơn ${maDon(ctx)}).`);
  await btn.click({ timeout: 5000 });

  const t0 = Date.now(); const ra: { kq: KetQuaBamLuu | null } = { kq: null };
  await pollUntil(ctx, 'e-QLTA phản hồi sau khi bấm "Lưu thông tin"', ctx.settings.luuTamChoMs, async () => {
    const ev = await page.evaluate(() => ((window as any).__visionLuu ?? []) as Array<{ kind: string; text: string }>).catch(() => []);
    const ok = ev.find((x) => x.kind === 'success');
    if (ok) { ra.kq = { loai: 'thanh_cong', thongBao: ok.text, loiO: [] }; return true; }
    const modal = ev.find((x) => x.kind === 'modal' && x.text);
    if (modal) { ra.kq = { loai: 'hop_thoai', thongBao: modal.text, loiO: [] }; return true; }
    const loiO = await docLoiO(page);
    const err = ev.find((x) => x.kind === 'error' || x.kind === 'warning');
    const dangTai = await btn.evaluate((b) => b.classList.contains('ant-btn-loading')).catch(() => false);
    if (loiO.length && (err || Date.now() - t0 > 1500) && !dangTai) { ra.kq = { loai: 'loi_nhap', thongBao: err?.text ?? '', loiO }; return true; }
    if (err && !dangTai && Date.now() - t0 > 1500) {
      // Toast lỗi không kèm ô đỏ: lỗi kiểm tra đã biết (điện thoại, bắt buộc, không hợp lệ, "Vui lòng thêm … trước khi lưu" — hệ thật 04/12, đơn kèm CV
      // chưa có công văn) = CHƯA lưu → hỏi anh phương án; còn lại = không rõ đã lưu hay chưa → dừng.
      ra.kq = /dien thoai|bat buoc|khong hop le|khong dung dinh dang|vui long (nhap|chon|them|bo sung)|truoc khi luu|chua duoc luu|khong duoc de trong/.test(fold(err.text)) ? { loai: 'loi_nhap', thongBao: err.text, loiO: [] } : { loai: 'loi_he_thong', thongBao: err.text, loiO: [] };
      return true;
    }
    return false;
  }, { intervalMs: 250 }).catch(hetGio);
  await page.evaluate(() => (window as any).__visionLuuObs?.disconnect?.()).catch(() => undefined);
  if (ra.kq) return ra.kq;
  const loiO = await docLoiO(page);
  return loiO.length ? { loai: 'loi_nhap', thongBao: '', loiO } : { loai: 'khong_ro', thongBao: `không thấy phản hồi sau ${Math.round(ctx.settings.luuTamChoMs / 1000)} giây`, loiO: [] };
}

/** Sửa các lỗi e-QLTA báo sau khi bấm Lưu. Trả về mô tả những gì đã sửa (rỗng = không sửa được gì → dừng). */
async function suaLoiNhap(ctx: RunContext, kq: KetQuaBamLuu, nhapLieu: KetQuaNhapLieu, hoi: boolean): Promise<string[]> {
  const sua: string[] = [];
  const page = ctx.page;
  if (/dien thoai/.test(fold(kq.thongBao))) sua.push(...await chuanHoaSdtTrenForm(ctx));
  for (const o of kq.loiO) {
    ctx.checkCancel();
    if (Object.values(ID_XU_LY).includes(o.id as any)) continue;
    try {
      if (!o.giaTri) {
        const r = await dienMotO(ctx, { id: o.id, nhan: o.nhan, laChon: o.laChon }, { hoi });
        if ('lyDo' in r) { if (!nhapLieu.conTrong.some((x) => x.nhan === o.nhan)) nhapLieu.conTrong.push({ nhan: o.nhan, lyDo: r.lyDo }); continue; }
        nhapLieu.daDien.push(r); nhapLieu.conTrong = nhapLieu.conTrong.filter((x) => x.nhan !== o.nhan);
        sua.push(`${o.nhan} = ${r.giaTri} (${r.nguon})`);
        continue;
      }
      if (o.laChon) continue;
      if (LA_O_SDT.test(o.id) || /dien thoai/.test(fold(`${o.nhan} ${o.loi}`))) {
        const moi = chuanHoaSdt(o.giaTri);
        if (moi && await datOChu(ctx, o.id, moi)) { sua.push(`${o.nhan}: ${o.giaTri} → ${moi}`); continue; }
      }
      if (!ctx.settings.llmBat) continue;
      const ac = new AbortController(); const iv = setInterval(() => { try { ctx.checkCancel(); } catch { ac.abort(); } }, 500);
      try {
        const r = await llmSuaGiaTri({ url: ctx.settings.llmUrl, model: ctx.settings.llmModel, timeoutMs: ctx.settings.llmTimeoutMs }, { nhan: o.nhan, giaTri: o.giaTri, loi: o.loi }, ac.signal);
        if (r.boQua) ctx.log.warn(`LLM đề xuất sửa ô ${o.nhan} nhưng bị loại: ${r.boQua}.`, undefined, 'work');
        if (r.giaTri && await datOChu(ctx, o.id, r.giaTri)) { sua.push(`${o.nhan}: ${o.giaTri} → ${r.giaTri} (LLM đề xuất, đã kiểm chứng)`); ctx.log.info(`LLM sửa ô ${o.nhan}: "${o.giaTri}" → "${r.giaTri}" (${Math.round(r.ms / 1000)} giây).`); }
      } catch (e) {
        ctx.checkCancel();
        if (!(e instanceof LlmLoi)) throw e;
        ctx.log.warn(`LLM không sửa được ô ${o.nhan}: ${e.message}`, undefined, 'system');
      } finally { clearInterval(iv); }
    } catch (e) {
      if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
      await page.keyboard.press('Escape').catch(() => undefined);
      ctx.log.warn(`Không sửa được ô ${o.nhan}: ${(e as Error).message.split('\n')[0]}`, undefined, e instanceof WorkError ? 'work' : 'system');
    }
  }
  return sua;
}


function ghiNhatKyLuuTam(ctx: RunContext, rec: Record<string, unknown>): void {
  try { fs.appendFileSync(files.luuTam, JSON.stringify({ t: new Date().toISOString(), runId: ctx.runId, ...rec }) + '\n'); }
  catch (e) { ctx.log.warn(`Không ghi được data/luu-tam.jsonl: ${(e as Error).message}`, undefined, 'system'); }
}

export const luu_an_toan: StepFn = async (ctx, params) => {
  const page = ctx.page; const ma = maDon(ctx);
  const urlDonId = String(ctx.vars.don?.urlDonId ?? (ctx.vars.item as any)?.rowKey ?? '');
  if (!ctx.settings.choPhepLuuTam) {
    ctx.log.warn('Bước "Lưu tạm" đang bị chặn (Cài đặt: choPhepLuuTam = tắt). Không bấm Lưu.', undefined, 'work');
    return { message: 'Lưu tạm bị chặn bởi cài đặt.' };
  }
  if (!/\/quan-ly-don\/them-moi\//.test(page.url())) throw new WorkError('luu_sai_trang', 'Không ở trang sửa đơn; không bấm Lưu.', undefined, 'error');
  await assertSession(ctx);
  const nhapLieu: KetQuaNhapLieu = ctx.vars.nhapLieu ?? { daDien: [], conTrong: [] };
  const daSua: string[] = [];
  let ketQua: KetQuaLuu | null = null; let chiTiet = ''; let lan = 0; let loiCuoi: LoiO[] = [];

  if (ctx.vars.don?.thanhTienTrinh?.buocXong === true) { ketQua = 'da_xu_ly_truoc'; chiTiet = 'đơn đã được xử lý trước đó, em không lưu đè'; }
  if (!ketQua && ctx.vars.khongTraLoiDon === khoaDon(ctx)) { ketQua = 'khong_tra_loi'; chiTiet = `anh chưa trả lời câu hỏi sau ${phutCho(ctx)} phút; em không lưu, lượt sau hỏi lại`; }
  const idTrung = ketQua ? '' : await docGiaTriAn(page, 'thongTinBanAn_idDonTrung');
  if (idTrung) { ketQua = 'co_don_trung'; chiTiet = 'trên đơn đang có "đơn trùng" (hệ thống tự chọn) — em không lưu để anh xem lại'; }
  if (!ketQua) {
    for (let i = 0; i < 10; i++) {
      const ten = await docGiaTriAn(page, hoTenId(i));
      if (!ten && i > 0) break;
      const coQuan = laTenCoQuanNhanDon(ten);
      if (coQuan) { ketQua = 'nghi_ocr_sai'; chiTiet = `ô tên người đứng đơn ${i + 1} là tên cơ quan ("${ten.slice(0, 120)}") — có thể OCR ghi nhầm phần "Kính gửi"; em không tự lưu`; break; }
    }
  }

  const toiDa = Math.max(1, Math.min(Number(params.soLanToiDa ?? 3) || 3, 5));
  while (!ketQua && lan < toiDa) {
    lan++;
    const sai = await datXuLyAnToan(ctx);
    if (sai.length) { ketQua = 'khong_dat_xu_ly'; chiTiet = `khối Xử lý đơn không đặt được đúng bộ an toàn: ${sai.join('; ')}`; break; }
    daSua.push(...await chuanHoaSdtTrenForm(ctx));
    // Đọc lại NGAY trước khi bấm: chỉ bấm khi đúng bộ an toàn.
    const sai2 = kiemTraXuLyAnToan(await docXuLy(page));
    if (sai2.length) { ketQua = 'khong_dat_xu_ly'; chiTiet = `khối Xử lý đơn bị đổi trước khi lưu: ${sai2.join('; ')}`; break; }
    const kq = await bamLuuVaCho(ctx);
    ctx.log.info(`Lưu lần ${lan}: ${kq.loai}${kq.thongBao ? ` — "${kq.thongBao.slice(0, 160)}"` : ''}${kq.loiO.length ? `; ô báo lỗi: ${kq.loiO.map((o) => `${o.nhan} (${o.loi})`).join('; ')}` : ''}.`);
    if (kq.loai === 'thanh_cong') { ketQua = 'da_luu'; chiTiet = kq.thongBao; break; }
    if (kq.loai !== 'loi_nhap') { ketQua = kq.loai; chiTiet = kq.loai === 'hop_thoai' ? `hiện hộp thoại "${kq.thongBao.slice(0, 200)}" — em không bấm gì` : kq.loai === 'loi_he_thong' ? `e-QLTA báo "${kq.thongBao.slice(0, 200)}" — chưa rõ đã lưu hay chưa` : kq.thongBao; break; }
    loiCuoi = kq.loiO;
    const sua = await suaLoiNhap(ctx, kq, nhapLieu, params.hoiTelegram !== false);
    if (!sua.length) { ketQua = 'loi_nhap'; chiTiet = `e-QLTA báo lỗi: ${kq.loiO.length ? kq.loiO.map((o) => `${o.nhan}: ${o.loi}`).join('; ') : kq.thongBao}`; break; }
    daSua.push(...sua);
  }
  if (!ketQua) { ketQua = 'loi_nhap'; chiTiet = `đã sửa và thử lưu ${lan} lần vẫn báo lỗi`; }
  // Kẹt (thiếu dữ liệu em không tự điền được): hỏi anh phương án "xử lý tình huống" hướng tới lưu được đơn (Phong dặn 03/12).
  let daHoi = false; let anhNhap: Record<string, string> | undefined;
  if ((ketQua === 'loi_nhap' || ketQua === 'khong_dat_xu_ly' || ketQua === 'nghi_ocr_sai') && params.hoiTelegram !== false && telegramBot.isConfigured() && ctx.settings.hoiTelegramKhiLoiDon) {
    daHoi = true;
    const chon = await hoiTinhHuong(ctx, moTaLuuTam(ma, ketQua, chiTiet, nhapLieu, daSua));
    if (chon === 'het_gio') { ketQua = 'khong_tra_loi'; chiTiet = `anh chưa trả lời sau ${phutCho(ctx)} phút (${chiTiet.slice(0, 160)}); lượt sau em hỏi lại`; }
    if (chon === 'dung') throw new WorkError('nguoi_dung_dung', `Anh chọn dừng cả lượt ở đơn ${ma}.`, undefined, 'needs_human');
    if (chon === 'anh_luu') {
      ketQua = 'anh_tu_luu'; chiTiet = 'anh tự nhập và lưu';
      const ids = new Set([...nhapLieu.conTrong.map((x) => x.id).filter(Boolean) as string[], ...loiCuoi.map((o) => o.id)]);
      anhNhap = {}; for (const id of ids) anhNhap[id] = await docGiaTriAn(page, id);
      ctx.log.info(`Anh tự nhập đơn ${ma}: ${Object.entries(anhNhap).map(([k, v]) => `${k} = "${v}"`).join('; ') || '(không đọc được ô nào)'}.`);
    }
  }

  let tomTat = '';
  if (ketQua === 'da_luu') tomTat = (await page.locator('.htd-buoc__phu').filter({ visible: true }).allInnerTexts().catch(() => [] as string[])).join(' | ').replace(/\s+/g, ' ').trim();
  ghiNhatKyLuuTam(ctx, { urlDonId, maDon: ma, ketQua, chiTiet, lan, daDien: nhapLieu.daDien, conTrong: nhapLieu.conTrong, daSua, tomTat, ...(anhNhap ? { anhNhap } : {}) });
  // Hệ thật 03/12 (đơn 121094): lưu xong thì đơn RỜI tab "Chờ xử lý" → khi về danh sách KHÔNG được chờ thấy lại hàng của đơn này
  // (chỉ chờ bảng tải xong), nếu không sẽ báo "Hết thời gian chờ: quay lại đúng hàng danh sách".
  if ((ketQua === 'da_luu' || ketQua === 'anh_tu_luu') && ctx.vars.openedDon) ctx.vars.openedDon = { ...ctx.vars.openedDon, viaUrl: true };
  const tin = moTaLuuTam(ma, ketQua, chiTiet, nhapLieu, daSua);
  ctx.log[ketQua === 'da_luu' ? 'info' : 'warn'](tin.replace(/\n/g, ' | '), undefined, 'work');
  if (telegramBot.isConfigured() && params.baoTelegram !== false && !(daHoi && ketQua !== 'anh_tu_luu' && ketQua !== 'khong_tra_loi')) {
    try {
      if (ketQua === 'da_luu' || ketQua === 'anh_tu_luu' || ketQua === 'khong_tra_loi') await telegramBot.sendMessage(tin);
      else { const anh = await page.screenshot({ timeout: 10000 }).catch(() => null); if (anh) await telegramBot.sendImage(anh, tin.slice(0, 1000)); else await telegramBot.sendMessage(tin); }
    } catch (e) { ctx.log.warn(`Không gửi được Telegram: ${(e as Error).message}`, undefined, 'system'); }
  }
  if (ketQua === 'khong_ro' || ketQua === 'loi_he_thong' || ketQua === 'hop_thoai') {
    throw new WorkError('write_uncertain', `Đơn ${ma}: ${chiTiet}. Đã dừng cả lượt để anh kiểm tra (không bấm Lưu lại).`, { ketQua }, 'needs_human');
  }
  return { message: ketQua === 'da_luu' ? `Đã lưu tạm đơn ${ma}.` : `Chưa lưu đơn ${ma}: ${chiTiet}`, ketQua };
};

/** Hỏi anh cách xử lý một đơn em không lưu được: anh tự nhập (em chờ) · bỏ qua đơn · dừng cả lượt. Gửi kèm ảnh trang đơn. */
const phutCho = (ctx: RunContext) => Math.round(ctx.settings.hoiTelegramChoMs / 60000 * 10) / 10;

async function hoiTinhHuong(ctx: RunContext, tomTat: string): Promise<'anh_luu' | 'bo_qua' | 'dung' | 'het_gio'> {
  await guiDonChoAnhMotLan(ctx, maDon(ctx));
  const anh = await ctx.page.screenshot({ timeout: 10000 }).catch(() => null);
  const idx = await telegramBot.askChoice(anh, `${tomTat}\n\nAnh chọn cách xử lý:`.slice(0, 1000), ['Anh tự nhập trong cửa sổ Vision', 'Bỏ qua đơn này', 'Dừng cả lượt'], ctx.settings.hoiTelegramChoMs, () => ctx.checkCancel(), { cols: 1 });
  if (idx === null) { ctx.log.warn(`Anh chưa trả lời sau ${phutCho(ctx)} phút: bỏ qua đơn này, làm đơn kế.`, undefined, 'work'); return 'het_gio'; }
  if (idx === 2) return 'dung';
  if (idx !== 0) return 'bo_qua';
  ctx.log.info('Anh chọn tự nhập: em giữ nguyên trang đơn và chờ anh bấm "Đã lưu xong".');
  const xong = await telegramBot.askChoice(null, 'Anh nhập các ô còn thiếu và bấm "Lưu thông tin" trong cửa sổ Vision, rồi bấm nút dưới đây.', ['Đã lưu xong', 'Không lưu, bỏ qua đơn'], ctx.settings.choXuLyThuCongMs, () => ctx.checkCancel(), { cols: 1 });
  return xong === 0 ? 'anh_luu' : 'bo_qua';
}

/**
 * Bỏ khỏi danh sách các đơn Vision ĐÃ XỬ LÝ ở lượt trước (data/luu-tam.jsonl): đã lưu tạm, hoặc không lưu được (thiếu dữ liệu, có đơn trùng…)
 * để lượt sau không mở lại mãi các đơn đó. thuLaiDonLoi=true: chỉ bỏ đơn đã lưu tạm thành công.
 */
export const loc_da_luu_tam: StepFn = async (ctx, params) => {
  const over = String(params.over ?? 'rows');
  const rows = Array.isArray(ctx.vars[over]) ? (ctx.vars[over] as Array<Record<string, unknown>>) : [];
  const daLuu = new Set<string>();
  if (fs.existsSync(files.luuTam)) {
    for (const line of fs.readFileSync(files.luuTam, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { const x = JSON.parse(line); if (x?.urlDonId && (x.ketQua === 'da_luu' || (params.thuLaiDonLoi !== true && x.ketQua !== 'bi_chan' && x.ketQua !== 'khong_tra_loi'))) daLuu.add(String(x.urlDonId)); } catch { /* dòng hỏng: bỏ */ }
    }
  }
  // chiDon: chỉ giữ các đơn được nêu (rowKey/UUID hoặc số hiệu) — dùng khi thử lại đúng vài đơn trên hệ thật.
  const chiDon = Array.isArray(params.chiDon) ? (params.chiDon as unknown[]).map((x) => String(x).trim()).filter(Boolean) : [];
  let con = rows.filter((r) => !daLuu.has(String(r.rowKey ?? '')));
  if (chiDon.length) con = con.filter((r) => chiDon.includes(String(r.rowKey ?? '')) || chiDon.includes(String(r.soHieu ?? '')));
  ctx.vars[over] = con;
  const msg = `Bỏ qua ${rows.length - con.length} đơn${chiDon.length ? ` (chỉ xử lý ${chiDon.length} đơn được chỉ định)` : ` Vision đã xử lý ở lượt trước${params.thuLaiDonLoi === true ? ' (đã lưu tạm)' : ' (đã lưu tạm hoặc không lưu được)'}`}; còn ${con.length} đơn.`;
  ctx.log.info(msg);
  return { message: msg };
};

/**
 * Phong 04/12: hết lượt "Xử lý các đơn đang chờ" → gửi Telegram danh sách chi tiết từng đơn (đã lưu / anh tự lưu / bỏ qua vì chưa trả lời / chưa lưu / lỗi).
 * Lượt dừng giữa chừng thì telegram.ts gửi bản tóm tắt tương tự (banGhiCuaLuot + tomTatLuotLuuTam).
 */
export const bao_cao_luot_luu_tam: StepFn = async (ctx) => {
  const tin = tomTatLuot(ctx);
  ctx.log.info(tin.replace(/\n/g, ' | '));
  if (telegramBot.isConfigured()) {
    try { await telegramBot.sendMessage(tin); telegramBot.markReported(ctx.runId); }
    catch (e) { ctx.log.warn(`Không gửi được danh sách kết quả qua Telegram: ${sanitizeTelegramError((e as Error).message)}`, undefined, 'system'); }
  }
  return { message: tin.split('\n')[0] };
};

function tomTatLuot(ctx: RunContext, dung?: string): string {
  const noiDung = fs.existsSync(files.luuTam) ? fs.readFileSync(files.luuTam, 'utf8') : '';
  const items = Array.isArray(ctx.vars.items) ? (ctx.vars.items as Array<{ index: number; key?: string; status: string; reason?: string }>) : [];
  const rows = Array.isArray(ctx.vars.rows) ? (ctx.vars.rows as Array<{ rowKey?: string; maDon?: string; soHieu?: string }>) : [];
  const ten = (key?: string, i?: number) => { const r = rows.find((x) => x.rowKey && x.rowKey === key) ?? (i !== undefined ? rows[i] : undefined); return String(r?.maDon ?? r?.soHieu ?? String(key ?? '').slice(0, 8)); };
  const loi = items.filter((x) => x.status === 'skipped_error' || x.status === 'skipped').map((x) => ({ maDon: ten(x.key, x.index), lyDo: String(x.reason ?? 'lỗi không rõ').split('\n')[0] }));
  const conLai = items.filter((x) => x.status === 'not_run').length;
  return tomTatLuotLuuTam(banGhiCuaLuot(noiDung, ctx.runId), loi, conLai, dung);
}
