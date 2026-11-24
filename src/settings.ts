import fs from 'node:fs';
import { files } from './paths';
import { decryptSecret, encryptSecret } from './secret';

export type BrowserChannel = 'msedge' | 'chrome' | 'chromium';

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
  /** Selector tùy chọn cho trang đăng nhập SSO; để trống = tự nhận diện. */
  loginSelectors: { username: string; password: string; submit: string };
  /** Dấu hiệu cho biết đã vào được ứng dụng (khung giao diện chính). */
  appReadySelector: string;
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
  loginSelectors: { username: '', password: '', submit: '' },
  appReadySelector: '[data-menu-id], .ant-menu, .ant-layout-sider',
};

export function normalizeBaseUrl(u: string): string {
  const t = (u || '').trim();
  return t.endsWith('/') ? t : t + '/';
}

let cache: Settings | null = null;

export function loadSettings(): Settings {
  if (cache) return cache;
  let s: Settings = { ...DEFAULT_SETTINGS, loginSelectors: { ...DEFAULT_SETTINGS.loginSelectors } };
  try {
    if (fs.existsSync(files.settings)) {
      const raw = JSON.parse(fs.readFileSync(files.settings, 'utf8')) as Partial<Settings>;
      s = { ...s, ...raw, loginSelectors: { ...s.loginSelectors, ...(raw.loginSelectors ?? {}) } };
    }
  } catch { /* file hỏng: dùng mặc định */ }
  s.baseUrl = normalizeBaseUrl(s.baseUrl);
  cache = s;
  return s;
}

export function saveSettings(s: Settings): void {
  s.baseUrl = normalizeBaseUrl(s.baseUrl);
  fs.writeFileSync(files.settings, JSON.stringify(s, null, 2));
  cache = s;
}

/** Bản dành cho giao diện: không bao giờ trả mật khẩu. */
export function publicSettings(s: Settings): Omit<Settings, 'passwordEnc'> & { hasPassword: boolean } {
  const { passwordEnc, ...rest } = s;
  return { ...rest, hasPassword: !!passwordEnc };
}

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

/** Cập nhật từ giao diện. password: undefined/'' = giữ nguyên; chuỗi khác = đặt mật khẩu mới. */
export function updateSettings(input: Record<string, any>): { credentialsChanged: boolean } {
  const cur = loadSettings();
  const next: Settings = { ...cur, loginSelectors: { ...cur.loginSelectors } };
  const str = (k: keyof Settings) => {
    if (typeof input[k] === 'string') (next as any)[k] = input[k].trim();
  };
  str('baseUrl'); str('listPath'); str('username'); str('appReadySelector');
  if (['msedge', 'chrome', 'chromium'].includes(input.browserChannel)) next.browserChannel = input.browserChannel;
  for (const k of ['headless', 'keepBrowserOpenAfterRun', 'screenshotOnError', 'snapshotsEnabled'] as const) {
    if (typeof input[k] === 'boolean') next[k] = input[k];
  }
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
  saveSettings(next);
  return { credentialsChanged };
}

export function getPassword(): string {
  const s = loadSettings();
  return s.passwordEnc ? decryptSecret(s.passwordEnc) : '';
}
