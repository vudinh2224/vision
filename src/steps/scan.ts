import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { WorkError, type StepFn } from '../engine/types';
import { assertSession } from './util';

const safeId = (value: unknown) => String(value ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
const scanSelector = '[data-vision-scan], .don-pdf-panel, .pdf-scroll-wrapper, [class*="pdf" i], [aria-label*="scan" i]';

/** Lưu bản scan đã hiển thị cục bộ; tuyệt đối không bấm nút tải/OCR hay gửi dữ liệu ra ngoài. */
export const luu_hinh_scan: StepFn = async (ctx) => {
  if (!ctx.settings.readOnlyGuard) throw new WorkError('guard_off', 'Bộ chặn chỉ-đọc đang tắt; từ chối lưu hình bản scan.', undefined, 'error');
  const id = safeId(ctx.vars.item?.rowKey ?? ctx.vars.openedDon?.rowKey ?? ctx.vars.don?.urlDonId);
  if (!id) throw new WorkError('bad_don_id', 'Không xác định được UUID đơn để lưu bản scan.', undefined, 'error');
  await assertSession(ctx);
  const panel = ctx.page.locator(scanSelector).first();
  const panelCount = (await panel.count()) && await panel.isVisible().catch(() => false) ? 1 : 0;
  const panelText = panelCount ? await panel.innerText().catch(() => '') : '';
  if (/không thể tải file|khong the tai file/i.test(panelText)) {
    ctx.log.warn('Khung xem bản scan báo không thể tải file; không lưu được hình scan.', undefined, 'work');
    return { outcome: 'khong_tai_duoc', message: 'Không tải được file bản scan.' };
  }
  if (!panelCount) return { outcome: 'khong_tai_duoc', message: 'Không thấy khung xem bản scan.' };

  const outDir = path.join(dirs.scans, id);
  fs.mkdirSync(outDir, { recursive: true });
  let saved = 0;
  const savedUrls = new Set<string>();
  const saveBytes = (url: string, type: string, body: Buffer) => {
    if (body.length === 0 || body.length > 30 * 1024 * 1024) return false;
    const key = url.split('#')[0];
    if (savedUrls.has(key)) return false;
    savedUrls.add(key);
    const ext = type.includes('pdf') ? 'pdf' : (type.match(/^image\/(png|jpe?g|webp)/)?.[1]?.replace('jpeg', 'jpg') ?? 'png');
    const file = ext === 'pdf' ? 'scan.pdf' : `p${++saved}.${ext}`;
    if (ext === 'pdf') saved += 1;
    fs.writeFileSync(path.join(outDir, file), body);
    return true;
  };
  const onResponse = async (response: import('playwright').Response) => {
    const type = (response.headers()['content-type'] ?? '').toLowerCase();
    if (!type.includes('pdf') && !type.startsWith('image/')) return;
    try {
      const body = await response.body();
      if (saveBytes(response.url(), type, body)) {
        ctx.log.debug(`Đã nhận file scan: ${response.request().method()} ${new URL(response.url()).pathname} | ${response.status()} | ${body.length} byte | ${type}.`);
      }
    } catch { /* response có thể đã bị trình duyệt hủy; sẽ dùng ảnh dự phòng */ }
  };
  ctx.page.on('response', onResponse);
  try {
    // Lấy src đang hiển thị qua chính trang đã đăng nhập; response của fetch cũng được nghe ở trên.
    const sources = await panel.locator('iframe[src], embed[src], object[data], img[src]').evaluateAll((els) =>
      els.map((e) => (e as HTMLIFrameElement).src || (e as HTMLObjectElement).data || (e as HTMLImageElement).src).filter(Boolean),
    ).catch(() => [] as string[]);
    for (const source of [...new Set(sources)].slice(0, 6)) {
      ctx.checkCancel();
      const result = await ctx.page.evaluate(async (url) => {
        const r = await fetch(url, { credentials: 'same-origin' });
        const type = (r.headers.get('content-type') || '').toLowerCase();
        const b = new Uint8Array(await r.arrayBuffer());
        let text = ''; for (const x of b) text += String.fromCharCode(x);
        return { ok: r.ok, status: r.status, type, base64: btoa(text) };
      }, source).catch(() => null);
      if (!result?.ok || (!/pdf|^image\//i.test(result.type))) continue;
      const body = Buffer.from(result.base64, 'base64');
      if (saveBytes(source, result.type, body)) {
        const pathname = (() => { try { return new URL(source, ctx.page.url()).pathname; } catch { return source.slice(0, 40); } })();
        ctx.log.debug(`Đã nhận file scan: GET ${pathname} | ${result.status} | ${body.length} byte | ${result.type}.`);
      }
    }
    if (saved === 0 && !fs.existsSync(path.join(outDir, 'scan.pdf'))) {
      // Dự phòng canvas/iframe khó đọc: chụp tối đa 6 vị trí cuộn của khung hiện tại với deviceScaleFactor = 2.
      const cdp = await ctx.page.context().newCDPSession(ctx.page).catch(() => null);
      try {
        if (cdp) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }).catch(() => undefined);
        }
        for (let pageNo = 1; pageNo <= 6; pageNo++) {
          ctx.checkCancel(); await assertSession(ctx);
          await panel.screenshot({ path: path.join(outDir, `p${pageNo}.png`), scale: 'device' });
          saved++;
          const moved = await panel.evaluate((el) => { const before = el.scrollTop; el.scrollTop += Math.max(1, el.clientHeight); return el.scrollTop !== before; }).catch(() => false);
          if (!moved) break;
        }
      } finally {
        if (cdp) {
          await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);
          await cdp.detach().catch(() => undefined);
        }
      }
      fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ cachLay: 'chup', soTrang: saved, ngayLay: new Date().toISOString() }, null, 2));
      ctx.log.info(`Đã lưu ${saved} ảnh bản scan bằng cách chụp (deviceScaleFactor 2).`);
      return { message: `Đã lưu ${saved} ảnh bản scan bằng cách chụp.` };
    }
    const pages = saved || 1;
    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ cachLay: 'response', soTrang: pages, ngayLay: new Date().toISOString() }, null, 2));
    ctx.log.info(`Đã lưu bản scan qua response (${pages} tệp; chỉ ghi đường dẫn/kích thước, không ghi nội dung).`);
    return { message: `Đã lưu ${pages} tệp bản scan.` };
  } finally {
    ctx.page.off('response', onResponse);
  }
};
