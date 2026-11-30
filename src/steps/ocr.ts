import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { WorkError, type StepFn } from '../engine/types';
import { assertSession, pollUntil } from './util';

/**
 * Bước liên quan tới bản scan của đơn (T-22).
 *  - tai_pdf_don : bấm nút tải xuống của khung xem tài liệu, lưu PDF tạm vào data/pdf-tam/<uuid>/. Thao tác ĐỌC.
 *  - xoa_pdf_don : xóa PDF tạm sau khi phân tích xong.
 *  - ocr_lai     : bấm "OCR lại" → "Bắt đầu OCR", chờ hệ thống điền form. Làm thay đổi dữ liệu TRÊN FORM (chưa lưu),
 *                  nên khai báo mutates:true và mặc định bị chặn (settings.choPhepOcrLai). KHÔNG BAO GIỜ bấm Lưu.
 * Các bước này tự chọn phần tử theo cấu trúc đã xác minh (không dùng safeClick vì nút tải là nút chỉ có biểu tượng).
 */

const safeId = (value: unknown) => String(value ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
const PANEL = '.don-pdf-panel';
const MAX_PDF_BYTES = 60 * 1024 * 1024;
const TEMP_MAX_AGE_MS = 60 * 60 * 1000;

function donId(ctx: Parameters<StepFn>[0]): string {
  return safeId(ctx.vars.item?.rowKey ?? ctx.vars.openedDon?.rowKey ?? ctx.vars.don?.urlDonId);
}

/** Dọn PDF tạm còn sót từ lượt chạy bị ngắt (quá 1 giờ). */
function purgeStaleTemp(ctx: Parameters<StepFn>[0]): void {
  if (!fs.existsSync(dirs.pdfTam)) return;
  for (const name of fs.readdirSync(dirs.pdfTam)) {
    const full = path.join(dirs.pdfTam, name);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > TEMP_MAX_AGE_MS) fs.rmSync(full, { recursive: true, force: true });
    } catch (err) {
      ctx.log.warn(`Không dọn được thư mục PDF tạm cũ: ${(err as Error).message}`, undefined, 'system');
    }
  }
}

export const tai_pdf_don: StepFn = async (ctx, params) => {
  const id = donId(ctx);
  if (!id) throw new WorkError('bad_don_id', 'Không xác định được UUID đơn để tải PDF.', undefined, 'error');
  await assertSession(ctx);
  purgeStaleTemp(ctx);
  const panel = ctx.page.locator(PANEL).first();
  if (!(await panel.count()) || !(await panel.isVisible().catch(() => false))) {
    return { outcome: 'khong_co_khung', message: 'Không thấy khung tài liệu của đơn.' };
  }
  const panelText = await panel.innerText().catch(() => '');
  if (/không thể tải file/i.test(panelText)) {
    ctx.log.warn('Khung xem tài liệu báo "Không thể tải file"; không tải được PDF.', undefined, 'work');
    return { outcome: 'khong_tai_duoc', message: 'Không tải được file PDF.' };
  }

  const tabs = panel.locator('.dontailieu-tabs .ant-tabs-tab');
  const tabCount = await tabs.count().catch(() => 0);
  const maxTep = Math.max(1, Math.min(Number(params.maxTep ?? 5), 10));
  const soTep = params.tatCa ? Math.max(1, Math.min(tabCount || 1, maxTep)) : 1;

  const outDir = path.join(dirs.pdfTam, id);
  fs.mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  for (let i = 0; i < soTep; i++) {
    ctx.checkCancel();
    if (soTep > 1 && tabCount > 1) {
      await tabs.nth(i).click({ timeout: ctx.settings.stepTimeoutMs }); // chuyển tab tệp: chỉ xem, không thay đổi dữ liệu
    }
    const btn = panel.locator('button:has([aria-label="download"])').first();
    if (!(await btn.count())) {
      if (files.length) break;
      return { outcome: 'khong_co_nut_tai', message: 'Không thấy nút tải tệp đang xem.' };
    }
    let download;
    try {
      [download] = await Promise.all([
        ctx.page.waitForEvent('download', { timeout: Math.min(ctx.settings.stepTimeoutMs, 30000) }),
        btn.click({ timeout: ctx.settings.stepTimeoutMs }),
      ]);
    } catch (err) {
      throw new WorkError('download_failed', `Không tải được PDF của đơn: ${(err as Error).message}`, undefined, 'error');
    }
    const target = path.join(outDir, `tep${i + 1}.pdf`);
    const failure = await download.failure().catch((err) => `không rõ (${(err as Error).message})`);
    if (failure) throw new WorkError('download_failed', `Trình duyệt báo tải PDF thất bại: ${failure}`, undefined, 'error');
    try {
      await download.saveAs(target);
    } catch (err) {
      throw new WorkError('download_failed', `Không lưu được PDF tải về (trang: ${ctx.page.isClosed() ? 'đã đóng' : 'còn mở'}, địa chỉ: ${ctx.page.isClosed() ? '-' : ctx.page.url().split('?')[0]}): ${(err as Error).message}`, undefined, 'error');
    }
    const size = fs.statSync(target).size;
    if (size === 0 || size > MAX_PDF_BYTES) {
      fs.rmSync(target, { force: true });
      throw new WorkError('download_bad_size', `PDF tải về có kích thước bất thường (${size} byte).`, undefined, 'error');
    }
    files.push(target);
    ctx.log.info(`Đã tải PDF tạm #${i + 1} (${Math.round(size / 1024)} KB) vào thư mục tạm cục bộ.`);
  }
  ctx.vars.pdfDon = { dir: outDir, files };
  return { message: `Đã tải ${files.length} tệp PDF tạm.`, files: files.length };
};

export const xoa_pdf_don: StepFn = async (ctx) => {
  const id = donId(ctx);
  const dir = ctx.vars.pdfDon?.dir ?? (id ? path.join(dirs.pdfTam, id) : '');
  if (!dir || !fs.existsSync(dir)) return { message: 'Không có PDF tạm để xóa.' };
  const n = fs.readdirSync(dir).length;
  fs.rmSync(dir, { recursive: true, force: true });
  delete ctx.vars.pdfDon;
  ctx.log.info(`Đã xóa ${n} tệp PDF tạm.`);
  return { message: `Đã xóa ${n} tệp PDF tạm.` };
};

/** Đếm số ô của form đơn đã có giá trị (không đọc/ghi nội dung). */
async function countFilledFields(ctx: Parameters<StepFn>[0]): Promise<number> {
  return ctx.page.evaluate(() => {
    const root = document.querySelector('.ocr-don-left-panel') ?? document.body;
    let n = 0;
    root.querySelectorAll('input[id^="thongTin"], textarea[id^="thongTin"]').forEach((el) => {
      if ((el as HTMLInputElement).value.trim()) n++;
    });
    n += root.querySelectorAll('.ant-select-selection-item').length;
    return n;
  });
}

export const ocr_lai: StepFn = async (ctx, params) => {
  ctx.vars.daOcr = false;
  if (!ctx.settings.choPhepOcrLai) {
    ctx.log.warn('Bước "OCR lại" đang bị chặn (Cài đặt: choPhepOcrLai = tắt). Không bấm gì.', undefined, 'work');
    // batBuoc=false: bỏ qua OCR nhưng vẫn cho đơn đi tiếp (đọc dữ liệu hiện có)
    return params.batBuoc === false ? { outcome: 'ok', message: 'OCR lại bị chặn bởi cài đặt; bỏ qua, dùng dữ liệu hiện có.' } : { outcome: 'bi_chan', message: 'OCR lại bị chặn bởi cài đặt.' };
  }
  await assertSession(ctx);
  if (!/\/quan-ly-don\/them-moi\//.test(ctx.page.url())) {
    return { outcome: 'khong_co_nut', message: 'Không ở trang sửa đơn; không thể OCR lại.' };
  }
  const panel = ctx.page.locator(PANEL).first();
  const btn = panel.locator('button', { hasText: /OCR lại/ }).first();
  if (!(await btn.count()) || !(await btn.isEnabled().catch(() => false))) {
    return { outcome: 'khong_co_nut', message: 'Không có nút "OCR lại" dùng được.' };
  }
  const before = await countFilledFields(ctx);
  await btn.click({ timeout: ctx.settings.stepTimeoutMs });

  const modal = ctx.page.locator('.ant-modal[role="dialog"]').filter({ hasText: /OCR lại · chọn trang/ }).first();
  try {
    await modal.waitFor({ state: 'visible', timeout: ctx.settings.stepTimeoutMs });
  } catch {
    throw new WorkError('ui_changed', 'Không thấy hộp thoại chọn trang OCR sau khi bấm "OCR lại".', undefined, 'error');
  }
  // Hệ thật (ảnh 30/11): hộp thoại hiện "Đang tải tệp…" khá lâu (PDF dài), nút "Bắt đầu OCR" bị VÔ HIỆU cho tới khi tải xong.
  // Phải chờ nút dùng được rồi mới chọn/bấm; hết hạn thì đóng hộp thoại bằng "Hủy" và báo lỗi rõ ràng.
  const startBtn = modal.locator('button', { hasText: /Bắt đầu OCR/ }).first();
  try {
    await pollUntil(ctx, 'hộp thoại OCR tải xong tệp (nút "Bắt đầu OCR" dùng được)', ctx.settings.ocrTimeoutMs, async () => {
      if (!(await modal.isVisible().catch(() => false))) throw new WorkError('ocr_modal_closed', 'Hộp thoại OCR tự đóng khi đang tải tệp.', undefined, 'error');
      const loading = await modal.locator('.ant-spin-spinning').count();
      return loading === 0 && (await startBtn.count()) > 0 && (await startBtn.isEnabled().catch(() => false));
    }, { intervalMs: 500 });
  } catch (e) {
    await modal.locator('button', { hasText: /^\s*Hủy\s*$/ }).first().click({ timeout: 3000 }).catch(() => undefined);
    if (e instanceof WorkError && e.code === 'timeout') {
      throw new WorkError('ocr_modal_not_ready', 'Hộp thoại OCR tải tệp quá lâu, nút "Bắt đầu OCR" vẫn chưa dùng được. Đã bấm Hủy, không OCR.', undefined, 'error');
    }
    throw e;
  }
  // Không chọn trang nào = OCR toàn bộ. Nếu có trang đang chọn thì bỏ chọn.
  const selected = await modal.locator('[role="option"][aria-selected="true"]').count();
  if (selected > 0) await modal.locator('button', { hasText: /^\s*Bỏ chọn\s*$/ }).first().click({ timeout: ctx.settings.stepTimeoutMs });
  const start = modal.locator('button', { hasText: /Bắt đầu OCR/ }).first();
  if (!(await start.count())) throw new WorkError('ui_changed', 'Không thấy nút "Bắt đầu OCR" trong hộp thoại.', undefined, 'error');
  await installToastRecorder(ctx);
  await start.click({ timeout: ctx.settings.stepTimeoutMs });
  ctx.log.info('Đã bấm "Bắt đầu OCR"; chờ hệ thống OCR và điền form (không bấm Lưu).');

  // Hệ thật: hộp thoại đóng NGAY còn OCR chạy nền (có thể vài chục giây với PDF dài). Dấu hiệu duy nhất đáng tin
  // là TOAST: thành công "Đã OCR lại "<tệp>" và điền thông tin vào form"; lỗi = toast lỗi. Toast tự biến mất sau vài giây
  // nên phải bắt bằng MutationObserver (đã cài TRƯỚC khi bấm "Bắt đầu OCR"). KHÔNG kết luận từ số ô thay đổi.
  let ketQua: 'thanh_cong' | 'loi' | null = null; let loiText = '';
  let giaoDienOnDinh = 0;
  await pollUntil(ctx, 'hệ thống OCR xong (toast "Đã OCR lại" hoặc báo lỗi OCR)', ctx.settings.ocrTimeoutMs, async () => {
    const toasts = await ctx.page.evaluate(() => (((window as any).__visionOcrToasts as Array<{ kind: string; text: string }>) ?? [])).catch(() => []);
    if (ketQua === null) {
      for (const t of toasts) {
        if (/Đã OCR lại/i.test(t.text)) { ketQua = 'thanh_cong'; break; }
        if (t.kind === 'error' || /OCR[^.]*(lỗi|thất bại|không thành công|không thể)/i.test(t.text)) {
          if (/phản hồi chậm/i.test(t.text)) continue; // lỗi tạm thời của máy chủ: chưa kết luận, tiếp tục chờ
          ketQua = 'loi'; loiText = t.text; break;
        }
      }
    }
    if (ketQua === 'loi') return true;
    if (ketQua !== 'thanh_cong') return false;
    // Sau toast thành công khung PDF nạp lại (spinner trong tab tài liệu) → chờ yên 2 lượt.
    const busy = await ctx.page.locator('.dontailieu-tabs-container .ant-spin-spinning, .ant-modal .ant-spin-spinning').count();
    giaoDienOnDinh = busy > 0 ? 0 : giaoDienOnDinh + 1;
    return giaoDienOnDinh >= 2;
  }, { intervalMs: 500 });
  if (ketQua === 'loi') {
    throw new WorkError('ocr_failed', `Hệ thống báo OCR không thành công: "${loiText}". Không tự thử lại; cần người xem.`, undefined, 'error');
  }
  const after = await countFilledFields(ctx);
  ctx.log.info(`OCR xong: số ô đã có giá trị ${before} → ${after} (chưa lưu).`);
  ctx.vars.daOcr = true;
  return { message: `OCR xong (ô có giá trị ${before} → ${after}).`, outcome: 'ok' };
};

/** Ghi lại mọi toast antd xuất hiện (loại + nội dung) vào window.__visionOcrToasts để bước chờ đọc được dù toast đã biến mất. */
async function installToastRecorder(ctx: Parameters<StepFn>[0]): Promise<void> {
  await ctx.page.evaluate(() => {
    const w = window as any;
    w.__visionOcrToasts = [];
    w.__visionOcrObs?.disconnect?.();
    const grab = (el: Element) => {
      const n = el.matches?.('.ant-message-notice') ? el : el.querySelector?.('.ant-message-notice');
      if (!n) return;
      const kind = /ant-message-notice-(\w+)/.exec(n.className)?.[1] ?? '';
      w.__visionOcrToasts.push({ kind, text: (n.textContent ?? '').trim().slice(0, 300) });
    };
    document.querySelectorAll('.ant-message-notice').forEach(grab);
    w.__visionOcrObs = new MutationObserver((muts) => { for (const m of muts) m.addedNodes.forEach((x) => { if (x.nodeType === 1) grab(x as Element); }); });
    w.__visionOcrObs.observe(document.body, { childList: true, subtree: true });
  });
}
