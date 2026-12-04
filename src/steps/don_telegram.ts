import fs from 'node:fs';
import path from 'node:path';
import type { Locator } from 'playwright';
import { CancelledError, WorkError, type RunContext, type StepFn } from '../engine/types';
import { ghiViDu } from '../llm/doc-don';
import { tamDatKhungNhin } from '../browser';
import { dirs, files } from '../paths';
import { chuanHoaThuTuc } from '../rules/facts';
import { sanitizeTelegramError, telegramBot } from '../telegram';
import { splitTelegramMessage, type RuntimeSuggestionEntry } from './don_suggest';
import { chupTrangThai, congThucRong, docTrangThaiDaLuu, moTaCongThuc, soSanhTrangThai, type CongThuc, type TrangThaiDon } from './don_hoc';
import { dienSanForm, moTaKetQuaDien, type KetQuaDien } from './dien_form';

/**
 * gui_don_telegram: báo cáo MỘT đơn đang xử lý cho Phong qua Telegram để Phong tự quyết. Phong cho phép gửi dữ liệu THẬT
 * (không che). Nội dung: đề xuất + căn cứ; thông tin đơn; người đứng đơn; bản án đề nghị; bản án / kết quả giải quyết /
 * đơn liên quan (từng dòng đầy đủ); ảnh chụp bảng đơn liên quan; PDF tạm. Chỉ ĐỌC trên e-QLTA, không bấm gì.
 * Tham số: { "guiPdf": "luon" | "khi_can_hoi" | "khong" (mặc định "luon"), "chupBang": true }
 *
 * cho_quyet_dinh: hỏi Phong bằng nút Telegram (Duyệt đề xuất / Tôi tự xử lý / Bỏ qua / Dừng) rồi chờ. KHÔNG tự ghi gì lên hệ thống;
 * mọi quyết định được ghi vào data/quyet-dinh.jsonl để sau này đối chiếu với bộ luật.
 */
const MAX_TG_FILE = 49 * 1024 * 1024;

type Rec = Record<string, any>;
const v = (x: unknown): string => (x === null || x === undefined || x === '' ? '—' : String(x));
const ngay = (n: any): string => (n && typeof n === 'object' ? v(n.raw || n.iso) : v(n));

const HUONG_TEN: Record<string, string> = {
  trung: 'ĐƠN TRÙNG', thu_ly_moi: 'THỤ LÝ MỚI', tra_lai: 'TRẢ LẠI ĐƠN', chua_du_dieu_kien: 'CHƯA ĐỦ ĐIỀU KIỆN',
  chuyen_ngoai: 'CHUYỂN RA NGOÀI', luu_theo_doi: 'LƯU THEO DÕI', can_hoi: 'CẦN HỎI (Vision không tự đề xuất)',
};

/** Đọc giá trị thật của khối "Người đứng đơn" trên trang sửa đơn (tên, giới tính, ngày sinh, CCCD, SĐT, địa chỉ). */
async function docNguoiDungDon(ctx: RunContext): Promise<Rec[]> {
  return ctx.page.evaluate(() => {
    const out: Array<Record<string, string>> = [];
    const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value?.trim() ?? '';
    const sel = (id: string) => {
      const el = document.getElementById(id); if (!el) return '';
      const item = el.closest('.ant-select')?.querySelector('.ant-select-selection-item');
      return (item?.getAttribute('title') || item?.textContent || '').trim();
    };
    for (let i = 0; i < 30; i++) {
      const p = `nguoiLienQuan_dsNguoiDungDon_${i}_`;
      const ten = val(`${p}tenDoiTuongLienQuan`) || val(`${p}tenCoQuan`);
      if (!document.getElementById(`${p}tenDoiTuongLienQuan`) && !ten) { if (i > 0) break; else continue; }
      out.push({ ten, tuCach: sel(`${p}loaiConNguoi`), gioiTinh: sel(`${p}gioiTinh`), ngaySinh: val(`${p}ngaySinh`), cccd: val(`${p}soCccd`), sdt: val(`${p}sdt`) });
    }
    return out;
  }).catch(() => []);
}

function factsDong(facts: Rec | undefined): string[] {
  if (!facts) return [];
  const out: string[] = [];
  for (const [k, val] of Object.entries(facts)) {
    if (val === null || val === undefined || val === false) continue;
    const t = typeof val === 'object' ? JSON.stringify(val) : String(val);
    out.push(`• ${k}: ${t.length > 220 ? t.slice(0, 217) + '…' : t}`);
  }
  return out;
}

/** Dựng báo cáo đầy đủ của một đơn thành các đoạn tin (mỗi đoạn một khối nội dung, tự tách nếu dài). */
export async function dungBaoCaoDon(ctx: RunContext, entry: RuntimeSuggestionEntry, opts: { daOcr: boolean; ocrLoi: boolean; coPdf: boolean }): Promise<string[]> {
  const don: Rec = ctx.vars.don ?? {}; const lq: Rec = ctx.vars.lienQuan ?? {};
  const g = entry.goi_y as Rec; const ma = entry.soHieuDon ?? entry.maDon ?? entry.urlDonId.slice(0, 8);
  const blocks: string[] = [];

  // 1. Đề xuất + căn cứ
  const b1 = [`ĐƠN ${ma} — ${v(don.tieuDe?.loaiHinhDon)}`, `ĐỀ XUẤT: ${HUONG_TEN[g.huong] ?? g.huong}`];
  if (g.chi_tiet) b1.push(`Chi tiết: ${g.chi_tiet}`);
  if (g.luat_khop?.length) b1.push(`Luật khớp: ${g.luat_khop.join(', ')}`);
  if (g.ly_do?.length) b1.push(`Lý do: ${g.ly_do.join('; ')}`);
  if (g.canh_bao_hoi?.length) b1.push(`Cờ cần hỏi: ${g.canh_bao_hoi.join(', ')}`);
  if (g.nguoi_can_nhap?.length) b1.push(`Người cần nhập: ${JSON.stringify(g.nguoi_can_nhap)}`);
  const ca = entry.goi_y_ca_luat_nhap as Rec | undefined;
  if (ca && ca.huong !== g.huong) b1.push(`(Tính cả luật nháp: ${HUONG_TEN[ca.huong] ?? ca.huong}; luật ${ca.luat_khop?.join(', ') ?? ''})`);
  b1.push('', 'CĂN CỨ (dữ kiện Vision tính):', ...factsDong(entry.facts_tom_tat as Rec));
  b1.push('', opts.ocrLoi ? '⚠ OCR lỗi — dữ liệu là bản đang hiện trên đơn, chưa được OCR lại.' : opts.daOcr ? 'Đã OCR lại trước khi đọc (chưa lưu gì).' : 'Chưa OCR lại (dữ liệu như đang hiện trên hệ thống).');
  blocks.push(b1.join('\n'));

  // 2. Thông tin đơn
  const tc = don.thongTinChung ?? {};
  const dia = (d: any) => (d && typeof d === 'object' ? Object.values(d).filter(Boolean).join(', ') : v(d));
  const b2 = ['THÔNG TIN ĐƠN',
    `Hình thức nhận: ${v(tc.hinhThucNhan)} · Số hiệu/số đến: ${v(tc.soHieuDon)}`,
    `Ngày tòa nhận: ${ngay(tc.ngayTiepNhan)} · Ngày ghi trên đơn: ${ngay(tc.ngayLamDon)}`,
    `Dấu bưu điện: ${ngay(tc.ngayTheoDauBuuDien)} · Mã bì thư: ${v(tc.maBiThu)}`,
    `Người gửi/đơn vị gửi: ${v(tc.nguoiGuiDon)}`, `Địa chỉ người gửi: ${dia(tc.diaChiBiThu)}`, `Địa chỉ liên lạc: ${dia(tc.diaChiLienLac)}`,
    `Thủ tục giải quyết: ${v(tc.thuTucGiaiQuyet)}`,
    `Đã lưu trên hệ thống: ${v(don.thanhTienTrinh?.tomTatKetQuaDaLuu)}`];
  const xl = don.xuLy ?? {};
  if (xl.noiChuyenDen || xl.trangThaiDon) b2.push(`Khối Xử lý đơn hiện có: ${v(xl.noiChuyenDen)} · ${v(xl.donViChuyenDenNoiBo)} · ${v(xl.trangThaiDon)} · ${v(xl.trangThaiThuLyDon)}`);
  if (don.noiDung?.text) b2.push('', `NỘI DUNG ĐƠN (${don.noiDung.doDai} ký tự${don.noiDung.doDai > 1500 ? ', hiện 1500 đầu' : ''}):`, String(don.noiDung.text).slice(0, 1500));
  blocks.push(b2.join('\n'));

  // 3. Người đứng đơn
  const ng = await docNguoiDungDon(ctx);
  const b3 = [`NGƯỜI ĐỨNG ĐƠN (${ng.length || (don.nguoiDungDon?.length ?? 0)})`];
  if (ng.length) ng.forEach((n, i) => b3.push(`${i + 1}. ${v(n.ten)} · ${v(n.tuCach)} · ${v(n.gioiTinh)} · sinh ${v(n.ngaySinh)} · CCCD ${v(n.cccd)} · SĐT ${v(n.sdt)}`));
  else (don.nguoiDungDon ?? []).forEach((n: Rec, i: number) => b3.push(`${i + 1}. ${v(n.hoTenGoc)} · ${v(n.tuCach)} · CCCD ${n.coCccd ? 'có' : 'không'}${n.daiDienUyQuyenCho ? ` · đại diện ủy quyền cho ${n.daiDienUyQuyenCho}` : ''}`));
  blocks.push(b3.join('\n'));

  // 4. Bản án đề nghị
  const ba = don.banAn ?? don.khieuNai;
  if (ba) {
    const b4 = ['BẢN ÁN / QUYẾT ĐỊNH ĐỀ NGHỊ'];
    b4.push(`Loại: ${v(ba.loaiQdBa ?? ba.loaiBaQd)} · Loại án: ${v(ba.loaiAn)}`);
    b4.push(`Số: ${v(ba.soBanAnQd ?? ba.soQuyetDinh)} · Ngày: ${ngay(ba.ngayBanAnQd ?? ba.ngayQuyetDinh)}`);
    b4.push(`Tòa án: ${v(ba.toaXetXu ?? ba.toaRaQuyetDinh)} · Cấp xét xử: ${v(ba.capXetXu)}`);
    if (ba.coThoiHanKN) b4.push(`Thời hạn kháng nghị: ${v(ba.coThoiHanKN.label)}${ba.coThoiHanKN.heThongGoiYRaw ? ` (hệ thống gợi ý: ${ba.coThoiHanKN.heThongGoiYRaw})` : ''}`);
    if (ba.hanKhangNghiHienThi) b4.push(`Hạn kháng nghị hiển thị: ${v(ba.hanKhangNghiHienThi)}`);
    if (ba.idDonTrung) b4.push(`Hệ thống đang chọn đơn trùng: ${v(ba.thongTinDonTrung) !== '—' ? ba.thongTinDonTrung : ba.idDonTrung}`);
    blocks.push(b4.join('\n'));
  }

  // 5. Bản án liên quan
  const bl: Rec[] = lq.banAn ?? [];
  if (bl.length) blocks.push([`DANH SÁCH BẢN ÁN/QUYẾT ĐỊNH LIÊN QUAN (${bl.length})`, ...bl.map((b, i) => `${i + 1}. ${v(b.loaiBaQd)} · ${v(b.vuAn)} · ${v(b.giaiDoan)} · số ${v(b.soBanAn)} · ngày ${ngay(b.ngayBanAn)} · ${v(b.toaRaBanAn)}${b.deNghiXemXet ? ' · [đang đề nghị xem xét]' : ''}`)].join('\n'));

  // 6. Kết quả giải quyết liên quan
  const kq: Rec[] = lq.ketQuaGiaiQuyet ?? [];
  blocks.push([`KẾT QUẢ GIẢI QUYẾT LIÊN QUAN (${kq.length})`, ...kq.map((k, i) => `${i + 1}. ${v(k.loaiKetQua)} · ${v(k.nguoiDungDon?.goc)} · số ${v(k.soVanBan)} · ngày ${ngay(k.ngayKetQua)} · ${v(k.toaAn)}`)].join('\n'));

  // 7. Đơn liên quan (từng dòng đầy đủ)
  const dl: Rec[] = lq.don ?? [];
  const b7 = [`DANH SÁCH ĐƠN LIÊN QUAN (${dl.length}${lq.truncated ? '+, còn trang sau chưa đọc' : ''})`];
  dl.forEach((d, i) => {
    const nut = d.thaoTac?.dangDuocChonLamTrung ? ` · [ĐANG CHỌN TRÙNG${d.thaoTac.maDonTrung ? ' với ' + d.thaoTac.maDonTrung : ''}]` : '';
    b7.push(`#${i + 1} ${v(d.soHieu)} — ${v(d.tag)}${d.soThuLy ? ` (TL ${d.soThuLy}, ${ngay(d.ngayThuLy)})` : ''}${nut}`,
      `   Người: ${v(d.nguoiDungDon?.goc)}`,
      `   Nhận ${ngay(d.ngayNhan)} · trên đơn ${ngay(d.ngayTrenDon)} · BA/QĐ ${v(d.baQd?.so)} ngày ${ngay(d.baQd?.ngay)} ${v(d.baQd?.toaAn)}`,
      `   Thủ tục: ${v(d.thuTucGiaiQuyet)} · Thẩm phán: ${v(d.thamPhan)} · Chuyển: ${v(d.chuyenDen?.nguyenVan)} (${ngay(d.ngayChuyen)})`,
      `   KQ GQ: ${v(d.ketQuaGiaiQuyetTomTat)} · Người nhập: ${v(d.nguoiNhap)}${d.daTraLai ? ` · ĐÃ TRẢ LẠI${d.lyDoTraLai ? ': ' + d.lyDoTraLai : ''}` : ''}${d.ghiChu ? ` · Ghi chú: ${d.ghiChu}` : ''}`);
  });
  blocks.push(b7.join('\n'));
  blocks.push(opts.coPdf ? 'Kèm theo: ảnh bảng đơn liên quan và bản PDF của đơn.' : 'Kèm theo: ảnh bảng đơn liên quan (không có PDF).');

  const chunks: string[] = [];
  for (const b of blocks) for (const c of splitTelegramMessage(b, 3800)) chunks.push(c);
  return chunks;
}

export const gui_don_telegram: StepFn = async (ctx, params) => {
  const urlDonId = String(ctx.vars.don?.urlDonId ?? ctx.vars.item?.rowKey ?? '');
  const suggestions = Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : [];
  const entry = suggestions.find((x) => x.urlDonId === urlDonId);
  if (!entry) {
    ctx.log.warn('Chưa có gợi ý cho đơn này (thiếu bước goi_y); không gửi Telegram.', undefined, 'work');
    return { outcome: 'khong_co_goi_y', message: 'Chưa có gợi ý để gửi.' };
  }
  const guiPdf = String(params.guiPdf ?? 'luon');
  const pdfFiles: string[] = Array.isArray(ctx.vars.pdfDon?.files) ? (ctx.vars.pdfDon.files as string[]).filter((f) => fs.existsSync(f)) : [];
  const canGuiPdf = pdfFiles.length > 0 && (guiPdf === 'luon' || (guiPdf === 'khi_can_hoi' && entry.goi_y.huong === 'can_hoi'));
  if (!telegramBot.isConfigured()) {
    ctx.log.info('Chưa cấu hình Telegram; bỏ qua gửi báo cáo đơn.');
    return { message: 'Chưa cấu hình Telegram.', outcome: 'ok' };
  }
  const chatId = params.chatId ? String(params.chatId) : undefined;
  try {
    const chunks = await dungBaoCaoDon(ctx, entry, { daOcr: Boolean(ctx.vars.daOcr), ocrLoi: Boolean(ctx.vars.ocrLoi), coPdf: canGuiPdf });
    for (const c of chunks) await telegramBot.sendMessage(c, chatId);

    // Bảng không có đơn nào thì không chụp (ảnh bảng rỗng vừa vô ích vừa quá dẹt, Telegram từ chối — hệ thật 01/12).
    const soDonLq = Array.isArray(ctx.vars.lienQuan?.don) ? ctx.vars.lienQuan.don.length : -1;
    if (params.chupBang !== false && soDonLq !== 0) {
      // Ảnh chỉ là phần phụ: lỗi gửi ảnh KHÔNG được chặn việc gửi PDF và câu hỏi quyết định.
      try {
        const shots = await chupBangLienQuan(ctx);
        if (shots.length) {
          for (let i = 0; i < shots.length; i++) {
            const cach = await telegramBot.sendImage(shots[i], `Danh sách đơn liên quan — ${entry.soHieuDon ?? entry.urlDonId.slice(0, 8)}${shots.length > 1 ? ` (${i + 1}/${shots.length})` : ''}`, chatId);
            if (cach === 'document') ctx.log.info('Ảnh bảng đơn liên quan có kích thước Telegram không nhận dạng ảnh; đã gửi dạng tệp PNG.');
          }
        } else ctx.log.warn('Không chụp được khối "Danh sách đơn liên quan"; đã gửi đủ dữ liệu dạng chữ.', undefined, 'work');
      } catch (e) {
        if (e instanceof CancelledError) throw e;
        ctx.log.warn(`Không gửi được ảnh bảng đơn liên quan (${sanitizeTelegramError((e as Error).message)}); vẫn gửi tiếp PDF. Dữ liệu dạng chữ đã đủ.`, undefined, 'system');
      }
    }
    let soPdf = 0;
    if (canGuiPdf) {
      for (const f of pdfFiles) {
        const size = fs.statSync(f).size;
        if (size > MAX_TG_FILE) {
          await telegramBot.sendMessage(`Tệp PDF ${path.basename(f)} quá lớn để gửi Telegram (${Math.round(size / 1048576)} MB).`, chatId);
          continue;
        }
        const name = `${String(entry.soHieuDon ?? entry.urlDonId.slice(0, 8)).replace(/[^\w.-]+/g, '_')}_${path.basename(f)}`;
        await telegramBot.sendDocument(fs.readFileSync(f), name, `PDF đơn ${entry.soHieuDon ?? ''}`.trim(), chatId);
        soPdf++;
      }
    }
    // Đã gửi file đơn ở báo cáo này → các câu hỏi sau về cùng đơn không gửi lại (guiDonChoAnhMotLan).
    if (soPdf > 0) ((ctx.vars.daGuiFileDon ??= {}) as Record<string, true>)[String(ctx.vars.item?.rowKey ?? entry.urlDonId).replace(/[^a-zA-Z0-9_-]/g, '')] = true;
    telegramBot.markReported(ctx.runId);
    ctx.log.info(`Đã gửi Telegram: ${chunks.length} tin, ${soPdf} PDF.`);
    return { outcome: 'ok', message: `Đã gửi Telegram (${chunks.length} tin, ${soPdf} PDF).` };
  } catch (e) {
    const msg = sanitizeTelegramError((e as Error).message);
    ctx.log.error(`Không gửi được báo cáo đơn qua Telegram: ${msg}`, undefined, 'system');
    return { outcome: 'ok', message: `Lỗi gửi Telegram (${msg}).` };
  }
};

/**
 * Chụp khối "Danh sách đơn liên quan" ĐỦ chiều ngang/dọc: tạm nới khung nhìn và gỡ giới hạn cuộn của các khối cha
 * (bảng antd rộng hơn khung nên bản chụp thường bị cắt), chụp xong khôi phục nguyên trạng.
 * Trả về một hoặc nhiều ảnh (tự chia nếu quá cao). Mảng rỗng nếu không tìm thấy.
 */
async function chupBangLienQuan(ctx: RunContext): Promise<Buffer[]> {
  // Trang sửa/chi tiết đơn không nằm trong keepalive; chỉ lấy tiêu đề đang HIỆN (trang cũ ẩn có thể còn trong DOM).
  const title = ctx.page.locator('.ant-pro-table-list-toolbar-title:visible').filter({ hasText: /Danh sách đơn liên quan/ }).first();
  if (!(await title.count())) return [];
  const block: Locator = title.locator('xpath=ancestor::div[.//table][1]');
  if (!(await block.count())) return [];
  const vp = ctx.page.viewportSize();
  let restore: string | null = null;
  let traKhung: (() => Promise<void>) | null = null;
  try {
    traKhung = await tamDatKhungNhin(ctx.page, 2400, Math.max(vp?.height ?? 900, 1600));
    await ctx.sleep(700); // cho giao diện bố trí lại
    restore = await block.evaluate((el) => {
      const saved: Array<[HTMLElement, string]> = [];
      let n: HTMLElement | null = el as HTMLElement;
      for (let i = 0; n && i < 14; i++, n = n.parentElement) {
        saved.push([n, n.getAttribute('style') ?? '']);
        const cs = getComputedStyle(n);
        if (/(auto|scroll|hidden)/.test(cs.overflow + cs.overflowX + cs.overflowY)) { n.style.overflow = 'visible'; n.style.maxHeight = 'none'; }
        if (n.classList.contains('ant-table-content') || n.classList.contains('ant-table-body')) { n.style.overflow = 'visible'; }
      }
      (window as any).__visionRestore = saved;
      return 'ok';
    });
    await block.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    const box = await block.boundingBox();
    if (!box) return [];
    // Chia ảnh theo chiều cao ≤ 1800px để Telegram không nén chữ nhỏ
    const out: Buffer[] = [];
    const H = 1800; const full = await block.screenshot({ timeout: 20000 });
    if (box.height <= H) return [full];
    for (let y = 0; y < box.height; y += H) {
      out.push(await ctx.page.screenshot({ timeout: 20000, fullPage: true, clip: { x: box.x, y: box.y + y + (await ctx.page.evaluate(() => window.scrollY)), width: box.width, height: Math.min(H, box.height - y) } }));
    }
    return out;
  } catch (e) {
    ctx.log.warn(`Chụp bảng đơn liên quan lỗi: ${(e as Error).message.split('\n')[0]}`, undefined, 'work');
    return [];
  } finally {
    if (restore) await ctx.page.evaluate(() => { for (const [el, st] of ((window as any).__visionRestore ?? []) as Array<[HTMLElement, string]>) { if (st) el.setAttribute('style', st); else el.removeAttribute('style'); } (window as any).__visionRestore = undefined; }).catch(() => undefined);
    if (traKhung) await traKhung();
  }
}

/* ───────────────────────── Quyết định của người dùng ───────────────────────── */

function ghiQuyetDinh(ctx: RunContext, entry: RuntimeSuggestionEntry | undefined, quyetDinh: string, ghiChu?: string, them: Rec = {}): void {
  try {
    fs.mkdirSync(dirs.data, { recursive: true });
    fs.appendFileSync(path.join(dirs.data, 'quyet-dinh.jsonl'), JSON.stringify({
      t: new Date().toISOString(), runId: ctx.runId, urlDonId: entry?.urlDonId ?? ctx.vars.don?.urlDonId ?? null,
      maDon: entry?.soHieuDon ?? entry?.maDon ?? null, deXuat: entry?.goi_y?.huong ?? null, luatKhop: entry?.goi_y?.luat_khop ?? [], quyetDinh, ghiChu: ghiChu ?? null, ...them,
    }) + '\n');
  } catch (e) { ctx.log.warn(`Không ghi được quyet-dinh.jsonl: ${(e as Error).message}`, undefined, 'system'); }
}

/** Đọc thanh tóm tắt kết quả đã lưu (.htd-buoc__phu) để biết Phong vừa lưu gì (chỉ đọc). */
async function docTomTatDaLuu(ctx: RunContext): Promise<string> {
  return ctx.page.evaluate(() => Array.from(document.querySelectorAll('.htd-buoc__phu')).map((e) => (e.textContent || '').trim()).filter(Boolean).join(' | ')).catch(() => '');
}

/** Các hướng xử lý (vòng A), theo thứ tự hiện nút. */
export const HUONG_NUT: Array<{ huong: string; nhan: string }> = [
  { huong: 'trung', nhan: 'Trùng' }, { huong: 'thu_ly_moi', nhan: 'Thụ lý mới' }, { huong: 'tra_lai', nhan: 'Trả lại' },
  { huong: 'chua_du_dieu_kien', nhan: 'Chưa đủ điều kiện' }, { huong: 'chuyen_ngoai', nhan: 'Chuyển ngoài' }, { huong: 'luu_theo_doi', nhan: 'Lưu theo dõi' },
];
/** Hướng đã có bước nhập tự động (giai đoạn 2+). Giai đoạn 1: chưa có hướng nào → Phong tự nhập, Vision học. */
const HUONG_DA_BIET_NHAP = new Set<string>();

/**
 * Hỏi Phong quyết định cho đơn hiện tại (vòng A) rồi chờ. GIAI ĐOẠN 1: Vision KHÔNG tự ghi gì lên hệ thống.
 *  - Nút hướng (Trùng / Thụ lý mới / Trả lại / Chưa đủ điều kiện / Chuyển ngoài / Lưu theo dõi; nút trùng đề xuất có ✅).
 *    Chọn khác đề xuất (hoặc Vision "cần hỏi") → hỏi lý do (nút nhanh hoặc gõ chữ) để làm dữ liệu học.
 *    Hướng Vision chưa biết cách nhập → Phong tự nhập + lưu trong cửa sổ của Vision, bấm "Xong".
 *  - "Tôi tự xử lý" → như trên nhưng không nói trước hướng.
 *  - Sau "Xong": Vision đọc lại đơn (thẻ mới, chỉ đọc), so với lúc trước để ghi "công thức" nhập vào data/quyet-dinh.jsonl.
 *  - "Bỏ qua" → sang đơn kế. "Dừng" → dừng cả lượt. Không trả lời → DỪNG (không chạy một mạch).
 * Tham số: { "choXongMs": thời gian tối đa chờ Phong xử lý (mặc định Cài đặt choXuLyThuCongMs) }
 */
/**
 * Học cho LLM: thủ tục (và số bản án) Phong ĐÃ LƯU cho đơn này = nhãn đúng cho nội dung đơn → ghi data/llm-vi-du.jsonl (chỉ trên máy này).
 * Lần sau LLM được xem vài ví dụ gần nhất ngay trong lời nhắc nên đọc đúng hơn theo cách Phong làm.
 */
function hocViDuLlm(ctx: RunContext, sau: TrangThaiDon, ma: string): void {
  const noiDung = ctx.vars.don?.noiDung?.text;
  if (typeof noiDung !== 'string' || !noiDung.trim()) return;
  const thuTuc = chuanHoaThuTuc(sau.oForm['thongTinBanAn_thuTucGiaiQuyet']);
  const nhan = thuTuc === 'giam_doc_tham' ? 'giam_doc_tham' : thuTuc === 'tai_tham' ? 'tai_tham' : thuTuc === 'ket_hop' ? 'ca_hai' : null;
  if (!nhan) return; // chưa xác định / để trống (vd lưu theo dõi): không phải nhãn thủ tục
  try {
    const moi = ghiViDu(files.llmViDu, { noiDung, thu_tuc: nhan, so_ban_an: sau.oForm['thongTinBanAn_soBanAnQd'] || null, nguon: `đơn ${ma} (Phong lưu)` });
    if (moi) ctx.log.info(`Đơn ${ma}: đã ghi ví dụ học cho LLM (thủ tục ${nhan}).`);
    const llmDoan = ctx.vars.don?.llm?.thu_tuc;
    if (llmDoan && llmDoan !== 'khong_ro' && llmDoan !== nhan) ctx.log.warn(`Đơn ${ma}: LLM đọc thủ tục "${llmDoan}" nhưng anh lưu "${nhan}" — đã ghi làm ví dụ để LLM học.`, undefined, 'work');
  } catch (e) { ctx.log.warn(`Không ghi được ví dụ học cho LLM: ${(e as Error).message}`, undefined, 'system'); }
}

export const cho_quyet_dinh: StepFn = async (ctx, params) => {
  const urlDonId = String(ctx.vars.don?.urlDonId ?? ctx.vars.item?.rowKey ?? '');
  const entry = (Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : []).find((x) => x.urlDonId === urlDonId);
  if (!telegramBot.isConfigured()) {
    ctx.log.warn('Chưa cấu hình Telegram nên không hỏi được quyết định; bỏ qua bước chờ.', undefined, 'work');
    return { outcome: 'ok', message: 'Không có Telegram: không chờ quyết định.' };
  }
  const deXuat = entry?.goi_y?.huong;
  const ma = entry?.soHieuDon ?? entry?.maDon ?? urlDonId.slice(0, 8);
  const coDeXuat = Boolean(deXuat && deXuat !== 'can_hoi');
  const options = [...HUONG_NUT.map((h) => (h.huong === deXuat ? `✅ ${h.nhan}` : h.nhan)), 'Tôi tự xử lý', 'Bỏ qua đơn này', 'Dừng cả lượt'];
  const iTuXuLy = HUONG_NUT.length; const iBoQua = iTuXuLy + 1;
  const askMs = Number(ctx.settings.hoiTelegramChoMs);
  // Nguyên tắc: bước này LÀ chỗ chờ người. Không hỏi được / hết hạn thì DỪNG để người can thiệp, KHÔNG được chạy tiếp sang đơn kế.
  if (!Number.isFinite(askMs) || askMs < 1000) throw new WorkError('ask_timeout_invalid', `Thời gian chờ trả lời Telegram không hợp lệ (${String(ctx.settings.hoiTelegramChoMs)}). Kiểm tra hoiTelegramChoMs trong Cài đặt.`, undefined, 'needs_human');
  if (!telegramBot.getStatus().running) throw new WorkError('telegram_not_running', 'Telegram Bot không chạy nên không hỏi được quyết định (xem nhật ký lỗi kết nối Telegram). Đã dừng để anh xử lý, không tự chạy tiếp.', undefined, 'needs_human');

  // Trạng thái TRƯỚC khi Phong thao tác (để học công thức). Lỗi đọc chỉ cảnh báo, không chặn quyết định.
  let truoc: TrangThaiDon | null = null;
  try { truoc = await chupTrangThai(ctx.page); } catch (e) { ctx.log.warn(`Không đọc được trạng thái đơn trước khi anh xử lý: ${(e as Error).message.split('\n')[0]}`, undefined, 'work'); }

  ctx.log.warn(`Đơn ${ma}: đã gửi báo cáo, đang chờ bạn quyết định qua Telegram (chờ tối đa ${Math.round(askMs / 60000)} phút).`, undefined, 'work');
  const hoi = async (text: string, opts: string[], ms: number, cols = 1): Promise<number | null> => {
    try { return await telegramBot.askChoice(null, text, opts, ms, () => ctx.checkCancel(), { cols }); }
    catch (e) {
      if (e instanceof CancelledError) throw e;
      throw new WorkError('telegram_ask_failed', `Không gửi được câu hỏi qua Telegram: ${sanitizeTelegramError((e as Error).message)}. Đã dừng để anh xử lý, không tự chạy tiếp.`, undefined, 'needs_human');
    }
  };
  const t0 = Date.now();
  const idx = await hoi(`Đơn ${ma}: Vision đề xuất ${coDeXuat ? HUONG_TEN[deXuat as string] ?? deXuat : 'CẦN HỎI (chưa tự đề xuất)'}.\nAnh chọn hướng xử lý${coDeXuat ? ' (nút ✅ = đồng ý đề xuất)' : ''}:`, options, askMs, 2);
  if (idx === null) {
    ghiQuyetDinh(ctx, entry, 'het_han', `đã chờ ${Math.round((Date.now() - t0) / 1000)} giây`);
    throw new WorkError('het_han_cho_quyet_dinh', `Đơn ${ma}: chưa nhận được quyết định của anh (đã chờ ${Math.round((Date.now() - t0) / 1000)} giây). Đã dừng, đơn này CHƯA xử lý; chạy lại M2d khi anh sẵn sàng.`, undefined, 'needs_human');
  }
  if (idx === iBoQua + 1) { ghiQuyetDinh(ctx, entry, 'dung'); throw new WorkError('nguoi_dung_dung', 'Bạn chọn dừng cả lượt.', undefined, 'needs_human'); }
  if (idx === iBoQua) { ghiQuyetDinh(ctx, entry, 'bo_qua'); ctx.log.info(`Đơn ${ma}: bạn chọn bỏ qua.`); return { outcome: 'ok', message: 'Người dùng chọn bỏ qua đơn.' }; }

  const huongChon = idx < iTuXuLy ? HUONG_NUT[idx].huong : null;
  const lech = Boolean(huongChon && coDeXuat && huongChon !== deXuat);
  const loai = huongChon ? (huongChon === deXuat ? 'duyet' : 'chon_huong') : 'tu_xu_ly';
  // KHÔNG hỏi "Vì sao/Căn cứ nào?" sau khi Phong chọn (phản hồi 02/12: hỏi thừa, đáp án không khớp). Dữ liệu học lấy từ chính cách
  // Phong nhập (công thức đọc lại sau khi lưu) + thủ tục/bản án Phong lưu (ví dụ cho LLM), không bắt Phong giải thích.
  ghiQuyetDinh(ctx, entry, loai, undefined, { huongChon, lech });

  const ten = huongChon ? HUONG_TEN[huongChon] : '';
  // ĐIỀN SẴN (Phong cho phép 03/12): chọn sẵn các ô Vision có căn cứ, KHÔNG lưu; gửi ảnh khối Xử lý đơn để Phong kiểm tra rồi tự bấm Lưu.
  let dien: KetQuaDien | null = null;
  if (huongChon && ctx.settings.choPhepDienForm) {
    try {
      dien = await dienSanForm(ctx, huongChon, entry);
      await telegramBot.sendMessage(moTaKetQuaDien(ma, ten, dien));
      if (dien.anh) {
        try { await telegramBot.sendImage(dien.anh, `Khối "Xử lý đơn" — đơn ${ma} (chưa lưu)`); }
        catch (e) { if (e instanceof CancelledError) throw e; ctx.log.warn(`Không gửi được ảnh khối Xử lý đơn: ${sanitizeTelegramError((e as Error).message)}`, undefined, 'system'); }
      }
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      const msg = e instanceof WorkError ? e.message : (e as Error).message.split('\n')[0];
      ctx.log.warn(`Đơn ${ma}: không điền sẵn được (${msg}); anh tự nhập như trước.`, undefined, 'work');
      await telegramBot.sendMessage(`Đơn ${ma}: em không điền sẵn được (${msg}). Anh tự nhập giúp.`).catch(() => undefined);
    }
  }
  const coDien = Boolean(dien && dien.muc.some((m) => m.ketQua === 'da_dien' || m.ketQua === 'da_dung'));
  const nhac = coDien
    ? `Đơn ${ma}: anh kiểm tra phần em đã điền trong cửa sổ trình duyệt của Vision, nhập thêm nếu cần, bấm "Lưu thông tin" rồi bấm nút bên dưới.`
    : huongChon && !HUONG_DA_BIET_NHAP.has(huongChon)
    ? `Đã ghi nhận: đơn ${ma} → ${ten}. Em chưa biết cách tự nhập hướng này: anh nhập và LƯU giúp trong cửa sổ trình duyệt của Vision (đã mở sẵn đúng đơn), xong bấm nút bên dưới. Em sẽ đọc lại đơn để học cách anh nhập.`
    : `Anh xử lý đơn ${ma} trong cửa sổ trình duyệt của Vision (đã mở sẵn đúng đơn), xong bấm nút bên dưới. Em sẽ đọc lại đơn để học cách anh nhập.`;
  const xongMs = Number(params.choXongMs ?? ctx.settings.choXuLyThuCongMs);
  const idx2 = await hoi(nhac, ['Xong (đã lưu), sang đơn kế', 'Không lưu gì, sang đơn kế', 'Dừng cả lượt'], xongMs);
  if (idx2 === 2) throw new WorkError('nguoi_dung_dung', 'Bạn chọn dừng cả lượt.', undefined, 'needs_human');
  if (idx2 === null) { ghiQuyetDinh(ctx, entry, 'het_han_cho_xong', undefined, { huongChon }); throw new WorkError('het_han_cho_xong', `Đơn ${ma}: hết thời gian chờ anh báo xử lý xong. Đã dừng (không sang đơn kế); kiểm tra lại đơn này.`, undefined, 'needs_human'); }
  const dienSan = dien ? dien.muc.map((m) => ({ id: m.id, giaTri: m.giaTri, ketQua: m.ketQua, truoc: m.truoc })) : undefined;
  if (idx2 === 1) { ghiQuyetDinh(ctx, entry, `${loai}_khong_luu`, undefined, { huongChon, dienSan }); ctx.log.info(`Đơn ${ma}: anh báo không lưu gì.`); return { outcome: 'ok', message: 'Người dùng không lưu.' }; }

  // Vòng F (chỉ đọc): đọc lại đơn đã lưu ở thẻ mới, so với trước → công thức.
  const tomTat = await docTomTatDaLuu(ctx);
  let congThuc: CongThuc | null = null; let loiDoc = '';
  if (truoc && urlDonId) {
    try {
      const sau = await docTrangThaiDaLuu(ctx, urlDonId);
      congThuc = soSanhTrangThai(truoc, sau);
      hocViDuLlm(ctx, sau, ma);
      // Học từ việc điền sẵn: ô nào anh giữ nguyên, ô nào anh sửa trước khi lưu.
      if (dienSan) for (const d of dienSan as Array<Rec>) d.daLuu = sau.oForm[d.id] ?? null;
      const biSua = (dienSan ?? []).filter((d: Rec) => (d.ketQua === 'da_dien' || d.ketQua === 'da_dung') && d.daLuu !== d.giaTri);
      if (biSua.length) ctx.log.warn(`Đơn ${ma}: anh đã sửa ${biSua.length} ô em điền sẵn (${biSua.map((d: Rec) => `${d.id}: "${d.giaTri}" → "${d.daLuu ?? '—'}"`).join('; ')}) — đã ghi để học.`, undefined, 'work');
    }
    catch (e) { if (e instanceof CancelledError) throw e; loiDoc = (e as Error).message.split('\n')[0]; ctx.log.warn(`Không đọc lại được đơn đã lưu để học: ${loiDoc}`, undefined, 'work'); }
  }
  ghiQuyetDinh(ctx, entry, `${loai}_xong`, congThuc?.tomTatSau || tomTat, { huongChon, congThuc, dienSan, loiDoc: loiDoc || undefined });
  const moTa = congThuc ? moTaCongThuc(congThuc) : [];
  const tomTatSau = congThuc?.tomTatSau || tomTat;
  ctx.log.info(`Đơn ${ma}: bạn báo đã xử lý xong. Hệ thống ghi: ${tomTatSau || '(không đọc được thanh tóm tắt)'}; đã ghi ${moTa.length} thay đổi làm dữ liệu học.`);
  const baoLai = [`Đơn ${ma}: hệ thống đang ghi "${tomTatSau || 'không đọc được thanh tóm tắt'}".`];
  if (congThuc && congThucRong(congThuc)) baoLai.push('⚠ Em không thấy thay đổi nào so với lúc trước — có thể đơn CHƯA được lưu. Anh kiểm tra lại giúp.');
  else if (moTa.length) baoLai.push('Em ghi nhận cách anh nhập:', ...moTa.slice(0, 15));
  baoLai.push('Vision chuyển sang đơn kế.');
  await telegramBot.sendMessage(baoLai.join('\n')).catch((e) => ctx.log.warn(`Không gửi được xác nhận: ${sanitizeTelegramError((e as Error).message)}`, undefined, 'system'));
  return { outcome: 'ok', message: `Xử lý xong (${loai}).` };
};
