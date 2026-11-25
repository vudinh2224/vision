import { log } from './logger';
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

  async sendMessage(text: string, chatId?: string): Promise<void> {
    const target = chatId ?? this.getDefaultChatId();
    if (!target) throw new Error('Chưa cấu hình Chat ID Telegram.');
    await this.callApi('sendMessage', { chat_id: target, text });
  }

  async sendPhoto(photo: Buffer, caption: string, chatId?: string): Promise<void> {
    const { token } = this.getConfig();
    const target = chatId ?? this.getDefaultChatId();
    if (!token || !target) throw new Error('Chưa cấu hình đầy đủ Bot Token hoặc Chat ID Telegram.');
    const url = `${this.apiBase()}/bot${token}/sendPhoto`;
    const form = new FormData();
    form.append('chat_id', target);
    if (caption) form.append('caption', caption);
    form.append('photo', new Blob([new Uint8Array(photo)], { type: 'image/png' }), 'screenshot.png');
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
  }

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
          { offset: this.offset, timeout: pollTimeoutSec, allowed_updates: ['message'] },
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

  private async handleUpdate(u: TgUpdate): Promise<void> {
    const msg = u.message;
    if (!msg || typeof msg.text !== 'string') return;
    const chatId = String(msg.chat.id);
    const { chatIds } = this.getConfig();
    if (!chatIds.includes(chatId)) {
      log.warn('Bỏ qua tin nhắn Telegram từ Chat ID chưa được cấp phép.', undefined, 'work');
      return;
    }
    const rules = loadSettings().telegramCommands ?? DEFAULT_TELEGRAM_COMMANDS;
    const intent = parseTelegramIntent(msg.text, rules);
    if (intent.kind === 'help') {
      await this.sendMessage(buildHelpText(rules), chatId).catch(() => undefined);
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
      await this.sendMessage(`Chưa rõ yêu cầu.\n${buildHelpText(rules)}`, chatId).catch(() => undefined);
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
        void this.sendChatAction(req.chatId, 'typing');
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
          await this.sendMessage(`${info.label} chưa hoàn thành (${last.status === 'cancelled' ? 'đã dừng' : reason}).`, info.chatId).catch((e) => {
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
