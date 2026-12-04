import type { Locator } from 'playwright';
import { WorkError, type RunContext } from '../engine/types';

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Nút chỉ đặt lại ô tìm kiếm của danh sách (không đụng dữ liệu đơn): được phép dù có chữ "xóa" — phải KHỚP NGUYÊN VĂN.
const SAFE_EXACT = ['xoa bo loc'];
const forbidden = ['luu thong tin', 'luu va tao van ban', 'chon lam don trung', 'huy trung', 'lay thong tin', 'chuyen cho', 'xoa', 'ocr lai', 'tai file', 'tai tai lieu', 'giao viec'];

export async function safeClick(ctx: RunContext, locator: Locator, opts: { allow: string[]; timeout?: number }): Promise<void> {
  const clickOpts = opts.timeout !== undefined ? { timeout: opts.timeout } : undefined;
  if (!ctx.settings.readOnlyGuard) { await locator.click(clickOpts); return; }
  const meta = await locator.evaluate((el) => {
    const hit = el.closest('button,a,[role="button"],.ant-tabs-tab') || el;
    return { text: (hit.textContent || '').trim(), aria: hit.getAttribute('aria-label') || '', title: hit.getAttribute('title') || '', cls: `${(el.closest('.anticon-more,[data-icon="more"]') ? 'anticon-more ' : '')}${hit.className || ''} ${(hit.closest('li') as HTMLElement | null)?.className || ''}`, modal: !!hit.closest('.ant-modal') };
  });
  const label = meta.aria || meta.title || meta.text || 'phần tử không rõ nhãn'; const name = fold(label);
  const allowed = opts.allow.some((x) => { const a = fold(x); return name === a || (a.startsWith('.') && String(meta.cls).includes(a.slice(1))); });
  const blocked = meta.modal || /\bstar\b/.test(String(meta.cls)) || (!SAFE_EXACT.includes(name) && forbidden.some((x) => name.includes(x))) || (name === 'sua' && meta.aria !== 'Sửa đơn');
  if (blocked || !allowed) throw new WorkError('forbidden_click', `Chặn thao tác bấm vào '${label}' vì đang ở chế độ chỉ đọc.`, { label }, 'error');
  await locator.click(clickOpts);
}
