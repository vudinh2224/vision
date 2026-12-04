import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const groups = ['base', 'session', 'menu', 'nav', 'list', 'notices', 'foreach', 'snapshot', 'ui', 'api', 'don_open', 'mock_edit', 'don_read', 'don_related', 'm2a_flow', 'm2b', 'telegram', 'ocr', 'luu_tam'];
const args = process.argv.slice(2);
const option = args.find((arg) => arg.startsWith('--only='));
const positional = args.filter((arg) => !arg.startsWith('--'));
const requested = (option?.slice(7) || positional.join(',') || process.env.QLTA_E2E_ONLY || groups.join(','))
  .split(',').map((name) => name.trim()).filter(Boolean);
const invalid = requested.filter((name) => !groups.includes(name));
if (invalid.length) {
  console.error(`[E2E] Nhóm không hợp lệ: ${invalid.join(', ')}. Nhóm hợp lệ: ${groups.join(', ')}.`);
  process.exitCode = 2;
} else {
  const bail = args.includes('--bail');
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'e2e.ts');
  const results = [];
  const overall = Date.now();
  console.log(`[E2E] Chạy nhóm: ${requested.join(', ')}`);
  for (const group of requested) {
    const started = Date.now();
    console.log(`\n[E2E] --- Nhóm ${group} ---`);
    if (['nav', 'notices', 'ui'].includes(group)) {
      console.log(`[E2E:${group}] Chưa có kiểm thử trong test/e2e.ts.`);
      results.push({ group, ok: true, ms: Date.now() - started, note: 'chưa có' });
      continue;
    }
    const child = spawn(process.execPath, ['--import', 'tsx', file], { stdio: 'inherit', env: { ...process.env, QLTA_E2E_WORKER: group } });
    const code = await new Promise((resolve) => child.on('exit', (value) => resolve(value ?? 1)));
    const result = { group, ok: code === 0, ms: Date.now() - started, note: code === 0 ? '' : `mã thoát ${code}` };
    results.push(result);
    if (!result.ok && bail) break;
  }
  console.log('\n[E2E] Tổng kết nhóm');
  for (const result of results) console.log(`  ${result.ok ? 'ĐẠT' : 'HỎNG'}  ${result.group.padEnd(10)} ${(result.ms / 1000).toFixed(1)}s ${result.note}`);
  console.log(`[E2E] Tổng thời gian: ${((Date.now() - overall) / 1000).toFixed(1)}s`);
  if (results.some((result) => !result.ok)) process.exitCode = 1;
}
