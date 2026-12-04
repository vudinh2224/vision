import fs from 'node:fs';
import { log } from './logger';
import { files } from './paths';
import { guiDuocDangPhoto } from './util/anh';
import { banGhiCuaLuot, tomTatLuotLuuTam } from './util/nhap-lieu';
import { runner, type RunStatus } from './runner';
import { DEFAULT_TELEGRAM_COMMANDS, getTelegramBotToken, loadSettings, type TelegramCommandRule } from './settings';

interface TgUpdate {
  update_id: number;
  message?: {
    message_id: number;
    date?: number;
    text?: string;
    chat: { id: number | string; type?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id: number; chat: { id: number | string } };
  };
}

interface QueuedRequest {
  flowId: string;
  chatId: string;
  label: string;
}

export type TelegramIntent =
  | { kind: 'flow'; flowId: string; label: string }
  | { kind: 'status' }
  | { kind: 'stop' }
  | { kind: 'help' }
  | { kind: 'unknown' };

const normalizeVi = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export function sanitizeTelegramError(msg: string): string {
  return String(msg || '').replace(/\/bot[^/\s]+/g, '/bot***');
}

export function parseAllowedChatIds(raw: string): string[] {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function matchTrigger(normalizedMsg: string, rawTrigger: string): boolean {
  const trig = normalizeVi(rawTrigger);
  if (!trig) return false;
  if (trig.startsWith('/')) {
    return normalizedMsg === trig || normalizedMsg.startsWith(trig + ' ');
  }
  return normalizedMsg.includes(trig);
}

/** Phân tích lệnh tiếng Việt hoặc lệnh gạch chéo gửi từ Telegram theo danh sách cấu hình. */
export function parseTelegramIntent(text: string, rules?: TelegramCommandRule[]): TelegramIntent {
  const t = normalizeVi(text);
  if (!t) return { kind: 'unknown' };
  if (t === '/start' || t === '/help' || t === 'huong dan' || t === 'tro giup') return { kind: 'help' };
  if (t === '/status' || t === '/trangthai' || t === 'trang thai') return { kind: 'status' };
  if (t === '/stop' || t === '/dung' || t === 'dung' || t === 'huy') return { kind: 'stop' };

  const activeRules = rules ?? loadSettings().telegramCommands ?? DEFAULT_TELEGRAM_COMMANDS;
  for (const r of activeRules) {
    if (!r.flowId || !Array.isArray(r.triggers)) continue;
    if (r.triggers.some((trig) => matchTrigger(t, trig))) {
      return { kind: 'flow', flowId: r.flowId, label: r.label || r.flowId };
    }
  }
  return { kind: 'unknown' };
}

/**
 * Phong 04/12: bàn phím nút cố định dưới ô chat để giao việc từ điện thoại bằng một chạm.
 * Chữ trên nút chính là câu lệnh (khớp triggers trong telegramCommands / lệnh trạng thái, dừng).
 */
export const BAN_PHIM_LENH = {
  keyboard: [[{ text: 'Xử lý các đơn đang chờ' }], [{ text: 'Số đơn chờ xử lý' }, { text: 'Trạng thái' }], [{ text: 'Dừng' }]],
  resize_keyboard: true,
  is_persistent: true,
};

/** Lượt "Xử lý các đơn đang chờ" dùng flow này; lượt dừng giữa chừng vẫn gửi danh sách kết quả tới lúc dừng. */
const FLOW_XU_LY_DON_CHO = 'tg-xu-ly-don-cho';

function buildHelpText(rules: TelegramCommandRule[]): string {
  const lines = rules.map((r) => `- ${r.triggers.slice(0, 3).join(' / ')} → ${r.label || r.flowId}`);
  return `Các lệnh đang cài đặt:\n${lines.join('\n') || '(Chưa có lệnh nào)'}\n- /trangthai · /dung`;
}

class TelegramBotService {
  private running = false;
  private abortCtl: AbortController | null = null;
  private offset = 0;
  private queue: QueuedRequest[] = [];
  private activeRuns = new Map<string, { chatId: string; label: string; reported: boolean }>();
  private loopPromise: Promise<void> | null = null;
  private statusBound = false;

  private ensureStatusListener(): void {
    if (this.statusBound) return;
    this.statusBound = true;
    runner.on('status', (st: RunStatus) => {
      if (st.state === 'idle' || st.state === 'needs_attention') {
        void this.onRunnerFinished(st);
      }
    });
  }

  private apiBase(): string {
    const raw = process.env.QLTA_TELEGRAM_API || loadSettings().telegramApiBaseUrl || 'https://api.telegram.org';
    return raw.replace(/\/+$/, '');
  }

  private getConfig(): { enabled: boolean; token: string; chatIds: string[] } {
    const s = loadSettings();
    let token = '';
    try {
      token = getTelegramBotToken();
    } catch (e) {
      log.error(`Không giải mã được Bot Token Telegram: ${(e as Error).message}`, undefined, 'system');
    }
    return {
      enabled: !!s.telegramEnabled,
      token,
      chatIds: parseAllowedChatIds(s.telegramChatId),
    };
  }

  getDefaultChatId(): string | null {
    return this.getConfig().chatIds[0] ?? null;
  }

  isConfigured(): boolean {
    const c = this.getConfig();
    return c.enabled && !!c.token && c.chatIds.length > 0;
  }

  getStatus(): { running: boolean; configured: boolean; queueLength: number } {
    return { running: this.running, configured: this.isConfigured(), queueLength: this.queue.length };
  }

  markReported(runId: string): void {
    const info = this.activeRuns.get(runId);
    if (info) info.reported = true;
  }

  private async callApi(method: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<any> {
    const { token } = this.getConfig();
    if (!token) throw new Error('Chưa cấu hình Bot Token Telegram.');
    const url = `${this.apiBase()}/bot${token}/${method}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: unknown; error_code?: number };
    if (!res.ok || !j.ok) {
      throw Object.assign(new Error(j.description || `HTTP ${res.status}`), { code: j.error_code ?? res.status });
    }
    return j.result;
  }

  async sendMessage(text: string, chatId?: string, replyMarkup?: unknown): Promise<void> {
    const target = chatId ?? this.getDefaultChatId();
    if (!target) throw new Error('Chưa cấu hình Chat ID Telegram.');
    await this.callApi('sendMessage', { chat_id: target, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
  }

  async sendPhoto(photo: Buffer, caption: string, chatId?: string, replyMarkup?: unknown): Promise<void> {
    const { token } = this.getConfig();
    const target = chatId ?? this.getDefaultChatId();
    if (!token || !target) throw new Error('Chưa cấu hình đầy đủ Bot Token hoặc Chat ID Telegram.');
    const url = `${this.apiBase()}/bot${token}/sendPhoto`;
    const form = new FormData();
    form.append('chat_id', target);
    if (caption) form.append('caption', caption);
    if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
    form.append('photo', new Blob([new Uint8Array(photo)], { type: 'image/png' }), 'screenshot.png');
    const res = await fetch(url, { method: 'POST', body: form });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string; error_code?: number };
    if (!res.ok || !j.ok) {
      throw Object.assign(new Error(j.description || `HTTP ${res.status}`), { code: j.error_code ?? res.status });
    }
  }

  /**
   * Gửi ảnh chụp: dạng ảnh nếu Telegram nhận được kích thước này, ngược lại gửi dạng TỆP PNG
   * (ảnh quá dẹt/quá lớn bị sendPhoto từ chối với PHOTO_INVALID_DIMENSIONS). Trả về cách đã gửi.
   */
  async sendImage(img: Buffer, caption: string, chatId?: string): Promise<'photo' | 'document'> {
    if (guiDuocDangPhoto(img)) { await this.sendPhoto(img, caption, chatId); return 'photo'; }
    await this.sendDocument(img, 'anh-chup.png', caption, chatId, 'image/png');
    return 'document';
  }

  /** Gửi một tệp (PDF…) làm tài liệu đính kèm. Telegram giới hạn bot 50MB/tệp. */
  async sendDocument(file: Buffer, filename: string, caption: string, chatId?: string, mime = 'application/pdf'): Promise<void> {
    const { token } = this.getConfig();
    const target = chatId ?? this.getDefaultChatId();
    if (!token || !target) throw new Error('Chưa cấu hình đầy đủ Bot Token hoặc Chat ID Telegram.');
    const url = `${this.apiBase()}/bot${token}/sendDocument`;
    const form = new FormData();
    form.append('chat_id', target);
    if (caption) form.append('caption', caption.slice(0, 1000));
    form.append('document', new Blob([new Uint8Array(file)], { type: mime }), filename);
    const res = await fetch(url, { method: 'POST', body: form });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string; error_code?: number };
    if (!res.ok || !j.ok) {
      throw Object.assign(new Error(j.description || `HTTP ${res.status}`), { code: j.error_code ?? res.status });
    }
  }

  private async sendChatAction(chatId: string, action = 'typing'): Promise<void> {
    await this.callApi('sendChatAction', { chat_id: chatId, action }).catch(() => undefined);
  }

  start(): void {
    this.ensureStatusListener();
    const cfg = this.getConfig();
    if (!cfg.enabled) return;
    if (!cfg.token || cfg.chatIds.length === 0) {
      log.warn('Telegram đang bật nhưng thiếu Bot Token hoặc Chat ID trong Cài đặt.', undefined, 'info');
      return;
    }
    if (this.running) return;
    this.running = true;
    log.info('Telegram Bot đã sẵn sàng nhận lệnh.');
    this.loopPromise = this.pollLoop();
    // Báo anh Vision đã bật (một lần mỗi lần khởi động), kèm bàn phím nút giao việc. Kiểm thử không gửi để không lẫn tin.
    if (!this.daChao && process.env.QLTA_TEST !== '1') {
      this.daChao = true;
      void this.sendMessage('Vision đã bật và sẵn sàng. Anh bấm nút bên dưới để giao việc.', undefined, BAN_PHIM_LENH)
        .catch((e) => log.warn(`Không gửi được tin "Vision đã bật" qua Telegram: ${sanitizeTelegramError((e as Error).message)}`, undefined, 'system'));
    }
  }

  private daChao = false;

  async stop(): Promise<void> {
    this.running = false;
    this.abortCtl?.abort();
    this.abortCtl = null;
    if (this.loopPromise) {
      await this.loopPromise.catch(() => undefined);
      this.loopPromise = null;
    }
  }

  async syncConfig(): Promise<void> {
    await this.stop();
    this.start();
  }

  /** Dọn hàng chờ và trạng thái chạy nội bộ (dùng khi kiểm thử). */
  resetForTest(): void {
    this.queue = [];
    this.activeRuns.clear();
    this.offset = 0;
  }

  private async pollLoop(): Promise<void> {
    let failCount = 0;
    const pollTimeoutSec = Number(process.env.QLTA_TG_POLL_SEC ?? 20);
    while (this.running) {
      try {
        this.abortCtl = new AbortController();
        const updates = (await this.callApi(
          'getUpdates',
          { offset: this.offset, timeout: pollTimeoutSec, allowed_updates: ['message', 'callback_query'] },
          this.abortCtl.signal,
        )) as TgUpdate[];
        failCount = 0;
        for (const u of updates) {
          if (u.update_id >= this.offset) this.offset = u.update_id + 1;
          await this.handleUpdate(u);
        }
      } catch (e) {
        if (!this.running || (e as Error).name === 'AbortError') break;
        failCount++;
        const code = (e as { code?: number }).code;
        const msg = sanitizeTelegramError((e as Error).message);
        if (code === 401 || code === 404) {
          log.error(`Telegram Bot Token không hợp lệ (${msg}). Tạm dừng lắng nghe Telegram.`, undefined, 'work');
          this.running = false;
          break;
        }
        const waitMs = Math.min(30000, 3000 * failCount);
        log.warn(`Lỗi kết nối Telegram (${msg}). Thử lại sau ${Math.round(waitMs / 1000)}s.`, undefined, 'system');
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  private pendingChoices = new Map<string, { options: string[]; answer?: number }>();

  /**
   * Hỏi người dùng chọn một phương án qua Telegram (ảnh chụp + nút bấm). Trả về chỉ số phương án đã chọn,
   * hoặc null nếu hết hạn / chưa cấu hình. `tick` được gọi mỗi ~0,5 giây để kiểm tra hủy (có thể ném lỗi).
   */
  async askChoice(photo: Buffer | null, text: string, options: string[], timeoutMs: number, tick?: () => void, opts: { cols?: number } = {}): Promise<number | null> {
    const r = await this.askInternal(photo, text, options, timeoutMs, tick, { cols: opts.cols, allowText: false });
    return r && 'chon' in r ? r.chon : null;
  }

  /**
   * Như askChoice nhưng người dùng có thể GÕ CHỮ trả lời thay cho bấm nút (vd lý do khác đề xuất).
   * Trong lúc chờ, tin nhắn thường (không bắt đầu bằng "/") từ Chat ID hợp lệ được coi là câu trả lời, không hiểu thành lệnh.
   */
  async askChoiceOrText(text: string, options: string[], timeoutMs: number, tick?: () => void, opts: { cols?: number } = {}): Promise<{ chon: number } | { chu: string } | null> {
    return this.askInternal(null, text, options, timeoutMs, tick, { cols: opts.cols, allowText: true });
  }

  private pendingText: { id: string; answer?: string } | null = null;

  private async askInternal(photo: Buffer | null, text: string, options: string[], timeoutMs: number, tick: (() => void) | undefined, opts: { cols?: number; allowText: boolean }): Promise<{ chon: number } | { chu: string } | null> {
    if (!this.isConfigured() || !this.running) return null;
    const id = Math.random().toString(36).slice(2, 10);
    this.pendingChoices.set(id, { options });
    if (opts.allowText) this.pendingText = { id };
    const cols = Math.max(1, Math.min(4, opts.cols ?? 1));
    const buttons = options.map((o, i) => ({ text: o.slice(0, 60), callback_data: `c:${id}:${i}` }));
    const rows: Array<typeof buttons> = [];
    for (let i = 0; i < buttons.length; i += cols) rows.push(buttons.slice(i, i + cols));
    const markup = { inline_keyboard: rows };
    try {
      if (photo) await this.sendPhoto(photo, text.slice(0, 1000), undefined, markup);
      else await this.callApi('sendMessage', { chat_id: this.getDefaultChatId(), text, reply_markup: markup });
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        tick?.();
        const p = this.pendingChoices.get(id);
        if (p && p.answer !== undefined) return { chon: p.answer };
        if (opts.allowText && this.pendingText?.id === id && this.pendingText.answer !== undefined) return { chu: this.pendingText.answer };
        await new Promise((r) => setTimeout(r, 500));
      }
      return null;
    } finally {
      this.pendingChoices.delete(id);
      if (this.pendingText?.id === id) this.pendingText = null;
    }
  }

  private async handleCallback(u: TgUpdate): Promise<void> {
    const cb = u.callback_query; if (!cb) return;
    const chatId = String(cb.message?.chat.id ?? '');
    if (!this.getConfig().chatIds.includes(chatId)) { log.warn('Bỏ qua nút bấm Telegram từ Chat ID chưa được cấp phép.', undefined, 'work'); return; }
    const m = /^c:([a-z0-9]+):(\d+)$/.exec(cb.data ?? '');
    const p = m ? this.pendingChoices.get(m[1]) : undefined;
    await this.callApi('answerCallbackQuery', { callback_query_id: cb.id, text: p ? 'Đã nhận' : 'Câu hỏi này đã hết hạn' }).catch(() => undefined);
    if (m && p && Number(m[2]) < p.options.length && p.answer === undefined) p.answer = Number(m[2]);
  }

  private async handleUpdate(u: TgUpdate): Promise<void> {
    if (u.callback_query) { await this.handleCallback(u); return; }
    const msg = u.message;
    if (!msg || typeof msg.text !== 'string') return;
    const chatId = String(msg.chat.id);
    const { chatIds } = this.getConfig();
    if (!chatIds.includes(chatId)) {
      log.warn('Bỏ qua tin nhắn Telegram từ Chat ID chưa được cấp phép.', undefined, 'work');
      return;
    }
    // Đang chờ câu trả lời dạng chữ (vd lý do khác đề xuất): tin thường là câu trả lời, không phải lệnh.
    if (this.pendingText && this.pendingText.answer === undefined && !msg.text.trim().startsWith('/') && msg.text.trim()) {
      this.pendingText.answer = msg.text.trim().slice(0, 2000);
      await this.sendMessage('Đã nhận câu trả lời.', chatId).catch(() => undefined);
      return;
    }
    const rules = loadSettings().telegramCommands ?? DEFAULT_TELEGRAM_COMMANDS;
    const intent = parseTelegramIntent(msg.text, rules);
    if (intent.kind === 'help') {
      await this.sendMessage(buildHelpText(rules), chatId, BAN_PHIM_LENH).catch(() => undefined);
      return;
    }
    if (intent.kind === 'status') {
      const st = runner.getStatus();
      const map: Record<string, string> = { idle: 'Đang rảnh', running: 'Đang chạy', stopping: 'Đang dừng', needs_attention: 'Cần can thiệp' };
      const q = this.queue.length ? ` · Hàng chờ: ${this.queue.length}` : '';
      await this.sendMessage(`Trạng thái: ${map[st.state] ?? st.state}${st.flowId && st.state === 'running' ? ` (${st.flowId})` : ''}${q}`, chatId).catch(() => undefined);
      return;
    }
    if (intent.kind === 'stop') {
      const dropped = this.queue.length;
      this.queue = [];
      runner.stop();
      await this.sendMessage(`Đã yêu cầu dừng${dropped ? ` và xóa ${dropped} yêu cầu đang chờ` : ''}.`, chatId).catch(() => undefined);
      return;
    }
    if (intent.kind === 'unknown') {
      await this.sendMessage(`Chưa rõ yêu cầu.\n${buildHelpText(rules)}`, chatId, BAN_PHIM_LENH).catch(() => undefined);
      return;
    }

    log.info(`Telegram: nhận yêu cầu "${intent.label}".`);
    await this.enqueueOrRun({ flowId: intent.flowId, chatId, label: intent.label });
  }

  private async enqueueOrRun(req: QueuedRequest): Promise<void> {
    const st = runner.getStatus();
    if (st.state === 'idle' || st.state === 'needs_attention') {
      const res = runner.start(req.flowId);
      if (res.ok && res.runId) {
        this.activeRuns.set(res.runId, { chatId: req.chatId, label: req.label, reported: false });
        if (req.flowId === FLOW_XU_LY_DON_CHO) {
          await this.sendMessage(`Em bắt đầu "${req.label}": làm lần lượt từng đơn, xong đơn nào báo đơn đó; gặp khó em hỏi, anh không trả lời sau ${Math.round(loadSettings().hoiTelegramChoMs / 60000)} phút thì em bỏ qua sang đơn khác.`, req.chatId).catch(() => undefined);
        } else void this.sendChatAction(req.chatId, 'typing');
        return;
      }
      await this.sendMessage(`Không thể chạy "${req.label}": ${res.error ?? 'lỗi không xác định'}.`, req.chatId).catch(() => undefined);
      return;
    }
    this.queue.push(req);
    const pos = this.queue.length;
    log.info(`Telegram: đang chạy quy trình khác → xếp hàng "${req.label}" (vị trí #${pos}).`);
    await this.sendMessage(`Đang chạy quy trình khác. Đã xếp hàng "${req.label}" (vị trí #${pos}), xong lượt hiện tại sẽ chạy nối tiếp.`, req.chatId).catch(() => undefined);
  }

  private async onRunnerFinished(st: RunStatus): Promise<void> {
    const last = st.last;
    if (last) {
      const info = this.activeRuns.get(last.runId);
      if (info) {
        this.activeRuns.delete(last.runId);
        if (last.status !== 'ok') {
          const reason = sanitizeTelegramError(last.error || last.status);
          const lyDo = last.status === 'cancelled' ? 'đã dừng' : reason;
          // Lượt xử lý đơn chờ dừng giữa chừng: vẫn gửi danh sách các đơn đã làm tới lúc dừng.
          const tin = last.flowId === FLOW_XU_LY_DON_CHO
            ? tomTatLuotLuuTam(banGhiCuaLuot(fs.existsSync(files.luuTam) ? fs.readFileSync(files.luuTam, 'utf8') : '', last.runId), [], 0, lyDo)
            : `${info.label} chưa hoàn thành (${lyDo}).`;
          await this.sendMessage(tin, info.chatId).catch((e) => {
            log.warn(`Không gửi được thông báo lỗi về Telegram: ${sanitizeTelegramError((e as Error).message)}`, undefined, 'work');
          });
        } else if (!info.reported) {
          await this.sendMessage(`${info.label}: đã chạy xong nhưng không có báo cáo nào được gửi.`, info.chatId).catch(() => undefined);
        }
      }
    }
    if (this.queue.length > 0 && (st.state === 'idle' || st.state === 'needs_attention')) {
      const next = this.queue.shift()!;
      log.info(`Telegram: chạy yêu cầu kế tiếp trong hàng chờ (${next.label}).`);
      await this.enqueueOrRun(next);
    }
  }
}

export const telegramBot = new TelegramBotService();
