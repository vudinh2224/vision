import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { dirs } from './paths';

export type Level = 'debug' | 'info' | 'warn' | 'error';
/** system = lỗi của chương trình/trình duyệt; work = lỗi/tình huống trong công việc (đăng nhập, dữ liệu, giao diện lạ...) */
export type Kind = 'system' | 'work' | 'info';

export interface LogEntry {
  id: number;
  ts: string;
  level: Level;
  kind: Kind;
  runId?: string;
  step?: string;
  msg: string;
  detail?: unknown;
}

export interface ScopedLogger {
  debug(msg: string, detail?: unknown): void;
  info(msg: string, detail?: unknown): void;
  warn(msg: string, detail?: unknown, kind?: Kind): void;
  error(msg: string, detail?: unknown, kind?: Kind): void;
  child(scope: { runId?: string; step?: string }): ScopedLogger;
}

const RING = 3000;

class LogHub extends EventEmitter {
  private entries: LogEntry[] = [];
  private nextId = 1;

  constructor() {
    super();
    this.setMaxListeners(100);
  }

  /** Nạp lại các dòng gần nhất của hôm nay để giao diện không trống sau khi khởi động lại. */
  load(): void {
    try {
      const f = this.file();
      if (!fs.existsSync(f)) return;
      const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-500);
      for (const l of lines) {
        try {
          const e = JSON.parse(l) as LogEntry;
          e.id = this.nextId++;
          this.entries.push(e);
        } catch { /* bỏ qua dòng hỏng */ }
      }
    } catch { /* không sao */ }
  }

  private file(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return path.join(dirs.logs, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.jsonl`);
  }

  write(e: Omit<LogEntry, 'id' | 'ts'>): LogEntry {
    const entry: LogEntry = { id: this.nextId++, ts: new Date().toISOString(), ...e };
    this.entries.push(entry);
    if (this.entries.length > RING) this.entries.splice(0, this.entries.length - RING);
    try {
      fs.appendFileSync(this.file(), JSON.stringify(entry) + '\n');
    } catch { /* ghi file lỗi thì vẫn giữ trong bộ nhớ */ }
    const tag = entry.kind === 'system' ? 'HỆ THỐNG' : entry.kind === 'work' ? 'CÔNG VIỆC' : 'INFO';
    // eslint-disable-next-line no-console
    console.log(`[${entry.ts.slice(11, 19)}] ${entry.level.toUpperCase().padEnd(5)} ${tag.padEnd(9)} ${entry.step ? entry.step + ' · ' : ''}${entry.msg}`);
    this.emit('entry', entry);
    return entry;
  }

  since(afterId: number, limit = 1000): LogEntry[] {
    const out = this.entries.filter((e) => e.id > afterId);
    return out.length > limit ? out.slice(out.length - limit) : out;
  }

  scoped(scope: { runId?: string; step?: string } = {}): ScopedLogger {
    const w = (level: Level, kind: Kind, msg: string, detail?: unknown) =>
      this.write({ level, kind, msg, detail, runId: scope.runId, step: scope.step });
    return {
      debug: (m, d) => w('debug', 'info', m, d),
      info: (m, d) => w('info', 'info', m, d),
      warn: (m, d, k = 'work') => w('warn', k, m, d),
      error: (m, d, k = 'system') => w('error', k, m, d),
      child: (s) => this.scoped({ ...scope, ...s }),
    };
  }
}

export const hub = new LogHub();
export const log = hub.scoped();
