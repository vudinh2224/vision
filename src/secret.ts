import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { files } from './paths';

/**
 * Mã hóa mật khẩu để lưu trong settings.json.
 * - Windows: DPAPI (PowerShell ConvertFrom-SecureString) -> chỉ giải mã được bởi
 *   chính tài khoản Windows này, trên chính máy này.
 * - Hệ điều hành khác (chỉ để phát triển/kiểm thử): AES-256-GCM với khóa cục bộ.
 */

const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
const PS_ENC =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  "$s=ConvertTo-SecureString -String $env:QLTA_SECRET -AsPlainText -Force;" +
  "ConvertFrom-SecureString -SecureString $s";
const PS_DEC =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  "$s=ConvertTo-SecureString -String $env:QLTA_SECRET;" +
  "$b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s);" +
  "try{[Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)}";

function runPs(script: string, secret: string): string {
  const out = execFileSync('powershell.exe', [...PS, script], {
    env: { ...process.env, QLTA_SECRET: secret },
    encoding: 'utf8',
    windowsHide: true,
  });
  return out.replace(/\r?\n$/, '');
}

function devKey(): Buffer {
  if (fs.existsSync(files.devKey)) return Buffer.from(fs.readFileSync(files.devKey, 'utf8'), 'hex');
  const k = crypto.randomBytes(32);
  fs.writeFileSync(files.devKey, k.toString('hex'), { mode: 0o600 });
  return k;
}

export function encryptSecret(plain: string): string {
  if (process.platform === 'win32' && process.env.QLTA_TEST !== '1') return 'dpapi:' + runPs(PS_ENC, plain);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', devKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'dev:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export function decryptSecret(blob: string): string {
  if (blob.startsWith('dpapi:')) {
    if (process.platform !== 'win32') throw new Error('Mật khẩu được mã hóa bằng Windows, không giải mã được trên hệ điều hành này.');
    return runPs(PS_DEC, blob.slice(6));
  }
  if (blob.startsWith('dev:')) {
    const raw = Buffer.from(blob.slice(4), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', devKey(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }
  throw new Error('Định dạng mật khẩu đã lưu không hợp lệ.');
}
