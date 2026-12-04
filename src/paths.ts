import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.QLTA_ROOT ?? path.resolve(import.meta.dirname, '..');
export const DATA = process.env.QLTA_DATA ?? path.join(ROOT, 'data');

export const dirs = {
  data: DATA,
  logs: path.join(DATA, 'logs'),
  flows: path.join(DATA, 'flows'),
  runs: path.join(DATA, 'runs'),
  diag: path.join(DATA, 'diagnostics'),
  snapshots: path.join(DATA, 'snapshots'),
  cases: path.join(DATA, 'cases'),
  suggestions: path.join(DATA, 'suggestions'),
  scans: path.join(DATA, 'scans'),
  pdfTam: path.join(DATA, 'pdf-tam'),
  rules: path.join(DATA, 'rules'),
  backtest: path.join(DATA, 'backtest'),
  profile: path.join(DATA, 'browser-profile'),
  defaultFlows: path.join(ROOT, 'flows'),
  defaultRules: path.join(ROOT, 'rules'),
  ui: path.join(ROOT, 'src', 'ui'),
};

export const files = {
  settings: path.join(DATA, 'settings.json'),
  state: path.join(DATA, 'state.json'),
  lastRun: path.join(DATA, 'last-run.json'),
  devKey: path.join(DATA, '.devkey'),
  noticesUser: path.join(DATA, 'notices.user.json'),
  noticesSeen: path.join(DATA, 'notices-seen.jsonl'),
  modalsUser: path.join(DATA, 'modals.user.json'),
  modalsSeen: path.join(DATA, 'modals-seen.jsonl'),
  /** Ví dụ đã được Phong xác nhận (nội dung đơn → thủ tục/bản án) cho LLM local học dần. Chỉ trên máy này. */
  llmViDu: path.join(DATA, 'llm-vi-du.jsonl'),
  /** Nhật ký các đơn Vision đã nhập bù + lưu tạm (đơn đã lưu thành công thì lần sau bỏ qua). */
  luuTam: path.join(DATA, 'luu-tam.jsonl'),
  navMemory: path.join(DATA, 'nav-memory.json'),
  paramsUser: path.join(DATA, 'rules', 'params.user.json'),
  rulesUser: path.join(DATA, 'rules', 'rules.user.json'),
  truthMapUser: path.join(DATA, 'rules', 'truth-map.user.json'),
  nhanXacNhan: path.join(DATA, 'rules', 'nhan-xac-nhan.json'),
  toaCapTrenUser: path.join(DATA, 'rules', 'toa-cap-tren.user.json'),
  toaCapTrenDeXuat: path.join(DATA, 'rules', 'toa-cap-tren.de-xuat.json'),
  tuKhoaNoiDungUser: path.join(DATA, 'rules', 'tu-khoa-noi-dung.user.json'),
};

export function ensureDirs(): void {
  for (const d of [dirs.data, dirs.logs, dirs.flows, dirs.runs, dirs.diag, dirs.snapshots, dirs.cases, dirs.suggestions, dirs.scans, dirs.pdfTam, dirs.profile]) {
    fs.mkdirSync(d, { recursive: true });
  }
}
