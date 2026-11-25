import { spawn } from 'node:child_process';
import { seedFlows } from './flows';
import { hub, log } from './logger';
import { ensureDirs } from './paths';
import { loadSettings } from './settings';
import { startServer } from './server';
import { telegramBot } from './telegram';

ensureDirs();
hub.load();
seedFlows();

process.on('uncaughtException', (e) => log.error(`Lỗi chưa bắt (uncaughtException): ${e.message}`, { stack: e.stack }, 'system'));
process.on('unhandledRejection', (e) => log.error(`Lỗi chưa bắt (unhandledRejection): ${(e as Error)?.message ?? String(e)}`, { stack: (e as Error)?.stack }, 'system'));

const { port, url } = await startServer(Number(process.env.QLTA_PORT ?? 4747));
const s = loadSettings();
log.info(`Vision đã sẵn sàng tại ${url.split('#')[0]} (cổng ${port}). Trình duyệt tự động: ${s.browserChannel}.`);
if (!s.username || !s.passwordEnc) log.warn('Chưa cấu hình tên đăng nhập/mật khẩu – vào mục Cài đặt để nhập.', undefined, 'info');
telegramBot.start();

if (!process.env.QLTA_NO_OPEN) {
  const opener =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] :
    process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(opener[0] as string, opener[1] as string[], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    log.warn(`Không tự mở được trình duyệt. Hãy mở địa chỉ này thủ công: ${url}`, undefined, 'info');
  }
}
console.log(`\n  Giao diện điều khiển: ${url}\n  (Giữ cửa sổ này mở. Đóng cửa sổ = tắt chương trình.)\n`);
