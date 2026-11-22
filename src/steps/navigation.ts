import { evalCondition, type Condition } from '../engine/conditions';
import { WorkError, type StepFn } from '../engine/types';
import { assertSession, safeUrl, waitTableReady } from './util';

/** Mở trang danh sách đơn. Nếu bị chuyển sang SSO → SessionExpired → engine tự đăng nhập lại rồi thử lại. */
export const goto_list: StepFn = async (ctx, params) => {
  const path = String(params.path ?? ctx.settings.listPath).replace(/^\/+/, '');
  const url = ctx.appBase + path;
  await ctx.page.goto(url, { waitUntil: 'domcontentloaded' });
  await ctx.page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await assertSession(ctx);
  const { keys, empty } = await waitTableReady(ctx).catch((e) => {
    if (e instanceof WorkError && e.code === 'timeout') {
      throw new WorkError('list_not_found', `Không thấy bảng danh sách đơn tại ${safeUrl(ctx.page.url())}. Có thể địa chỉ/giao diện đã đổi.`, undefined, 'error');
    }
    throw e;
  });
  return { message: `Đã mở danh sách (${empty ? 'trống' : keys.length + ' hàng ở trang đầu'}).` };
};

/**
 * Chọn tab trạng thái bằng giá trị radio của antd:
 * TAT_CA | CHO_XU_LY | LANH_DAO_TRA_LAI (đã thấy trong giao diện thật).
 */
export const select_tab: StepFn = async (ctx, params) => {
  const value = String(params.value ?? '');
  if (!value) throw new WorkError('bad_params', 'select_tab thiếu tham số "value".');
  const label = ctx.page.locator(`label:has(input.ant-radio-input[value="${value}"])`).first();
  if ((await label.count()) === 0) {
    throw new WorkError('tab_not_found', `Không thấy tab có giá trị "${value}" trên trang danh sách.`, undefined, 'error');
  }
  const already = await label.evaluate((el) => el.classList.contains('ant-radio-wrapper-checked'));
  if (!already) {
    await label.click();
    await ctx.sleep(300); // cho ứng dụng kịp bắt đầu tải
  }
  await waitTableReady(ctx);
  return { message: already ? `Tab "${value}" đã được chọn sẵn.` : `Đã chọn tab "${value}".` };
};

export const branch: StepFn = async (ctx, params) => {
  const list = (params.conditions ?? []) as { when: Condition; outcome: string }[];
  for (const c of list) {
    if (evalCondition(c.when, ctx.vars)) {
      ctx.log.debug(`Điều kiện khớp → kết quả "${c.outcome}"`);
      return { outcome: c.outcome };
    }
  }
  return { outcome: String(params.else ?? 'else') };
};

export const log_message: StepFn = async (ctx, params) => {
  const text = String(params.message ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, p: string) => {
    const v = p.split('.').reduce<any>((o, k) => (o == null ? o : o[k]), ctx.vars);
    return v === undefined ? '' : String(v);
  });
  const level = String(params.level ?? 'info');
  if (level === 'warn') ctx.log.warn(text, undefined, 'work');
  else if (level === 'error') ctx.log.error(text, undefined, 'work');
  else ctx.log.info(text);
};

export const set_var: StepFn = async (ctx, params) => {
  const name = String(params.name ?? '');
  if (!name) throw new WorkError('bad_params', 'set_var thiếu "name".');
  ctx.vars[name] = params.value;
};

export const wait: StepFn = async (ctx, params) => {
  const ms = Math.min(Math.max(Number(params.ms ?? 1000), 0), 600000);
  await ctx.sleep(ms);
};
