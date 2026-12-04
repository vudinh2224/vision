import fs from 'node:fs';
import path from 'node:path';
import { WorkError, type RunContext, type StepFn } from '../engine/types';
import { dirs } from '../paths';
import { sanitizeTelegramError, telegramBot } from '../telegram';
import { pollUntil, readTabCounters, scope, TAB_LABELS, waitTableReady } from './util';

async function readPaginationTotal(ctx: RunContext): Promise<number | null> {
  const sc = await scope(ctx);
  const pgText = await sc.locator('.ant-pagination-total-text').first().innerText({ timeout: 300 }).catch(() => '');
  const m1 = /tổng\s+(\d+)/i.exec(pgText) ?? /(\d+)/.exec(pgText);
  if (m1) return Number(m1[1]);

  // Nhiều màn hình e-QLTA hiển thị dạng "Hiển thị 1-30 trong tổng 35 bản ghi - 35 số đơn" ngay cạnh phân trang.
  const bodyTotal = await sc.evaluate(() => {
    const txt = ((document.querySelector('.keepalive-cache-div.active') as HTMLElement | null)?.innerText ?? document.body?.innerText ?? '').replace(/\s+/g, ' ');
    const m = /trong\s+tổng\s+(\d+)\s+bản\s+ghi/i.exec(txt) ?? /(\d+)\s+số\s+đơn/i.exec(txt);
    return m ? Number(m[1]) : null;
  }).catch(() => null);
  return typeof bodyTotal === 'number' && Number.isFinite(bodyTotal) ? bodyTotal : null;
}

/** Đọc số lượng mục của tab đang mở (từ bộ đếm tab, phân trang hoặc số hàng hiện có). Chỉ đọc. */
export const read_tab_count: StepFn = async (ctx, params) => {
  const tab = String(params.tab ?? 'cho-xu-ly');
  const label = params.label ? String(params.label) : TAB_LABELS[tab] ?? tab;
  const varName = String(params.varName ?? 'count');

  const { empty, counter } = await waitTableReady(ctx, { tabKey: tab, tabLabel: label });

  const tryRead = async (): Promise<number | null> => {
    const counters = await readTabCounters(ctx, { [tab]: label });
    ctx.vars.counters = counters;
    if (typeof counters[tab] === 'number') return counters[tab];
    const pg = await readPaginationTotal(ctx);
    if (typeof pg === 'number') return pg;
    return null;
  };

  let count: number | null = typeof counter === 'number' ? counter : await tryRead();
  if (count === null) {
    count = await pollUntil(ctx, `số lượng tab "${label}"`, Math.min(ctx.settings.counterWaitMs, 6000), tryRead).catch(() => null);
  }
  if (count === null) {
    const sc = await scope(ctx);
    if (empty) count = 0;
    else {
      const hasNext = (await sc.locator('li.ant-pagination-next:not(.ant-pagination-disabled)').count()) > 0;
      if (!hasNext) count = await sc.locator('tr.ant-table-row[data-row-key]').count();
    }
  }

  if (count === null) {
    throw new WorkError('count_unavailable', `Không đọc được số lượng ở tab "${label}".`, { tab, label, counters: ctx.vars.counters }, 'error');
  }
  ctx.vars[varName] = count;
  ctx.vars.lastCount = count;
  ctx.vars.counter = count;
  return { message: `Số lượng "${label}": ${count}.` };
};

/** Chụp ảnh màn hình và gửi số lượng về Telegram Bot đã cấu hình. Chỉ đọc. */
export const telegram_report: StepFn = async (ctx, params) => {
  const title = String(params.title ?? 'Báo cáo');
  const unit = String(params.unit ?? 'mục');
  const countVar = String(params.countVar ?? 'lastCount');
  const count = ctx.vars[countVar] ?? ctx.vars.lastCount ?? ctx.vars.rowCount ?? ctx.vars.counter;
  const caption = count !== undefined && count !== null ? `${title}: ${count} ${unit}` : `${title}: chưa rõ số lượng`;

  const withShot = params.screenshot !== false;
  let shotBuf: Buffer | null = null;
  if (withShot) {
    const runDir = path.join(dirs.runs, ctx.runId);
    fs.mkdirSync(runDir, { recursive: true });
    const safeLabel = String(params.label ?? 'man-hinh').replace(/[^\w-]+/g, '-').slice(0, 40) || 'man-hinh';
    const shotPath = path.join(runDir, `telegram-${safeLabel}.png`);
    try {
      shotBuf = await ctx.page.screenshot({ path: shotPath, fullPage: false, timeout: 10000 });
    } catch (e) {
      ctx.log.warn(`Không chụp được ảnh màn hình: ${(e as Error).message}`, undefined, 'work');
    }
  }

  if (!telegramBot.isConfigured()) {
    ctx.log.info(`Telegram chưa bật hoặc chưa cấu hình → bỏ qua gửi (${caption}).`);
    return { message: `Chưa cấu hình Telegram; kết quả: ${caption}` };
  }

  const chatId = params.chatId ? String(params.chatId) : undefined;
  try {
    if (shotBuf) await telegramBot.sendImage(shotBuf, caption, chatId);
    else await telegramBot.sendMessage(caption, chatId);
    telegramBot.markReported(ctx.runId);
    return { message: `Đã gửi Telegram: ${caption}${shotBuf ? ' (kèm ảnh)' : ''}.` };
  } catch (e) {
    const msg = sanitizeTelegramError((e as Error).message);
    if (params.strict) throw new WorkError('telegram_send_failed', `Không gửi được Telegram: ${msg}`, undefined, 'error');
    ctx.log.error(`Không gửi được báo cáo Telegram: ${msg}`, undefined, 'system');
    return { message: `Lỗi gửi Telegram (${msg}); kết quả cục bộ: ${caption}` };
  }
};
