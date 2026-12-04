import { actionEffects, actions, statefulActions } from '../steps';
import { assertNotices } from '../steps/util';
import { CircuitBreaker } from './guard';
import { getPath } from './conditions';
import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { telegramBot } from '../telegram';
import { dismissKnownModals } from '../watch/modals';
import {
  CancelledError, SessionExpiredError, WorkError,
  type FlowDef, type RunContext, type StepDef, type StepState, type StepResult,
} from './types';

export interface RunSummary {
  status: 'ok' | 'failed' | 'cancelled' | 'needs_attention';
  error?: string;
  states: Record<string, StepState>;
  stepsRun: number;
}

export interface EngineHooks {
  onState(stepId: string | null, states: Record<string, StepState>): void;
}

const MAX_STEPS = 1000;

export function validateFlow(flow: any): string[] {
  const errs: string[] = [];
  if (!flow || typeof flow !== 'object') return ['Quy trình phải là một đối tượng JSON.'];
  if (typeof flow.id !== 'string' || !flow.id.trim()) errs.push('Thiếu "id".');
  if (typeof flow.name !== 'string' || !flow.name.trim()) errs.push('Thiếu "name".');
  if (!Array.isArray(flow.steps) || flow.steps.length === 0) {
    errs.push('"steps" phải là danh sách có ít nhất 1 bước.');
    return errs;
  }
  const ids = new Set<string>();
  for (const [i, s] of flow.steps.entries()) {
    const at = `Bước #${i + 1}`;
    if (!s || typeof s.id !== 'string' || !s.id) { errs.push(`${at}: thiếu "id".`); continue; }
    if (ids.has(s.id)) errs.push(`${at}: id "${s.id}" bị trùng.`);
    ids.add(s.id);
    if (typeof s.action !== 'string' || !actions[s.action]) {
      errs.push(`${at} (${s.id}): hành động "${s.action}" không tồn tại. Có: ${Object.keys(actions).join(', ')}.`);
    }
  }
  for (const s of flow.steps) {
    if (s?.next && typeof s.next === 'object') {
      for (const [k, t] of Object.entries(s.next)) {
        if (t !== null && !ids.has(t as string)) errs.push(`Bước "${s.id}": đường đi "${k}" trỏ tới "${t}" không tồn tại.`);
      }
    }
  }
  return errs;
}

export async function runFlow(flow: FlowDef, ctx: RunContext, hooks: EngineHooks): Promise<RunSummary> {
  const byId = new Map(flow.steps.map((s) => [s.id, s] as const));
  const states: Record<string, StepState> = Object.fromEntries(flow.steps.map((s) => [s.id, 'pending' as StepState]));
  const order = flow.steps.map((s) => s.id);
  const maxRecoveries = ctx.settings.maxRecoveries;
  let recoveries = 0;
  let stepsRun = 0;
  let current: string | null = flow.steps[0].id;

  const emit = (id: string | null) => hooks.onState(id, { ...states });
  const runLog = ctx.log;

  /** Các bước dựng ngữ cảnh đã chạy thành công (mở danh sách, chọn tab…) để phát lại sau khi đăng nhập lại. */
  const replay: StepDef[] = [];
  const runForeach = async (def: StepDef): Promise<StepResult> => {
    const p = def.params ?? {}; const over = String(p.over ?? ''); const as = String(p.as ?? 'item');
    const source = getPath(ctx.vars, over); if (!Array.isArray(source)) throw new WorkError('bad_params', `foreach cần biến mảng "${over}".`);
    const max = Math.min(source.length, Number(p.max ?? source.length)); const ids: string[] = Array.isArray(p.steps) ? p.steps.map(String) : [];
    const results: Array<{ index: number; key?: string; status: 'ok' | 'skipped' | 'skipped_error' | 'not_run'; reason?: string }> = source.map((item, index) => ({ index, key: p.keyOf ? String(getPath(item, String(p.keyOf)) ?? '') : undefined, status: index < max ? 'not_run' : 'not_run', ...(index >= max ? { reason: 'vượt max' } : {}) }));
    const guard = new CircuitBreaker(ctx.settings.maxConsecutiveItemFailures);
    const persist = () => {
      const runDir = path.join(dirs.runs, ctx.runId);
      fs.mkdirSync(runDir, { recursive: true });
      fs.writeFileSync(path.join(runDir, 'items.json'), JSON.stringify(results, null, 2));
      ctx.vars.items = results;
    };
    const askCount: Record<number, number> = {};
    for (let i = 0; i < max; i++) {
      ctx.vars[as] = source[i]; ctx.vars.itemIndex = i;
      for (;;) {
        let childEffect: 'read' | 'write' = 'read';
        try {
          for (const id of ids) { const child = byId.get(id); if (!child) throw new WorkError('bad_params', `foreach không tìm thấy step "${id}".`); childEffect = child.effect ?? actionEffects[child.action] ?? 'read'; ctx.stepId = child.id; const res = await actions[child.action](ctx, child.params ?? {}, child); await assertNotices(ctx); const outcome = res?.outcome ?? 'ok'; if (outcome !== 'ok') { const skipped = outcome === 'unsupported_form' || outcome === 'khong_tai_duoc' || outcome === 'bo_qua_don'; results[i].status = skipped ? 'skipped' : 'skipped_error'; results[i].reason = `${child.id}: ${outcome} — ${res?.message ?? 'step trả outcome không phải ok'}`; ctx.log.warn(`Bỏ qua item ${i + 1}: ${results[i].reason}`, undefined, 'work'); if (!skipped) guard.recordFailure(String(results[i].key ?? i), results[i].reason ?? 'outcome không phải ok'); else guard.recordSuccess(); break; } }
          if (results[i].status === 'not_run') { results[i].status = 'ok'; guard.recordSuccess(); }
          if (guard.open) { persist(); throw new WorkError('circuit_open', `Bộ ngắt mạch: ${guard.consecutiveFailures} đơn lỗi liên tiếp; cần can thiệp.`, undefined, 'needs_human'); }
          break;
        } catch (e) {
          if (e instanceof CancelledError) { persist(); throw e; }
          if (e instanceof WorkError && (e.code === 'notice_transient' || e.code === 'unknown_notice_signal') && childEffect === 'write') {
            persist(); throw new WorkError('write_uncertain', 'Không chắc thao tác đã được lưu hay chưa. Đã dừng để chờ kiểm tra thủ công.', undefined, 'needs_human');
          }
          if (e instanceof SessionExpiredError) {
            if (recoveries < maxRecoveries && (await runRecovery(def))) { results[i].status = 'not_run'; results[i].reason = undefined; continue; }
            persist(); throw new WorkError('session_lost', 'Mất phiên đăng nhập và không khôi phục được.', undefined, 'session_lost');
          }
          if (e instanceof WorkError && e.outcome === 'needs_human') { persist(); throw e; }
const NO_CIRCUIT_BREAKER_CODES = new Set(['don_khong_xem_duoc']);

          const err = e instanceof WorkError ? e : new WorkError('item_system_error', (e as Error).message);
          // Lỗi bất ngờ ở một đơn: hỏi người dùng qua Telegram (thử lại / bỏ qua / dừng) thay vì tự quyết.
          if (!NO_CIRCUIT_BREAKER_CODES.has(err.code) && (askCount[i] ?? 0) < 3) {
            const dec = await askItemFailure(ctx, i, source.length, String(results[i].key ?? i), err);
            askCount[i] = (askCount[i] ?? 0) + 1;
            if (dec === 'retry') { await recoverToList(ctx); results[i].status = 'not_run'; results[i].reason = undefined; continue; }
            if (dec === 'stop') { persist(); throw new WorkError('nguoi_dung_dung', `Bạn chọn dừng cả lượt (đơn ${i + 1}: ${err.code}).`, undefined, 'needs_human'); }
          }
          results[i].status = 'skipped_error'; results[i].reason = `${err.code}: ${err.message}`;
          ctx.log.warn(`Bỏ qua item ${i + 1}: ${results[i].reason}`, undefined, 'work');
          await ctx.diagnose(`item-${i + 1}`).catch(() => undefined);
          if (!NO_CIRCUIT_BREAKER_CODES.has(err.code)) {
            guard.recordFailure(String(results[i].key ?? i), results[i].reason ?? 'Lỗi item không rõ nguyên nhân');
          }
          if (guard.open) { persist(); throw new WorkError('circuit_open', `Bộ ngắt mạch: ${guard.consecutiveFailures} đơn lỗi liên tiếp; cần can thiệp.`, undefined, 'needs_human'); }
          break;
        }
      }
      // Đơn bị bỏ qua/lỗi giữa chừng: vẫn chạy các step dọn dẹp khai báo trong params.cleanup (vd xóa PDF tạm, về danh sách)
      // để đơn kế tiếp bắt đầu từ trạng thái sạch. Lỗi dọn dẹp chỉ cảnh báo.
      if (results[i].status === 'skipped' || results[i].status === 'skipped_error') {
        for (const cid of ((p.cleanup as string[] | undefined) ?? [])) {
          const child = byId.get(cid); if (!child) continue;
          try { ctx.stepId = child.id; await actions[child.action](ctx, child.params ?? {}, child); }
          catch (e2) { if (e2 instanceof CancelledError) throw e2; ctx.log.warn(`Dọn dẹp sau đơn bị bỏ qua (${cid}) lỗi: ${(e2 as Error).message.split('\n')[0]}`, undefined, 'work'); }
        }
      }
    }
    persist();
    if (results.length > 0 && results.every((x) => x.status === 'skipped_error' || x.status === 'not_run')) {
      throw new WorkError('foreach_none_ok', `Không đơn nào xử lý được (${results.length} đơn không thành công/chưa chạy). Xem nhật ký phía trên.`, undefined, 'needs_human');
    }
    const okCount = results.filter((x) => x.status === 'ok').length;
    const errCount = results.filter((x) => x.status === 'skipped_error').length;
    const skipCount = results.filter((x) => x.status === 'skipped').length;
    const remainingCount = results.filter((x) => x.status === 'not_run').length;
    const truncated = Boolean(ctx.vars.truncated);
    const remainSummary = remainingCount > 0 || truncated
      ? ` — đã lấy ${okCount}, còn ${remainingCount}${truncated ? '+' : ''} chưa lấy${truncated ? ' (còn trang sau chưa đọc hết)' : ''}; chạy lại để lấy tiếp`
      : '';
    const totalRemaining = remainingCount + (ctx.flowId === 'm2a-luu-scan' ? Number(ctx.vars.scanRemaining ?? 0) : 0);
    const message = ctx.flowId === 'm2a-luu-scan'
      ? `Lưu scan xong: đã lưu ${okCount}, bỏ qua ${skipCount + errCount}, còn ${totalRemaining}${truncated ? '+' : ''}.`
      : `foreach xong: ${okCount} thành công, ${errCount + skipCount + remainingCount} không thành công/chưa chạy (lỗi: ${errCount}, bỏ qua: ${skipCount}, còn lại: ${remainingCount})${remainSummary}.`;
    return { message };
  };

  async function runRecovery(failing: StepDef): Promise<boolean> {
    const loginStep = flow.steps.find((s) => s.action === 'login');
    if (!loginStep) {
      ctx.log.error('Hết phiên nhưng quy trình không có bước "login" để đăng nhập lại.', undefined, 'work');
      return false;
    }
    recoveries += 1;
    ctx.log.warn(`Hết phiên đăng nhập → tự đăng nhập lại (lần ${recoveries}/${maxRecoveries}).`, undefined, 'work');
    ctx.unauthorized = false;
    try {
      await actions.login(ctx, { ...(loginStep.params ?? {}), force: true }, loginStep);
      ctx.log.info('Đăng nhập lại thành công.');
      const toReplay = replay.filter((r) => r.id !== failing.id);
      if (toReplay.length) ctx.log.info(`Đưa trình duyệt về chỗ đang làm dở: ${toReplay.map((r) => r.id).join(' → ')}`);
      for (const r of toReplay) {
        ctx.checkCancel();
        await actions[r.action](ctx, r.params ?? {}, r);
      }
      ctx.log.info('Khôi phục xong, làm lại bước đang dở.');
      return true;
    } catch (e) {
      if (e instanceof CancelledError) throw e;
      ctx.log.error(`Đăng nhập lại thất bại: ${(e as Error).message}`, undefined, e instanceof WorkError ? 'work' : 'system');
      return false;
    }
  }

  try {
    while (current !== null) {
      if (++stepsRun > MAX_STEPS) throw new WorkError('too_many_steps', `Quá ${MAX_STEPS} bước trong một lần chạy (có thể quy trình bị lặp vô hạn).`);
      ctx.checkCancel();
      const def: StepDef = byId.get(current)!;
      const slog = runLog.child({ step: def.id });
      ctx.log = slog; // các thông điệp trong step tự gắn tên step
      ctx.stepId = def.id;
      states[def.id] = 'running';
      emit(def.id);
      slog.info(`▶ ${def.label ?? def.action}`);

      let outcome = 'ok';
      let failure: unknown;
      let noticeAttempts = 0;
      const effect = def.effect ?? actionEffects[def.action] ?? 'read';
      for (;;) {
        try {
          const res = def.action === 'foreach' ? await runForeach(def) : await actions[def.action](ctx, def.params ?? {}, def);
          await assertNotices(ctx);
          outcome = res?.outcome ?? 'ok';
          if (res?.message) slog.info(res.message);
          failure = undefined;
          break;
        } catch (e) {
          if (e instanceof CancelledError) throw e;
          const code = e instanceof WorkError ? e.code : '';
          if (code === 'notice_transient' || code === 'unknown_notice_signal') {
            const unknown = code === 'unknown_notice_signal';
            if (effect === 'write') { failure = new WorkError('write_uncertain', 'Không chắc thao tác đã được lưu hay chưa. Đã dừng để chờ kiểm tra thủ công.', undefined, 'needs_human'); break; }
            const max = unknown ? 1 : 3;
            if (noticeAttempts < max) {
              const delay = unknown ? 5000 : (ctx.settings.noticeRetryDelaysMs[noticeAttempts] ?? 20000);
              noticeAttempts += 1;
              slog.warn(unknown ? `Thông báo máy chủ chưa biết, thử lại lần ${noticeAttempts}/1 sau ${Math.round(delay / 1000)} giây.` : `Máy chủ báo chậm, thử lại lần ${noticeAttempts}/3 sau ${Math.round(delay / 1000)} giây.`, undefined, 'work');
              await ctx.sleep(delay);
              continue;
            }
            failure = new WorkError(unknown ? 'unknown_notice' : 'server_unavailable', unknown ? (e as Error).message : 'Máy chủ không phản hồi ổn định sau 3 lần thử lại.', undefined, 'error');
            break;
          }
          if (e instanceof SessionExpiredError && def.action !== 'login') {
            if (recoveries < maxRecoveries && (await runRecovery(def))) continue; // thử lại đúng bước đang làm
            failure = new WorkError('session_lost', 'Mất phiên đăng nhập và không khôi phục được.', undefined, 'session_lost');
            break;
          }
          failure = e;
          break;
        }
      }

      // Người dùng chủ động chọn "Dừng cả lượt" (qua Telegram): không phải lỗi → không chụp chẩn đoán, không báo "chưa khai báo đường đi".
      if (failure instanceof WorkError && failure.code === 'nguoi_dung_dung') {
        states[def.id] = 'fail';
        slog.warn(`■ Đã dừng lượt chạy theo lựa chọn của bạn (${failure.message}). Các đơn còn lại chưa xử lý.`, { code: failure.code }, 'work');
        emit(null);
        ctx.log = runLog;
        return { status: 'needs_attention', error: `Đã dừng theo lựa chọn của bạn: ${failure.message}`, states, stepsRun };
      }
      if (failure !== undefined) {
        if (def.action === 'collect_rows' && ctx.settings.snapshotsEnabled) {
          try { await actions.snapshot(ctx, { label: 'danh-sach-bat-thuong' }, def); } catch (snapshotError) { slog.warn(`Không lưu được snapshot bất thường: ${(snapshotError as Error).message}`, undefined, 'system'); }
        }
        if (failure instanceof WorkError) {
          outcome = failure.outcome;
          slog.error(`✖ ${failure.message}`, { code: failure.code, detail: failure.detail }, 'work');
        } else {
          outcome = 'error';
          const err = failure as Error;
          slog.error(`✖ Lỗi hệ thống: ${err?.message ?? String(err)}`, { stack: err?.stack }, 'system');
        }
        if (ctx.settings.screenshotOnError) {
          const where = await ctx.diagnose(`loi-${def.id}`).catch(() => undefined);
          if (where) slog.info(`Đã lưu ảnh chụp và thông tin trang để chẩn đoán: ${where}`);
        }
        states[def.id] = 'fail';
      } else {
        states[def.id] = 'ok';
        slog.info(`✔ Xong${outcome !== 'ok' ? ` (kết quả: ${outcome})` : ''}`);
        if (statefulActions.has(def.action)) {
          if (def.action === 'goto_list' || def.action === 'open_menu') replay.length = 0; // mở trang mới → bắt đầu ngữ cảnh mới
          const dup = replay.findIndex((r) => r.id === def.id);
          if (dup >= 0) replay.splice(dup, 1);
          replay.push(def);
        }
      }

      // Tìm bước kế tiếp
      let nextId: string | null | undefined;
      if (def.next && outcome in def.next) nextId = def.next[outcome];
      else if (def.next && 'default' in def.next) nextId = def.next.default;
      else if (outcome === 'ok') {
        const i = order.indexOf(def.id);
        nextId = i + 1 < order.length ? order[i + 1] : null;
      }

      if (nextId === undefined) {
        const msg = failure !== undefined
          ? `Dừng quy trình vì bước "${def.id}" lỗi và chưa khai báo đường đi cho kết quả "${outcome}".`
          : `Bước "${def.id}" trả về "${outcome}" nhưng quy trình chưa khai báo đường đi cho kết quả này.`;
        slog.error(msg, undefined, 'work');
        emit(null);
        ctx.log = runLog;
        return { status: failure instanceof WorkError && (failure.code === 'write_uncertain' || failure.outcome === 'needs_human') ? 'needs_attention' : 'failed', error: msg, states, stepsRun };
      }
      if (failure !== undefined) slog.warn(`Rẽ nhánh theo kết quả "${outcome}" → ${nextId ?? '(kết thúc)'}`, undefined, 'work');
      else if (def.next && (outcome in def.next)) slog.debug(`Rẽ nhánh "${outcome}" → ${nextId ?? '(kết thúc)'}`);
      if (nextId === null && failure instanceof WorkError && failure.outcome === 'needs_human') {
        emit(null);
        ctx.log = runLog;
        return { status: 'needs_attention', error: failure.message, states, stepsRun };
      }
      current = nextId;
    }
    emit(null);
    ctx.log = runLog;
    return { status: 'ok', states, stepsRun };
  } catch (e) {
    ctx.log = runLog;
    for (const k of Object.keys(states)) if (states[k] === 'running') states[k] = e instanceof CancelledError ? 'skipped' : 'fail';
    emit(null);
    if (e instanceof CancelledError) return { status: 'cancelled', states, stepsRun };
    const err = e as Error;
    ctx.log.error(`Quy trình dừng do lỗi: ${err.message}`, { stack: err.stack }, e instanceof WorkError ? 'work' : 'system');
    return { status: e instanceof WorkError && (e.code === 'write_uncertain' || e.outcome === 'needs_human') ? 'needs_attention' : 'failed', error: err.message, states, stepsRun };
  }
}


/** Hỏi người dùng qua Telegram khi một đơn gặp lỗi bất ngờ. Trả 'skip' khi không hỏi được hoặc hết hạn (không dừng cả lượt). */
async function askItemFailure(ctx: RunContext, index: number, total: number, key: string, err: WorkError): Promise<'retry' | 'skip' | 'stop'> {
  if (!ctx.settings.hoiTelegramKhiLoiDon || !telegramBot.isConfigured()) return 'skip';
  const shot = await ctx.page.screenshot({ timeout: 10000 }).catch(() => null);
  ctx.log.warn(`Đơn ${index + 1}/${total} gặp lỗi lạ (${err.code}: ${err.message.slice(0, 400)}); đã gửi Telegram và chờ bạn chọn (thử lại / bỏ qua / dừng).`, { code: err.code, detail: err.detail }, 'work');
  let idx: number | null;
  try {
  idx = await telegramBot.askChoice(
    shot,
    `Đơn ${index + 1}/${total} (${key.slice(0, 8)}) gặp lỗi: ${err.code} — ${err.message}`.slice(0, 900) + '\nAnh chọn cách xử lý:',
    ['Thử lại đơn này', 'Bỏ qua đơn này, sang đơn kế', 'Dừng cả lượt'],
    ctx.settings.hoiTelegramChoMs,
    () => ctx.checkCancel(),
  );
  } catch (e) {
    if (e instanceof CancelledError) throw e;
    ctx.log.warn(`Không hỏi được qua Telegram (${(e as Error).message.split('\n')[0]}): bỏ qua đơn này, chạy tiếp.`, undefined, 'work'); return 'skip';
  }
  if (idx === null) { ctx.log.warn('Không nhận được lựa chọn từ Telegram (hết hạn): bỏ qua đơn này, chạy tiếp.', undefined, 'work'); return 'skip'; }
  return idx === 0 ? 'retry' : idx === 2 ? 'stop' : 'skip';
}

/** Đưa trình duyệt về trạng thái sạch trước khi làm lại một đơn: đóng hộp thoại đã biết rồi về danh sách (nếu có step back_to_list). */
async function recoverToList(ctx: RunContext): Promise<void> {
  try {
    await dismissKnownModals(ctx);
    if (actions.back_to_list) await actions.back_to_list(ctx, {}, undefined as any);
  } catch (e) {
    ctx.log.warn(`Không đưa được trình duyệt về danh sách trước khi thử lại: ${(e as Error).message.split('\n')[0]}`, undefined, 'work');
  }
}
