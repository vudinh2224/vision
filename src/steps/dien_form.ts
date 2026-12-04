import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright';
import { CancelledError, SessionExpiredError, WorkError, type RunContext, type StepFn } from '../engine/types';
import { dirs } from '../paths';
import { loadParams } from '../rules/loader';
import type { Params } from '../rules/types';
import { chupTrangThai, moTaCongThuc, soSanhTrangThai } from './don_hoc';
import type { RuntimeSuggestionEntry } from './don_suggest';
import { assertSession, pollUntil } from './util';

/**
 * ĐIỀN SẴN FORM (Phong cho phép 03/12: "Cho phép điền sẵn").
 *  - Chỉ CHỌN GIÁ TRỊ trong các ô chọn antd của form sửa đơn theo hướng Phong đã chọn. KHÔNG bấm nút nào của trang
 *    (không Lưu, không "Chọn làm đơn trùng", không "Lấy thông tin"…): chỉ bấm vào khung ô chọn và vào một mục trong danh sách thả xuống.
 *  - Là thao tác GHI vào form (chưa lưu) → mặc định CHẶN, chỉ chạy khi Cài đặt choPhepDienForm = bật.
 *  - Chỉ điền ô Vision có căn cứ (bảng keHoachDien); ô "chỉ khi trống" không ghi đè giá trị đã có.
 *  - Sau khi điền: đọc lại để chắc từng ô đã nhận giá trị, liệt kê ô BẮT BUỘC còn trống, chụp khối "Xử lý đơn" để gửi Phong duyệt.
 *    Phong tự kiểm tra và tự bấm "Lưu thông tin".
 */

export interface MucDien {
  id: string;
  /** Giá trị hiển thị đúng như mục trong danh sách thả xuống của e-QLTA. */
  giaTri: string;
  /** Không ghi đè nếu ô đã có giá trị. */
  chiKhiTrong?: boolean;
  /** Căn cứ ngắn gọn để báo Phong. */
  lyDo: string;
}

export interface KetQuaMuc extends MucDien {
  nhan: string;
  truoc: string;
  sau: string;
  ketQua: 'da_dien' | 'da_dung' | 'bo_qua_co_gia_tri' | 'khong_co_o' | 'bi_khoa' | 'loi';
  loi?: string;
}

export interface KetQuaDien {
  huong: string;
  muc: KetQuaMuc[];
  ghiChu: string[];
  batBuocTrong: string[];
  thayDoi: string[];
  anh: Buffer | null;
}

const foldKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Tra đơn vị nhận nội bộ theo nhãn "Loại án" (so khớp bỏ dấu/dấu câu). Chuỗi rỗng = chưa có ca thật xác nhận → không điền. */
export function donViTheoLoaiAn(params: Params, loaiAn: string | null | undefined): string | null {
  if (!loaiAn) return null;
  const muc = params.donViTheoLoaiAn?.muc ?? {};
  const k = foldKey(loaiAn);
  for (const [ten, dv] of Object.entries(muc)) if (foldKey(ten) === k) return dv?.trim() || null;
  return null;
}

/**
 * Kế hoạch điền theo hướng Phong chọn. Hàm thuần (kiểm thử đơn vị được).
 * - Thủ tục "Giám đốc thẩm": chỉ khi ô đang trống VÀ bộ luật đã gắn cờ thu_tuc_vision_doan (đơn không có dấu hiệu tái thẩm/VKS…).
 * - Thụ lý mới: Nội bộ · đơn vị theo loại án · Đơn đủ điều kiện · Thụ lý mới (đúng bộ giá trị trên 40 đơn thụ lý mới Phong đã lưu).
 * - Các hướng khác: chưa có công thức nhập đã xác minh → chỉ thủ tục, phần Xử lý đơn để Phong nhập.
 */
export function keHoachDien(huong: string, info: { thuTucDoan: boolean; thuTucHienTai: string; loaiAn: string | null; params: Params }): { muc: MucDien[]; ghiChu: string[] } {
  const muc: MucDien[] = []; const ghiChu: string[] = [];
  const canThuTuc = ['thu_ly_moi', 'trung', 'tra_lai', 'chua_du_dieu_kien'].includes(huong);
  if (canThuTuc && !info.thuTucHienTai.trim()) {
    if (info.thuTucDoan) muc.push({ id: 'thongTinBanAn_thuTucGiaiQuyet', giaTri: 'Giám đốc thẩm', chiKhiTrong: true, lyDo: 'đơn chưa ghi thủ tục, nội dung không có dấu hiệu tái thẩm — Vision đoán, anh xác nhận' });
    else ghiChu.push('Ô "Thủ tục giải quyết" đang trống và em không đủ căn cứ để chọn — anh chọn giúp.');
  }
  if (huong === 'thu_ly_moi') {
    muc.push({ id: 'thongTinChuyenDonVO_noiChuyenDen', giaTri: 'Nội bộ', lyDo: 'thụ lý mới' });
    muc.push({ id: 'thongTinChuyenDonVO_trangThaiDon', giaTri: 'Đơn đủ điều kiện', lyDo: 'thụ lý mới' });
    muc.push({ id: 'thongTinChuyenDonVO_trangThaiThuLyDon', giaTri: 'Thụ lý mới', lyDo: 'thụ lý mới' });
    // Đơn vị SAU "Thụ lý mới": hệ thật (03/12) tự điền đơn vị theo loại án khi chọn Thụ lý mới → thường đã đúng sẵn, Vision chỉ đối chiếu.
    const dv = donViTheoLoaiAn(info.params, info.loaiAn);
    if (dv) muc.push({ id: 'thongTinChuyenDonVO_maDonViChuyenDenNoiBo', giaTri: dv, lyDo: `theo loại án "${info.loaiAn}" (đơn vị anh thường chọn)` });
    else ghiChu.push(`Chưa có đơn vị nhận cho loại án "${info.loaiAn ?? 'trống'}" — anh kiểm tra "Đơn vị chuyển đến" giúp.`);
  } else if (huong !== 'luu_theo_doi' && huong !== 'chuyen_ngoai') {
    ghiChu.push('Phần "Xử lý đơn" của hướng này em chưa có cách nhập đã kiểm chứng — anh nhập giúp, em học theo.');
  } else {
    ghiChu.push('Hướng này em chưa tự điền ô nào — anh nhập giúp, em học theo.');
  }
  return { muc, ghiChu };
}

/** Khung ô chọn antd chứa input#id, chỉ lấy cái đang HIỆN (trang danh sách ẩn có thể còn trong DOM). */
export function oChon(page: Page, id: string): Locator {
  return page.locator(`#${id}`).locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]').filter({ visible: true }).first();
}

export async function docGiaTriChon(page: Page, id: string): Promise<string | null> {
  return page.evaluate((id) => {
    const els = Array.from(document.querySelectorAll(`[id="${id}"]`)).filter((e) => !e.closest('.keepalive-cache-div') && (e as HTMLElement).getClientRects().length > 0);
    const el = els[0]; if (!el) return null;
    const sel = el.closest('.ant-select'); if (!sel) return (el as HTMLInputElement).value?.trim() ?? '';
    return Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => (x.getAttribute('title') || x.textContent || '').trim()).filter(Boolean).join(' | ');
  }, id);
}

export async function nhanO(page: Page, id: string): Promise<string> {
  return page.evaluate((id) => (document.querySelector(`label[for="${id}"]`)?.getAttribute('title') || document.querySelector(`label[for="${id}"]`)?.textContent || '').trim(), id).catch(() => '') || id.replace(/^\w+?_/, '');
}

const cssStr = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * Chọn một giá trị trong ô chọn antd: bấm khung ô → (ô cho gõ tìm thì gõ) → bấm đúng mục có title = giá trị → đọc lại xác nhận.
 * Không có mục đó → Esc đóng danh sách, báo lỗi kèm các mục đang thấy. Không bấm bất kỳ nút nào khác.
 */
export async function chonAntSelect(ctx: RunContext, id: string, giaTri: string, opts: { choOMs?: number } = {}): Promise<'da_dien' | 'da_dung' | 'khong_co_o' | 'bi_khoa'> {
  const page = ctx.page;
  const coO = await pollUntil(ctx, `ô ${id}`, opts.choOMs ?? 3000, async () => (await oChon(page, id).count()) > 0, { intervalMs: 200 }).catch((e) => { if (e instanceof WorkError && e.code === 'timeout') return false; throw e; });
  if (!coO) return 'khong_co_o';
  const box = oChon(page, id);
  if (await box.evaluate((el) => el.classList.contains('ant-select-disabled'))) return 'bi_khoa';
  if ((await docGiaTriChon(page, id)) === giaTri) return 'da_dung';

  await box.evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => undefined); // tránh thanh đầu trang cố định che ô (hệ thật 03/12: bấm ô Thủ tục bị hết giờ)
  await box.locator('.ant-select-selector').first().click({ timeout: 5000 });
  const dd = page.locator(`.ant-select-dropdown:not(.ant-select-dropdown-hidden):has([id="${id}_list"])`).filter({ visible: true }).first();
  const anyDd = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').filter({ visible: true }).last();
  const dropdown = async (): Promise<Locator | null> => ((await dd.count()) ? dd : (await anyDd.count()) ? anyDd : null);
  const dongVaBao = async (lyDo: string): Promise<never> => {
    const d = await dropdown();
    const thay = d ? await d.locator('.ant-select-item-option').evaluateAll((xs) => xs.map((x) => (x.getAttribute('title') || x.textContent || '').trim()).filter(Boolean).slice(0, 25)).catch(() => [] as string[]) : [];
    await page.keyboard.press('Escape').catch(() => undefined);
    throw new WorkError('dien_form_khong_chon_duoc', `Không chọn được "${giaTri}" cho ô ${id}: ${lyDo}.${thay.length ? ` Các mục đang thấy: ${thay.join(' · ')}` : ''}`, { id, giaTri, thay });
  };

  const daMo = await pollUntil(ctx, `danh sách thả xuống của ô ${id}`, 4000, async () => (await dropdown()) !== null, { intervalMs: 150 }).catch((e) => { if (e instanceof WorkError && e.code === 'timeout') return false; throw e; });
  if (!daMo) return dongVaBao('danh sách thả xuống không mở');
  // Ô cho gõ tìm (vd Đơn vị chuyển đến). Hệ thật 03/12: sau khi gõ, ô tìm của ProForm VẼ LẠI danh sách (mục vừa thấy bị tháo khỏi trang)
  // → tìm trước bằng cách CUỘN danh sách; chỉ gõ khi cuộn hết không thấy, và khi đã gõ thì chờ danh sách ổn định.
  const input = box.locator(`[id="${id}"]`);
  const coTim = !(await input.evaluate((el) => (el as HTMLInputElement).readOnly).catch(() => true));

  /** Danh sách các mục đang vẽ (title), để biết danh sách đã thôi vẽ lại chưa. */
  const dsMuc = async (): Promise<string> => { const d = await dropdown(); return d ? (await d.locator('.ant-select-item-option').evaluateAll((xs) => xs.map((x) => x.getAttribute('title') || x.textContent || '').join('|')).catch(() => '')) : ''; };
  let truocDo = ''; let giongLan = 0;
  const onDinh = async (): Promise<boolean> => {
    const d = await dropdown(); if (!d) return false;
    if (await d.locator('.ant-spin-spinning, .ant-select-item-empty').count()) { giongLan = 0; return false; }
    const ds = await dsMuc(); giongLan = ds && ds === truocDo ? giongLan + 1 : 0; truocDo = ds;
    return giongLan >= 2; // cùng một danh sách qua 3 lần đọc liên tiếp
  };

  const muc = async (): Promise<Locator | null> => {
    const d = await dropdown(); if (!d) return null;
    const theoTitle = d.locator(`.ant-select-item-option[title="${cssStr(giaTri)}"]`);
    if (await theoTitle.count()) return theoTitle.first();
    const theoChu = d.locator('.ant-select-item-option').filter({ has: page.locator('.ant-select-item-option-content', { hasText: new RegExp(`^\\s*${giaTri.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }) });
    if (await theoChu.count()) return theoChu.first();
    // Danh sách ảo dài: cuộn xuống từng khung để mục được vẽ
    await d.locator('.rc-virtual-list-holder').first().evaluate((h) => { h.scrollTop += Math.max(60, h.clientHeight - 20); }).catch(() => undefined);
    return null;
  };
  const hetGio = (e: unknown) => { if (e instanceof WorkError && e.code === 'timeout') return null; throw e; };
  let daGo = false;
  if (coTim && !(await pollUntil(ctx, `mục "${giaTri}" trong ô ${id} (cuộn danh sách)`, 4000, muc, { intervalMs: 200 }).catch(hetGio))) {
    await input.fill(giaTri); daGo = true;
    await pollUntil(ctx, `danh sách của ô ${id} thôi vẽ lại`, 6000, onDinh, { intervalMs: 200 }).catch(hetGio);
  }
  const nhanDung = async () => (await docGiaTriChon(page, id)) === giaTri;
  for (let lan = 1; ; lan++) {
    const opt = await pollUntil(ctx, `mục "${giaTri}" trong ô ${id}`, 5000, muc, { intervalMs: 200 }).catch(hetGio);
    if (!opt) return dongVaBao('không có mục này trong danh sách');
    if (await opt.evaluate((el) => el.classList.contains('ant-select-item-option-disabled')).catch(() => false)) return dongVaBao('mục đang bị khóa');
    // Ô gõ tìm: mục đang được tô sáng (active) đúng là giá trị cần chọn → nhấn Enter (không phụ thuộc vị trí mục trên màn hình).
    const d = await dropdown();
    const active = d ? await d.locator('.ant-select-item-option-active').first().getAttribute('title', { timeout: 500 }).catch(() => null) : null;
    try {
      if (daGo && active === giaTri) await input.press('Enter', { timeout: 2000 });
      else await opt.click({ timeout: 2500 });
    } catch (e) {
      if (e instanceof CancelledError || e instanceof WorkError) throw e;
      // Hệ thật 03/12: Enter/bấm đã chọn được nhưng ô vẽ lại nên lệnh báo lỗi → chờ một chút xem ô đã nhận giá trị chưa.
      if (await pollUntil(ctx, `ô ${id} nhận giá trị`, 1500, nhanDung, { intervalMs: 150 }).catch(hetGio)) break;
      // Mục bị tháo/vẽ lại giữa chừng: tìm lại rồi thử, tối đa 3 lần.
      if (lan >= 3) return dongVaBao(`danh sách liên tục vẽ lại, không bấm được mục (${(e as Error).message.split('\n')[0]})`);
      ctx.log.debug(`Ô ${id}: mục "${giaTri}" bị vẽ lại khi đang bấm, thử lại lần ${lan + 1}.`);
      truocDo = ''; giongLan = 0;
      await pollUntil(ctx, `danh sách của ô ${id} thôi vẽ lại`, 4000, onDinh, { intervalMs: 200 }).catch(hetGio);
      continue;
    }
    break;
  }
  const ok = await pollUntil(ctx, `ô ${id} nhận giá trị "${giaTri}"`, 3000, nhanDung, { intervalMs: 150 }).catch((e) => { if (e instanceof WorkError && e.code === 'timeout') return false; throw e; });
  if (!ok) { await page.keyboard.press('Escape').catch(() => undefined); throw new WorkError('dien_form_khong_nhan', `Đã chọn "${giaTri}" nhưng ô ${id} đang hiện "${(await docGiaTriChon(page, id)) ?? '—'}".`, { id, giaTri }); }
  return 'da_dien';
}

/** Các ô BẮT BUỘC (nhãn có dấu *) đang hiện mà còn trống — để báo Phong trước khi Lưu. */
export async function docOBatBuocTrong(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll('label.ant-form-item-required[for]').forEach((lb) => {
      if (lb.closest('.keepalive-cache-div') || !(lb as HTMLElement).getClientRects().length) return;
      const id = lb.getAttribute('for') || '';
      const el = document.getElementById(id);
      let val = '';
      if (el) {
        const sel = el.closest('.ant-select');
        if (sel) val = Array.from(sel.querySelectorAll('.ant-select-selection-item')).map((x) => (x.textContent || '').trim()).join('');
        else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) val = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? 'x' : '') : el.value.trim();
        else val = el.querySelector('input:checked') ? 'x' : (el.textContent || '').trim();
      }
      if (!val) {
        const m = /^nguoiLienQuan_\w+?_(\d+)_/.exec(id);
        const ten = (lb.getAttribute('title') || lb.textContent || id).trim();
        out.push(m ? `${ten} (người ${Number(m[1]) + 1})` : ten);
      }
    });
    return Array.from(new Set(out));
  }).catch(() => []);
}

/** Chụp khối "Xử lý đơn" (khối collapse chứa ô Nơi chuyển đến) để Phong duyệt trên Telegram. */
export async function chupKhoiXuLyDon(page: Page): Promise<Buffer | null> {
  const k = page.locator('.ant-collapse-item').filter({ has: page.locator('#thongTinChuyenDonVO_noiChuyenDen') }).filter({ visible: true }).last();
  if (!(await k.count())) return null;
  await k.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
  return k.screenshot({ timeout: 15000 }).catch(() => null);
}

/** Điền sẵn form theo hướng đã chọn. KHÔNG lưu. Ném WorkError('dien_form_bi_chan') nếu Cài đặt chưa cho phép. */
export async function dienSanForm(ctx: RunContext, huong: string, entry: RuntimeSuggestionEntry | undefined): Promise<KetQuaDien> {
  if (!ctx.settings.choPhepDienForm) throw new WorkError('dien_form_bi_chan', 'Bước điền sẵn form đang bị chặn (Cài đặt: choPhepDienForm = tắt).', undefined, 'bi_chan');
  if (!/\/quan-ly-don\/them-moi\//.test(ctx.page.url())) throw new WorkError('dien_form_sai_trang', 'Không ở trang sửa đơn; không điền form.', undefined, 'error');
  await assertSession(ctx);
  const page = ctx.page;
  const params = (ctx.vars._rulesBundle?.params as Params | undefined) ?? loadParams();
  const thuTucDoan = Boolean(entry?.goi_y?.canh_bao_hoi?.includes('thu_tuc_vision_doan') || (entry?.facts_tom_tat as Record<string, unknown> | undefined)?.thu_tuc_vision_doan);
  const thuTucHienTai = (await docGiaTriChon(page, 'thongTinBanAn_thuTucGiaiQuyet')) ?? '';
  const loaiAn = (await docGiaTriChon(page, 'thongTinChuyenDonVO_loaiVuAn')) || null;
  const keHoach = keHoachDien(huong, { thuTucDoan, thuTucHienTai, loaiAn, params });

  let truoc = null as Awaited<ReturnType<typeof chupTrangThai>> | null;
  try { truoc = await chupTrangThai(page); } catch (e) { ctx.log.warn(`Không đọc được form trước khi điền: ${(e as Error).message.split('\n')[0]}`, undefined, 'work'); }

  const muc: KetQuaMuc[] = [];
  for (const m of keHoach.muc) {
    ctx.checkCancel();
    const nhan = await nhanO(page, m.id);
    const truocV = (await docGiaTriChon(page, m.id)) ?? '';
    const r: KetQuaMuc = { ...m, nhan, truoc: truocV, sau: truocV, ketQua: 'loi' };
    if (m.chiKhiTrong && truocV.trim()) { r.ketQua = 'bo_qua_co_gia_tri'; muc.push(r); continue; }
    try {
      r.ketQua = await chonAntSelect(ctx, m.id, m.giaTri);
    } catch (e) {
      if (e instanceof CancelledError || e instanceof SessionExpiredError) throw e;
      // Một ô lỗi (kể cả lỗi Playwright bất ngờ) không làm hỏng cả bước: ghi lỗi của ô đó, đóng danh sách, sang ô kế; Telegram báo rõ để anh chọn tay.
      r.loi = e instanceof WorkError ? e.message : `lỗi khi thao tác ô: ${(e as Error).message.split('\n')[0]}`;
      await page.keyboard.press('Escape').catch(() => undefined);
      ctx.log.warn(`Điền sẵn ô ${m.id}: ${r.loi}`, undefined, e instanceof WorkError ? 'work' : 'system');
    }
    r.sau = (await docGiaTriChon(page, m.id)) ?? '';
    if (r.ketQua === 'loi' && r.sau === m.giaTri) { ctx.log.debug(`Ô ${m.id} vẫn nhận đúng "${m.giaTri}" dù thao tác báo lỗi (${r.loi}).`); r.ketQua = 'da_dien'; delete r.loi; }
    muc.push(r);
  }
  // Đọc lại cuối cùng: chọn ô sau có thể làm hệ thống tự đổi ô trước (ô phụ thuộc)
  for (const r of muc) {
    if (r.ketQua === 'loi') {
      // Hệ thống có thể tự điền ô này khi Vision chọn ô khác (vd Đơn vị sau "Thụ lý mới") → đúng giá trị thì coi là đã đúng.
      r.sau = (await docGiaTriChon(page, r.id)) ?? '';
      if (r.sau === r.giaTri) { ctx.log.debug(`Ô ${r.id}: hệ thống đã tự điền đúng "${r.giaTri}".`); r.ketQua = 'da_dung'; delete r.loi; }
      continue;
    }
    if (r.ketQua !== 'da_dien' && r.ketQua !== 'da_dung') continue;
    r.sau = (await docGiaTriChon(page, r.id)) ?? '';
    if (r.sau !== r.giaTri) { r.ketQua = 'loi'; r.loi = `sau khi điền các ô khác, ô này lại thành "${r.sau || '—'}"`; }
  }
  let thayDoi: string[] = [];
  if (truoc) { try { thayDoi = moTaCongThuc(soSanhTrangThai(truoc, await chupTrangThai(page))); } catch (e) { ctx.log.warn(`Không đọc được form sau khi điền để liệt kê thay đổi: ${(e as Error).message.split('\n')[0]}`, undefined, 'work'); } }
  const batBuocTrong = await docOBatBuocTrong(page);
  const anh = await chupKhoiXuLyDon(page);
  if (!anh) ctx.log.warn('Không chụp được khối "Xử lý đơn" (không thấy khối hoặc chụp lỗi); Telegram chỉ có danh sách chữ.', undefined, 'work');
  const soDien = muc.filter((x) => x.ketQua === 'da_dien').length; const soLoi = muc.filter((x) => x.ketQua === 'loi').length;
  ctx.log.info(`Điền sẵn (${huong}): đã điền ${soDien} ô, ${soLoi} ô lỗi; ô bắt buộc còn trống: ${batBuocTrong.length ? batBuocTrong.join(', ') : 'không'}. CHƯA LƯU.`);
  ctx.vars.dienSan = { huong, muc: muc.map(({ id, giaTri, ketQua, truoc: a, sau: b }) => ({ id, giaTri, ketQua, truoc: a, sau: b })), batBuocTrong };
  return { huong, muc, ghiChu: keHoach.ghiChu, batBuocTrong, thayDoi, anh };
}

/** Dựng tin Telegram ngắn gọn về những gì đã điền. */
export function moTaKetQuaDien(ma: string, tenHuong: string, kq: KetQuaDien): string {
  const dong = [`Đơn ${ma} → ${tenHuong}. Em đã điền sẵn (CHƯA LƯU):`];
  const coDien = kq.muc.filter((m) => m.ketQua === 'da_dien' || m.ketQua === 'da_dung');
  for (const m of coDien) dong.push(m.ketQua === 'da_dung' ? `• ${m.nhan}: ${m.sau} (đã đúng sẵn)` : `• ${m.nhan}: ${m.truoc || '(trống)'} → ${m.sau}${m.lyDo && m.lyDo !== kq.huong.replace(/_/g, ' ') ? ` — ${m.lyDo}` : ''}`);
  if (!coDien.length) dong.push('• (không có ô nào)');
  for (const m of kq.muc.filter((x) => x.ketQua === 'loi' || x.ketQua === 'khong_co_o' || x.ketQua === 'bi_khoa')) {
    dong.push(`⚠ ${m.nhan}: ${m.ketQua === 'khong_co_o' ? 'không thấy ô này trên trang' : m.ketQua === 'bi_khoa' ? 'ô đang bị khóa' : m.loi ?? 'không điền được'} — anh chọn "${m.giaTri}" giúp.`);
  }
  for (const g of kq.ghiChu) dong.push(`ℹ ${g}`);
  if (kq.batBuocTrong.length) dong.push(`⚠ Ô bắt buộc còn trống: ${kq.batBuocTrong.join(', ')}.`);
  const tuDong = kq.thayDoi.filter((t) => !kq.muc.some((m) => t.includes(m.id.replace(/^thongTin\w*?_/, ''))));
  if (tuDong.length) dong.push('Hệ thống tự đổi thêm:', ...tuDong.slice(0, 8));
  dong.push('', 'Anh kiểm tra trong cửa sổ Vision, sửa nếu cần rồi tự bấm "Lưu thông tin".');
  return dong.join('\n');
}

/**
 * Step dien_form (GHI vào form, mặc định chặn): điền sẵn theo params.huong hoặc theo đề xuất của bộ luật cho đơn đang mở.
 * Dùng trong quy trình thử/kiểm thử; trong M2d việc điền được gọi từ cho_quyet_dinh sau khi Phong chọn hướng.
 */
export const dien_form: StepFn = async (ctx, params) => {
  const urlDonId = String(ctx.vars.don?.urlDonId ?? ctx.vars.item?.rowKey ?? '');
  const entry = (Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : []).find((x) => x.urlDonId === urlDonId);
  const huong = String(params.huong ?? entry?.goi_y?.huong ?? '');
  if (!huong || huong === 'can_hoi') return { outcome: 'ok', message: 'Chưa có hướng xử lý để điền sẵn.' };
  try {
    const kq = await dienSanForm(ctx, huong, entry);
    if (kq.anh) { try { const dir = path.join(dirs.runs, ctx.runId); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `dien-san-${urlDonId.slice(0, 8) || 'don'}.png`), kq.anh); } catch (e) { ctx.log.warn(`Không lưu được ảnh khối Xử lý đơn: ${(e as Error).message}`, undefined, 'system'); } }
    ctx.log.info(moTaKetQuaDien(String(entry?.soHieuDon ?? ctx.vars.don?.tieuDe?.maDon ?? urlDonId.slice(0, 8)), huong, kq).replace(/\n/g, ' | '));
    const loi = kq.muc.filter((m) => m.ketQua === 'loi').length;
    return { outcome: 'ok', message: `Đã điền sẵn ${kq.muc.filter((m) => m.ketQua === 'da_dien').length} ô (${loi} lỗi), chưa lưu.` };
  } catch (e) {
    if (e instanceof WorkError && e.code === 'dien_form_bi_chan') { ctx.log.warn(e.message, undefined, 'work'); return { outcome: 'bi_chan', message: e.message }; }
    throw e;
  }
};
