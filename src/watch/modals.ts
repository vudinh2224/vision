import fs from 'node:fs';
import path from 'node:path';
import type { RunContext } from '../engine/types';
import { files, ROOT } from '../paths';
import { telegramBot } from '../telegram';

export interface ModalRule { id: string; match: { regex: string; flags?: string }; button: string; note?: string; }
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function loadModalRules(): ModalRule[] {
  const read = (f: string): ModalRule[] => { try { const x = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; } };
  const byId = new Map<string, ModalRule>();
  for (const x of [...read(path.join(ROOT, 'catalog', 'modals.default.json')), ...read(files.modalsUser)]) if (x && x.id) byId.set(x.id, x);
  return [...byId.values()];
}

/**
 * Xử lý hộp thoại bất ngờ. Chỉ bấm đúng nút đã khai báo trong danh mục (không bao giờ đoán).
 * Trả về: 'none' (không có hộp thoại), 'dismissed' (đã đóng), 'unknown' (hộp thoại lạ, KHÔNG bấm gì).
 * Cố ý không đi qua safeClick: safeClick chặn mọi cú bấm trong hộp thoại; ở đây nút được chọn
 * theo danh mục dữ liệu do Phong duyệt.
 */
export async function dismissKnownModals(ctx: RunContext): Promise<'none' | 'dismissed' | 'unknown'> {
  const rules = loadModalRules(); let result: 'none' | 'dismissed' | 'unknown' = 'none';
  for (let round = 0; round < 3; round++) {
    const modal = ctx.page.locator('.ant-modal:visible, .ant-modal-confirm:visible').first();
    if (!(await modal.count())) return result;
    const info = await modal.evaluate((el) => ({ text: (el.textContent || '').replace(/\s+/g, ' ').trim(), buttons: Array.from(el.querySelectorAll('button')).map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean) }));
    const rule = rules.find((r) => { try { return new RegExp(r.match.regex, r.match.flags).test(info.text); } catch { return false; } });
    if (!rule) {
      record(ctx, info, 'chưa có trong danh mục');
      const learned = await askAndLearn(ctx, modal, info);
      if (learned === 'dismissed') { result = 'dismissed'; continue; }
      return 'unknown';
    }
    const btn = modal.locator('button').filter({ hasText: rule.button }).first();
    const labels = info.buttons.filter((b) => fold(b) === fold(rule.button));
    if (labels.length !== 1 || !(await btn.count())) { record(ctx, info, `không tìm thấy đúng một nút "${rule.button}"`); return 'unknown'; }
    ctx.log.warn(`Hộp thoại của hệ thống: "${info.text.slice(0, 120)}" → bấm "${rule.button}" (theo danh mục ${rule.id}).`, undefined, 'system');
    record(ctx, info, `đã bấm "${rule.button}" (${rule.id})`);
    await btn.click();
    await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined);
    result = 'dismissed';
  }
  return result;
}

function record(ctx: RunContext, info: { text: string; buttons: string[] }, action: string): void {
  try { fs.appendFileSync(files.modalsSeen, JSON.stringify({ t: new Date().toISOString(), text: info.text.slice(0, 500), buttons: info.buttons, action }) + '\n'); }
  catch (e) { ctx.log.warn(`Không ghi được modals-seen.jsonl: ${(e as Error).message}`, undefined, 'system'); }
}

const TG_WAIT_MS = Number(process.env.QLTA_MODAL_ASK_MS ?? 30 * 60 * 1000);
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Hộp thoại lạ: chụp ảnh gửi Telegram kèm nút theo các nút của hộp thoại; người dùng chọn thì bấm đúng nút đó và nhớ cho lần sau.
 * Hộp thoại có nhiều nút TRÙNG NHÃN (vd "Chọn bản án" sau OCR: mỗi hàng một nút "Chọn" – hệ thật 02/12): nút được hỏi kèm nội dung
 * hàng của nó, bấm ĐÚNG nút thứ tự đó và KHÔNG học thành quy tắc (lựa chọn phụ thuộc nội dung từng đơn).
 * Có nút đóng (X) thì thêm lựa chọn "Đóng hộp thoại, không chọn gì".
 */
async function askAndLearn(ctx: RunContext, modal: ReturnType<RunContext['page']['locator']>, info: { text: string; buttons: string[] }): Promise<'dismissed' | 'unknown'> {
  if (!telegramBot.isConfigured() || info.buttons.length === 0) return 'unknown';
  const detail = await modal.evaluate((el) => {
    const norm = (s: string | null) => (s || '').replace(/\s+/g, ' ').trim();
    const btns = Array.from(el.querySelectorAll('button')).filter((b) => norm(b.textContent));
    return { rows: btns.map((b) => { const tr = b.closest('tr'); return tr ? Array.from(tr.children).map((td) => norm(td.textContent)).filter((t) => t && t !== norm(b.textContent)).join(' · ') : ''; }), coDong: !!el.querySelector('.ant-modal-close') };
  }).catch(() => ({ rows: [] as string[], coDong: false }));
  const dup = (label: string) => info.buttons.filter((b) => fold(b) === fold(label)).length > 1;
  const nhan = info.buttons.map((b, i) => (dup(b) && detail.rows[i] ? `${b}: ${detail.rows[i]}` : b));
  const options = [...nhan, ...(detail.coDong ? ['Đóng hộp thoại, không chọn gì'] : []), 'Dừng, không bấm gì'];
  const shot = await ctx.page.screenshot({ timeout: 10000 }).catch(() => null);
  ctx.log.warn('Hộp thoại lạ: đã gửi ảnh về Telegram và đang chờ bạn chọn nút cần bấm.', undefined, 'work');
  const idx = await telegramBot.askChoice(shot, `Hộp thoại chưa biết: "${info.text.slice(0, 300)}"
Bấm nút nào?${info.buttons.some(dup) ? '' : ' (Vision sẽ nhớ lựa chọn này cho lần sau)'}`, options, TG_WAIT_MS, () => ctx.checkCancel());
  if (idx === null) { ctx.log.warn('Không nhận được lựa chọn từ Telegram (hết hạn).', undefined, 'work'); return 'unknown'; }
  if (detail.coDong && idx === info.buttons.length) {
    record(ctx, info, 'người dùng chọn đóng hộp thoại (X) qua Telegram, không học');
    ctx.log.warn('Theo lựa chọn của bạn: đóng hộp thoại, không chọn gì.', undefined, 'work');
    await modal.locator('.ant-modal-close').first().click();
    await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined);
    return 'dismissed';
  }
  if (idx >= info.buttons.length) { ctx.log.warn('Bạn chọn dừng: không bấm gì trong hộp thoại.', undefined, 'work'); return 'unknown'; }
  const label = info.buttons[idx];
  if (dup(label)) {
    record(ctx, info, `người dùng chọn nút thứ ${idx + 1} "${nhan[idx].slice(0, 120)}" qua Telegram (nút trùng nhãn, không học)`);
    ctx.log.warn(`Theo lựa chọn của bạn: bấm "${nhan[idx].slice(0, 120)}" (chỉ lần này, không nhớ thành quy tắc).`, undefined, 'work');
    await modal.locator('button').filter({ hasText: /\S/ }).nth(idx).click();
    await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined);
    return 'dismissed';
  }
  const rule: ModalRule = { id: `hoc_${Math.abs(hash(info.text)).toString(36)}`, match: { regex: escapeRe(info.text.slice(0, 80)).replace(/\d+/g, '\\d+') }, button: label, note: 'Học từ lựa chọn của người dùng qua Telegram.' };
  try {
    let cur: ModalRule[] = []; try { const x = JSON.parse(fs.readFileSync(files.modalsUser, 'utf8')); if (Array.isArray(x)) cur = x; } catch { /* chưa có file */ }
    fs.writeFileSync(files.modalsUser, JSON.stringify([...cur.filter((x) => x.id !== rule.id), rule], null, 2));
  } catch (e) { ctx.log.warn(`Không lưu được lựa chọn vào modals.user.json: ${(e as Error).message}`, undefined, 'system'); }
  record(ctx, info, `người dùng chọn "${label}" qua Telegram, đã học (${rule.id})`);
  ctx.log.warn(`Theo lựa chọn của bạn: bấm "${label}" và nhớ cho lần sau (${rule.id}).`, undefined, 'work');
  await modal.locator('button').filter({ hasText: label }).first().click();
  await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => undefined);
  return 'dismissed';
}
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
