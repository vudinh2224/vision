import fs from 'node:fs';
import path from 'node:path';
import type { StepFn } from '../engine/types';
import { sanitizeTelegramError, telegramBot } from '../telegram';
import { buildDonTelegramText, splitTelegramMessage, type RuntimeSuggestionEntry } from './don_suggest';

/**
 * gui_don_telegram: báo cáo MỘT đơn đang xử lý cho Phong qua Telegram để Phong tự quyết:
 *  1) tin nhắn: số hiệu, gợi ý của bộ luật + căn cứ, tóm tắt đơn liên quan;
 *  2) ảnh chụp khối "Danh sách đơn liên quan" của trang đơn;
 *  3) bản PDF đã tải tạm (nếu có, theo tham số guiPdf).
 * Thao tác ĐỌC + gửi ra Telegram riêng của Phong (Phong đã cho phép gửi dữ liệu thật). Không bấm gì trên e-QLTA.
 * Tham số: { "guiPdf": "luon" | "khi_can_hoi" | "khong" (mặc định "luon"), "chupBang": true }
 */
const MAX_TG_FILE = 49 * 1024 * 1024;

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
  const text = buildDonTelegramText(entry, ctx.vars.lienQuan?.don ?? [], { daOcr: Boolean(ctx.vars.daOcr), coPdf: canGuiPdf });

  if (!telegramBot.isConfigured()) {
    ctx.log.info('Chưa cấu hình Telegram; bỏ qua gửi báo cáo đơn.');
    return { message: 'Chưa cấu hình Telegram.', outcome: 'ok' };
  }
  const chatId = params.chatId ? String(params.chatId) : undefined;
  try {
    for (const chunk of splitTelegramMessage(text, 3500)) await telegramBot.sendMessage(chunk, chatId);

    if (params.chupBang !== false) {
      const shot = await chupBangLienQuan(ctx);
      if (shot) await telegramBot.sendPhoto(shot, `Danh sách đơn liên quan — ${entry.soHieuDon ?? entry.urlDonId.slice(0, 8)}`, chatId);
      else ctx.log.warn('Không chụp được khối "Danh sách đơn liên quan"; chỉ gửi văn bản.', undefined, 'work');
    }
    let soPdf = 0;
    if (canGuiPdf) {
      for (const f of pdfFiles) {
        const size = fs.statSync(f).size;
        if (size > MAX_TG_FILE) {
          await telegramBot.sendMessage(`Tệp PDF ${path.basename(f)} quá lớn để gửi Telegram (${Math.round(size / 1048576)} MB).`, chatId);
          continue;
        }
        const name = `${(entry.soHieuDon ?? entry.urlDonId.slice(0, 8)).replace(/[^\w.-]+/g, '_')}_${path.basename(f)}`;
        await telegramBot.sendDocument(fs.readFileSync(f), name, `PDF đơn ${entry.soHieuDon ?? ''}`.trim(), chatId);
        soPdf++;
      }
    }
    telegramBot.markReported(ctx.runId);
    ctx.log.info(`Đã gửi Telegram: 1 tin, ${soPdf} PDF.`);
    return { outcome: 'ok', message: `Đã gửi Telegram (${soPdf} PDF).` };
  } catch (e) {
    const msg = sanitizeTelegramError((e as Error).message);
    ctx.log.error(`Không gửi được báo cáo đơn qua Telegram: ${msg}`, undefined, 'system');
    return { outcome: 'ok', message: `Lỗi gửi Telegram (${msg}).` };
  }
};

/** Chụp khối chứa tiêu đề "Danh sách đơn liên quan" (bảng antd cùng khối). Trả null nếu không tìm thấy. */
async function chupBangLienQuan(ctx: Parameters<StepFn>[0]): Promise<Buffer | null> {
  // Tiêu đề nằm cùng khối với bảng (không bọc trong cùng .ant-pro-table) → leo lên tổ tiên GẦN NHẤT có chứa bảng.
  // Trang sửa/chi tiết đơn không nằm trong keepalive; chỉ lấy tiêu đề đang HIỆN (trang cũ ẩn có thể còn trong DOM).
  const title = ctx.page
    .locator('.ant-pro-table-list-toolbar-title:visible')
    .filter({ hasText: /Danh sách đơn liên quan/ })
    .first();
  if (!(await title.count())) return null;
  const block = title.locator('xpath=ancestor::div[.//table][1]');
  if (!(await block.count())) return null;
  try {
    await block.scrollIntoViewIfNeeded({ timeout: 5000 });
    return await block.screenshot({ timeout: 15000 });
  } catch (e) {
    ctx.log.warn(`Chụp bảng đơn liên quan lỗi: ${(e as Error).message.split('\n')[0]}`, undefined, 'work');
    return null;
  }
}
