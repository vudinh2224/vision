import fs from 'node:fs';
import { files } from './paths';
import { decryptSecret, encryptSecret } from './secret';
import { laDiaChiNoiBo } from './llm/ollama';

export type BrowserChannel = 'msedge' | 'chrome' | 'chromium';

export interface TelegramCommandRule {
  /** Danh sách từ khóa hoặc lệnh kích hoạt (phân cách bởi dấu phẩy trong giao diện). */
  triggers: string[];
  /** ID quy trình sẽ chạy khi khớp. */
  flowId: string;
  /** Tên hiển thị ngắn khi báo xếp hàng / trạng thái / trợ giúp. */
  label: string;
}

export const DEFAULT_TELEGRAM_COMMANDS: TelegramCommandRule[] = [
  {
    // Phong 04/12: giao từ điện thoại — xử lý lần lượt mọi đơn chờ (Nội bộ · Phòng TCD · Đủ điều kiện · Thụ lý "Không").
    triggers: ['/xuly', 'xử lý các đơn đang chờ', 'xử lý đơn đang chờ', 'xử lý đơn chờ'],
    flowId: 'tg-xu-ly-don-cho',
    label: 'Xử lý các đơn đang chờ',
  },
  {
    triggers: ['/kiemtra', '/check', 'kiểm tra tất cả', 'báo cáo tổng hợp'],
    flowId: 'tg-bao-cao-tong-hop',
    label: 'Kiểm tra đơn chờ xử lý và văn bản chờ ký',
  },
  {
    triggers: ['/vanban', '/choky', 'văn bản chờ ký', 'chờ ký'],
    flowId: 'tg-kiem-tra-cho-ky',
    label: 'Kiểm tra văn bản chờ ký',
  },
  {
    triggers: ['/don', '/choxuly', 'đơn chờ xử lý', 'chờ xử lý'],
    flowId: 'tg-kiem-tra-cho-xu-ly',
    label: 'Kiểm tra đơn chờ xử lý',
  },
  {
    triggers: ['/goiy', 'gợi ý đơn', 'goi y don'],
    flowId: 'm2b-goi-y-cho-xu-ly',
    label: 'Gợi ý xử lý đơn chờ xử lý',
  },
];

/** Gộp các lệnh mặc định mới (theo flowId) vào danh sách lệnh đã lưu mà không xóa/sửa lệnh của người dùng. */
export function mergeDefaultTelegramCommands(cmds: TelegramCommandRule[]): TelegramCommandRule[] {
  const existing = new Set(cmds.map((c) => c.flowId));
  const merged = cmds.map((c) => ({ ...c, triggers: [...c.triggers] }));
  for (const def of DEFAULT_TELEGRAM_COMMANDS) {
    if (!existing.has(def.flowId)) {
      merged.push({ ...def, triggers: [...def.triggers] });
    }
  }
  return merged;
}

export interface Settings {
  /** Địa chỉ gốc của ứng dụng (có / ở cuối). Truy cập địa chỉ này sẽ được chuyển sang SSO nếu chưa đăng nhập. */
  baseUrl: string;
  /** Đường dẫn (so với baseUrl) của trang danh sách đơn. */
  listPath: string;
  username: string;
  passwordEnc: string;
  browserChannel: BrowserChannel;
  headless: boolean;
  keepBrowserOpenAfterRun: boolean;
  slowMoMs: number;
  stepTimeoutMs: number;
  navTimeoutMs: number;
  loginWaitMs: number;
  maxPages: number;
  /** Số trang tối đa đọc cho mỗi bảng liên quan trong trang sửa đơn. */
  maxRelatedPages: number;
  maxRecoveries: number;
  screenshotOnError: boolean;
  noticeRetryDelaysMs: number[];
  spinnerSlowMs: number;
  maxConsecutiveItemFailures: number;
  counterWaitMs: number;
  networkQuietMs: number;
  emptyConfirmMs: number;
  snapshotsEnabled: boolean;
  navStrategyOrder: Array<'menu_v3' | 'antd_menu' | 'search_box' | 'direct_url'>;
  navStrategyTimeoutMs: number;
  readOnlyGuard: boolean;
  /** Cho phép bước "OCR lại" (bấm nút OCR của hệ thống để điền form, KHÔNG lưu). Mặc định TẮT; Phong bật rõ ràng. */
  choPhepOcrLai: boolean;
  /** Cho phép Vision ĐIỀN SẴN một số ô của form sửa đơn theo hướng anh chọn (chỉ chọn giá trị trong ô chọn, KHÔNG bấm Lưu). Mặc định TẮT; Phong cho phép 03/12. */
  choPhepDienForm: boolean;
  /** Mở trình duyệt với --no-proxy-server: dùng khi Windows bật tự dò proxy (WPAD) mà mạng không trả lời, Edge của Vision treo khi tải trang. Mặc định TẮT. */
  khongDungProxy: boolean;
  /** Cho phép Vision bấm "Lưu thông tin" khi khối Xử lý đơn đúng bộ an toàn Nội bộ · Phòng Tiếp công dân · Đơn đủ điều kiện · Thụ lý "Không" (Phong cho phép 03/12). Mặc định TẮT. */
  choPhepLuuTam: boolean;
  /** Thời gian tối đa chờ e-QLTA phản hồi sau khi bấm Lưu (ms). */
  luuTamChoMs: number;
  /** Thời gian tối đa chờ hệ thống OCR xong và điền form (ms). */
  ocrTimeoutMs: number;
  /** Số lần Vision tự thử lại OCR khi hệ thống báo lỗi OCR (trước khi hỏi người dùng qua Telegram). */
  ocrThuLaiTuDong: number;
  /** Gặp lỗi ở một đơn/bước lạ: hỏi người dùng qua Telegram (thử lại / bỏ qua / dừng) thay vì tự bỏ qua. */
  hoiTelegramKhiLoiDon: boolean;
  /** Thời gian tối đa chờ người dùng trả lời Telegram (ms); hết hạn thì bỏ qua đơn đó, KHÔNG dừng cả lượt. */
  hoiTelegramChoMs: number;
  /** Thời gian tối đa chờ người dùng tự xử lý một đơn xong (ms) sau khi chọn "Tôi tự xử lý"/"Duyệt" trên Telegram. */
  choXuLyThuCongMs: number;
  /** Selector tùy chọn cho trang đăng nhập SSO; để trống = tự nhận diện. */
  loginSelectors: { username: string; password: string; submit: string };
  /** Dấu hiệu cho biết đã vào được ứng dụng (khung giao diện chính). */
  appReadySelector: string;
  /** Bật LLM chạy cục bộ (Ollama) để đọc nội dung đơn lấy thêm dữ kiện (chỉ tham khảo, mọi giá trị được kiểm chứng). Mặc định TẮT. */
  llmBat: boolean;
  /** Địa chỉ Ollama. CHỈ chấp nhận 127.0.0.1/localhost: nội dung đơn không được rời máy. */
  llmUrl: string;
  /** Tên mô hình Ollama (vd qwen2.5:14b – chính xác hơn; qwen2.5:7b – nhanh hơn). */
  llmModel: string;
  /** Thời gian tối đa cho một lần LLM đọc một đơn (ms). */
  llmTimeoutMs: number;
  /** Bật tích hợp Telegram Bot (nhận lệnh và gửi báo cáo). */
  telegramEnabled: boolean;
  /** Bot Token đã mã hóa (DPAPI trên Windows). */
  telegramBotTokenEnc: string;
  /** Chat ID được phép nhận báo cáo và gửi lệnh (có thể cách nhau bằng dấu phẩy). */
  telegramChatId: string;
  /** Địa chỉ gốc Telegram Bot API (mặc định https://api.telegram.org). */
  telegramApiBaseUrl: string;
  /** Bộ ánh xạ câu lệnh/từ khóa Telegram sang quy trình chạy. */
  telegramCommands: TelegramCommandRule[];
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'https://e-qlta.toaan.gov.vn/qla/',
  listPath: 'quan-ly-don/danh-sach-don',
  username: '',
  passwordEnc: '',
  browserChannel: 'msedge',
  headless: false,
  keepBrowserOpenAfterRun: false,
  slowMoMs: 0,
  stepTimeoutMs: 30000,
  navTimeoutMs: 45000,
  loginWaitMs: 30000,
  maxPages: 50,
  maxRelatedPages: 20,
  maxRecoveries: 3,
  screenshotOnError: true,
  noticeRetryDelaysMs: [3000, 8000, 20000],
  spinnerSlowMs: 25000,
  maxConsecutiveItemFailures: 3,
  counterWaitMs: 10000,
  networkQuietMs: 800,
  emptyConfirmMs: 3000,
  snapshotsEnabled: true,
  navStrategyOrder: ['menu_v3', 'search_box', 'antd_menu', 'direct_url'],
  navStrategyTimeoutMs: 8000,
  readOnlyGuard: true,
  choPhepOcrLai: false,
  choPhepDienForm: false,
  khongDungProxy: false,
  choPhepLuuTam: false,
  luuTamChoMs: 30000,
  ocrTimeoutMs: 240000,
  ocrThuLaiTuDong: 2,
  hoiTelegramKhiLoiDon: true,
  // Phong 04/12: hỏi mà anh không trả lời sau 5 phút thì bỏ qua đơn, làm đơn khác.
  hoiTelegramChoMs: 5 * 60 * 1000,
  choXuLyThuCongMs: 60 * 60 * 1000,
  loginSelectors: { username: '', password: '', submit: '' },
  appReadySelector: '[data-menu-id], .ant-menu, .ant-layout-sider',
  llmBat: false,
  llmUrl: 'http://127.0.0.1:11434',
  llmModel: 'qwen2.5:14b',
  llmTimeoutMs: 180000,
  telegramEnabled: false,
  telegramBotTokenEnc: '',
  telegramChatId: '',
  telegramApiBaseUrl: 'https://api.telegram.org',
  telegramCommands: DEFAULT_TELEGRAM_COMMANDS.map((c) => ({ ...c, triggers: [...c.triggers] })),
};

export function normalizeBaseUrl(u: string): string {
  const t = (u || '').trim();
  return t.endsWith('/') ? t : t + '/';
}

let cache: Settings | null = null;

export function resetSettingsCache(): void {
  cache = null;
}

export function loadSettings(): Settings {
  if (cache) return cache;
  let s: Settings = {
    ...DEFAULT_SETTINGS,
    loginSelectors: { ...DEFAULT_SETTINGS.loginSelectors },
    telegramCommands: DEFAULT_TELEGRAM_COMMANDS.map((c) => ({ ...c, triggers: [...c.triggers] })),
  };
  try {
    if (fs.existsSync(files.settings)) {
      const raw = JSON.parse(fs.readFileSync(files.settings, 'utf8')) as Partial<Settings>;
      const parsedCmds = sanitizeCommands(raw.telegramCommands);
      s = {
        ...s,
        ...raw,
        loginSelectors: { ...s.loginSelectors, ...(raw.loginSelectors ?? {}) },
        telegramCommands: parsedCmds ? mergeDefaultTelegramCommands(parsedCmds) : s.telegramCommands,
      };
    }
  } catch { /* file hỏng: dùng mặc định */ }
  s.baseUrl = normalizeBaseUrl(s.baseUrl);
  cache = s;
  return s;
}

function sanitizeCommands(raw: unknown): TelegramCommandRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TelegramCommandRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const flowId = String((item as any).flowId ?? '').trim();
    const label = String((item as any).label ?? '').trim();
    const rawTriggers = (item as any).triggers;
    const triggers = Array.isArray(rawTriggers)
      ? rawTriggers.map((t) => String(t).trim()).filter(Boolean)
      : typeof rawTriggers === 'string'
        ? rawTriggers.split(/[,\n;]+/).map((t) => t.trim()).filter(Boolean)
        : [];
    if (!flowId || triggers.length === 0) continue;
    out.push({ triggers, flowId, label: label || flowId });
  }
  return out;
}

export function saveSettings(s: Settings): void {
  s.baseUrl = normalizeBaseUrl(s.baseUrl);
  fs.writeFileSync(files.settings, JSON.stringify(s, null, 2));
  cache = s;
}

/** Bản dành cho giao diện: không bao giờ trả mật khẩu hay Bot Token. */
export function publicSettings(s: Settings): Omit<Settings, 'passwordEnc' | 'telegramBotTokenEnc'> & { hasPassword: boolean; hasTelegramToken: boolean } {
  const { passwordEnc, telegramBotTokenEnc, ...rest } = s;
  return { ...rest, hasPassword: !!passwordEnc, hasTelegramToken: !!telegramBotTokenEnc };
}

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

/** Cập nhật từ giao diện. password/telegramBotToken: undefined/'' = giữ nguyên; chuỗi khác = đặt mới. */
export function updateSettings(input: Record<string, any>): { credentialsChanged: boolean; telegramChanged: boolean } {
  const cur = loadSettings();
  const next: Settings = { ...cur, loginSelectors: { ...cur.loginSelectors } };
  const str = (k: keyof Settings) => {
    if (typeof input[k] === 'string') (next as any)[k] = input[k].trim();
  };
  str('baseUrl'); str('listPath'); str('username'); str('appReadySelector'); str('telegramChatId'); str('telegramApiBaseUrl');
  if (!next.telegramApiBaseUrl) next.telegramApiBaseUrl = DEFAULT_SETTINGS.telegramApiBaseUrl;
  if (['msedge', 'chrome', 'chromium'].includes(input.browserChannel)) next.browserChannel = input.browserChannel;
  for (const k of ['headless', 'keepBrowserOpenAfterRun', 'screenshotOnError', 'snapshotsEnabled', 'telegramEnabled', 'choPhepOcrLai', 'choPhepDienForm', 'khongDungProxy', 'choPhepLuuTam', 'hoiTelegramKhiLoiDon', 'llmBat'] as const) {
    if (typeof input[k] === 'boolean') next[k] = input[k];
  }
  if (typeof input.llmModel === 'string' && input.llmModel.trim()) next.llmModel = input.llmModel.trim();
  if (typeof input.llmUrl === 'string' && input.llmUrl.trim()) {
    if (!laDiaChiNoiBo(input.llmUrl.trim())) throw new Error('Địa chỉ LLM phải là máy này (http://127.0.0.1:… hoặc http://localhost:…): Vision không gửi nội dung đơn ra ngoài.');
    next.llmUrl = input.llmUrl.trim();
  }
  next.llmTimeoutMs = num(input.llmTimeoutMs, cur.llmTimeoutMs, 10000, 600000);
  next.ocrTimeoutMs = num(input.ocrTimeoutMs, cur.ocrTimeoutMs, 10000, 900000);
  next.ocrThuLaiTuDong = num(input.ocrThuLaiTuDong, cur.ocrThuLaiTuDong, 0, 5);
  next.luuTamChoMs = num(input.luuTamChoMs, cur.luuTamChoMs, 5000, 120000);
  next.hoiTelegramChoMs = num(input.hoiTelegramChoMs, cur.hoiTelegramChoMs, 2000, 3600000);
  next.choXuLyThuCongMs = num(input.choXuLyThuCongMs, cur.choXuLyThuCongMs, 2000, 6 * 3600000);
  next.slowMoMs = num(input.slowMoMs, cur.slowMoMs, 0, 5000);
  next.stepTimeoutMs = num(input.stepTimeoutMs, cur.stepTimeoutMs, 3000, 300000);
  next.navTimeoutMs = num(input.navTimeoutMs, cur.navTimeoutMs, 3000, 300000);
  next.loginWaitMs = num(input.loginWaitMs, cur.loginWaitMs, 5000, 300000);
  next.maxPages = num(input.maxPages, cur.maxPages, 1, 500);
  next.maxRelatedPages = num(input.maxRelatedPages, cur.maxRelatedPages, 1, 100);
  next.maxRecoveries = num(input.maxRecoveries, cur.maxRecoveries, 0, 10);
  next.spinnerSlowMs = num(input.spinnerSlowMs, cur.spinnerSlowMs, 1000, 300000);
  next.maxConsecutiveItemFailures = num(input.maxConsecutiveItemFailures, cur.maxConsecutiveItemFailures, 1, 100);
  next.counterWaitMs = num(input.counterWaitMs, cur.counterWaitMs, 1000, 120000);
  next.networkQuietMs = num(input.networkQuietMs, cur.networkQuietMs, 0, 30000);
  next.emptyConfirmMs = num(input.emptyConfirmMs, cur.emptyConfirmMs, 500, 120000);
  next.navStrategyTimeoutMs = num(input.navStrategyTimeoutMs, cur.navStrategyTimeoutMs, 1000, 60000);
  if (Array.isArray(input.navStrategyOrder)) {
    const valid = ['menu_v3', 'antd_menu', 'search_box', 'direct_url'];
    const picked = input.navStrategyOrder.filter((x: unknown) => typeof x === 'string' && valid.includes(x));
    if (picked.length) next.navStrategyOrder = picked as Settings['navStrategyOrder'];
  }
  if (Array.isArray(input.noticeRetryDelaysMs) && input.noticeRetryDelaysMs.length) {
    next.noticeRetryDelaysMs = input.noticeRetryDelaysMs.slice(0, 3).map((v: unknown, i: number) => num(v, cur.noticeRetryDelaysMs[i] ?? 3000, 0, 300000));
  }
  if (input.loginSelectors && typeof input.loginSelectors === 'object') {
    for (const k of ['username', 'password', 'submit'] as const) {
      if (typeof input.loginSelectors[k] === 'string') next.loginSelectors[k] = input.loginSelectors[k].trim();
    }
  }
  let credentialsChanged = next.username !== cur.username;
  if (typeof input.password === 'string' && input.password !== '') {
    next.passwordEnc = encryptSecret(input.password);
    credentialsChanged = true;
  }
  let telegramChanged =
    next.telegramEnabled !== cur.telegramEnabled ||
    next.telegramChatId !== cur.telegramChatId ||
    next.telegramApiBaseUrl !== cur.telegramApiBaseUrl;
  const parsedCmds = sanitizeCommands(input.telegramCommands);
  if (parsedCmds !== undefined) {
    next.telegramCommands = parsedCmds;
    telegramChanged = true;
  }
  if (typeof input.telegramBotToken === 'string' && input.telegramBotToken !== '') {
    next.telegramBotTokenEnc = encryptSecret(input.telegramBotToken.trim());
    telegramChanged = true;
  }
  saveSettings(next);
  return { credentialsChanged, telegramChanged };
}

export function getPassword(): string {
  const s = loadSettings();
  return s.passwordEnc ? decryptSecret(s.passwordEnc) : '';
}

export function getTelegramBotToken(): string {
  const s = loadSettings();
  return s.telegramBotTokenEnc ? decryptSecret(s.telegramBotTokenEnc) : '';
}
