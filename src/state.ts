import fs from 'node:fs';
import { files } from './paths';

/**
 * Trạng thái bền vững nhỏ, dùng chủ yếu để CHỐNG KHÓA TÀI KHOẢN:
 * nếu đăng nhập sai liên tiếp quá ngưỡng, chương trình sẽ không tự thử lại
 * cho đến khi bạn đổi tài khoản/mật khẩu hoặc bấm "Mở khóa".
 */
export interface AppState {
  consecutiveBadLogins: number;
  lastBadLoginAt?: string;
}

export const MAX_BAD_LOGINS = 2;

export function loadState(): AppState {
  try {
    if (fs.existsSync(files.state)) return { consecutiveBadLogins: 0, ...JSON.parse(fs.readFileSync(files.state, 'utf8')) };
  } catch { /* dùng mặc định */ }
  return { consecutiveBadLogins: 0 };
}

export function saveState(s: AppState): void {
  fs.writeFileSync(files.state, JSON.stringify(s, null, 2));
}

export function isLoginLocked(): boolean {
  return loadState().consecutiveBadLogins >= MAX_BAD_LOGINS;
}

export function recordBadLogin(): AppState {
  const s = loadState();
  s.consecutiveBadLogins += 1;
  s.lastBadLoginAt = new Date().toISOString();
  saveState(s);
  return s;
}

export function resetBadLogins(): void {
  saveState({ consecutiveBadLogins: 0 });
}
