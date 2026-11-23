import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import type { StepFn } from '../engine/types';

export const snapshot: StepFn = async (ctx, params) => {
  if (!ctx.settings.snapshotsEnabled) return { message: 'Snapshot đang tắt trong Cài đặt; bỏ qua.' };
  if (params.whenEmpty && Number(ctx.vars.rowCount ?? -1) !== 0) return { message: 'Danh sách không rỗng; bỏ qua snapshot bất thường.' };
  const label = String(params.label ?? 'trang').replace(/[^\w-]+/g, '-').slice(0, 60) || 'trang';
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  const dir = path.join(dirs.snapshots, ctx.runId, `${stamp}-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  await ctx.page.screenshot({ path: path.join(dir, 'screenshot.png'), fullPage: false, timeout: 8000 });
  const html = await ctx.page.evaluate(() => {
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll('script,noscript,style,svg').forEach((e) => e.remove());
    root.querySelectorAll('[style]').forEach((e) => e.removeAttribute('style'));
    return root.outerHTML;
  });
  fs.writeFileSync(path.join(dir, 'page.html'), html);
  const info = await ctx.page.evaluate(() => ({ title: document.title, url: location.origin + location.pathname, tabs: Array.from(document.querySelectorAll('.keepalive-cache-div.active .ant-tabs-tab')).map((e) => ({ key: e.getAttribute('data-node-key'), text: (e.textContent || '').replace(/\s+/g, ' ').trim() })) }));
  fs.writeFileSync(path.join(dir, 'page-info.json'), JSON.stringify({ ...info, recentNotices: ctx.watcher.recentNotices().map((n) => ({ ...n, text: n.text.slice(0, 120) })), recentNetworkErrors: ctx.watcher.recentNetworkErrors() }, null, 2));
  ctx.log.warn('Snapshot chứa dữ liệu thật, chỉ lưu trên máy này.', { dir }, 'info');
  return { message: `Đã lưu snapshot: ${dir}` };
};
