import type { BrowserContext, Page } from 'playwright';
import type { ScopedLogger } from '../logger';
import type { Settings } from '../settings';
import type { NoticeWatcher } from '../watch/notices';

/** Một bước (step) trong quy trình (flow). */
export interface StepDef {
  id: string;
  /** Tên hành động đã đăng ký (xem steps/index.ts). */
  action: string;
  /** Mô tả ngắn hiển thị ở giao diện. */
  label?: string;
  params?: Record<string, any>;
  effect?: 'read' | 'write';
  /**
   * Đường đi theo kết quả: { "ok": "id_buoc_tiep", "fail": "id_khac", "default": null }.
   * null = kết thúc quy trình. Không khai báo thì kết quả "ok" đi tiếp bước liền sau trong danh sách.
   */
  next?: Record<string, string | null>;
}

export interface FlowDef {
  id: string;
  name: string;
  description?: string;
  steps: StepDef[];
}

export interface StepResult {
  /** Mặc định "ok". Dùng để rẽ nhánh qua `next`. */
  outcome?: string;
  message?: string;
}

export type StepState = 'pending' | 'running' | 'ok' | 'fail' | 'skipped';

export interface RunContext {
  runId: string;
  flowId: string;
  stepId?: string;
  settings: Settings;
  log: ScopedLogger;
  browser: BrowserContext;
  page: Page;
  appBase: string;
  /** Biến dùng chung giữa các bước (ví dụ rows, rowCount). Điều kiện rẽ nhánh đọc từ đây. */
  vars: Record<string, any>;
  /** Cờ do trình duyệt báo: có phản hồi 401 từ ứng dụng -> coi như hết phiên. */
  unauthorized: boolean;
  watcher: NoticeWatcher;
  isCancelled(): boolean;
  checkCancel(): void;
  sleep(ms: number): Promise<void>;
  /** Ghi chẩn đoán (ảnh chụp + thông tin các ô nhập/nút, KHÔNG có giá trị đã nhập) và trả về đường dẫn. */
  diagnose(label: string): Promise<string | undefined>;
}

export type StepFn = (ctx: RunContext, params: Record<string, any>, def: StepDef) => Promise<StepResult | void>;

export class WorkError extends Error {
  constructor(
    public code: string,
    message: string,
    public detail?: unknown,
    /** Kết quả (outcome) dùng để rẽ nhánh nếu flow có khai báo. */
    public outcome: string = 'fail',
  ) {
    super(message);
    this.name = 'WorkError';
  }
}

export class SessionExpiredError extends Error {
  constructor(message = 'Phiên đăng nhập đã hết hạn') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

export class CancelledError extends Error {
  constructor() {
    super('Đã dừng theo yêu cầu');
    this.name = 'CancelledError';
  }
}
