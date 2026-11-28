import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { findAlwaysBlockingFlagsForRule, findBlockingFlagsForRule, suggestWithDrafts } from './engine';
import { computeFacts } from './facts';
import { loadNhanXacNhan, loadParams, loadRules, loadTruthMap } from './loader';
import { thucTe } from './truth';
import type { CaRecord, Rule, WhenCondition } from './types';
import { evalWhen, getPath } from './when';

function formatTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function displayValue(value: unknown, pathName: string): string {
  if (pathName.includes('nguoi') && typeof value !== 'boolean' && typeof value !== 'number') return '[đã ẩn]';
  if (value === undefined) return 'không có';
  if (value === null) return 'rỗng';
  if (typeof value === 'string') return JSON.stringify(value.slice(0, 160));
  return JSON.stringify(value);
}

function describeLeaf(cond: Extract<WhenCondition, { path: string }>, facts: Record<string, unknown>): string {
  const actual = getPath(facts, cond.path);
  const expected = cond.op === 'exists' ? 'có giá trị' : displayValue(cond.value, cond.path);
  return `${cond.path} ${cond.op} ${expected} (thực tế: ${displayValue(actual, cond.path)})`;
}

/** Liệt kê các lá điều kiện làm một luật không khớp, không in dữ liệu người dân. */
export function explainFailedWhen(cond: WhenCondition, facts: Record<string, unknown>, ruleId: string): string[] {
  if (evalWhen(cond, facts, ruleId)) return [];
  if ('all' in cond) return cond.all.flatMap((part) => explainFailedWhen(part, facts, ruleId));
  if ('any' in cond) {
    return [`Không thỏa bất kỳ nhánh nào: ${cond.any.flatMap((part) => explainFailedWhen(part, facts, ruleId)).join('; ')}`];
  }
  if ('not' in cond) return [`Phủ định không đúng vì điều kiện bên trong đang đúng: ${describeCondition(cond.not, facts, ruleId)}`];
  return [describeLeaf(cond, facts)];
}

function describeCondition(cond: WhenCondition, facts: Record<string, unknown>, ruleId: string): string {
  if ('all' in cond || 'any' in cond || 'not' in cond) return explainFailedWhen(cond, facts, ruleId).join('; ');
  return describeLeaf(cond, facts);
}

function findCaseFiles(casesDir: string): string[] {
  if (!fs.existsSync(casesDir)) throw new Error(`Không tìm thấy thư mục sổ ca: ${casesDir}`);
  return fs.readdirSync(casesDir)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort()
    .map((name) => path.join(casesDir, name));
}

function readMatches(casesDir: string, terms: string[]): CaRecord[] {
  const wanted = terms.map((term) => term.trim()).filter(Boolean);
  const found: CaRecord[] = [];
  for (const file of findCaseFiles(casesDir)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const record = parsed as CaRecord;
    const maDon = record?.don?.tieuDe?.maDon?.trim() ?? '';
    const uuid = record?.don?.urlDonId?.trim() ?? '';
    if (wanted.some((term) => maDon === term || uuid.startsWith(term))) found.push(record);
  }
  return found;
}

function renderRule(rule: Rule, facts: Record<string, unknown>, flags: Parameters<typeof findBlockingFlagsForRule>[1]): string[] {
  if (!evalWhen(rule.when, facts, rule.id)) {
    return [`- ${rule.id}: không khớp. Sai: ${explainFailedWhen(rule.when, facts, rule.id).join('; ')}`];
  }
  const blocked = [...new Set([...findAlwaysBlockingFlagsForRule(rule, flags), ...findBlockingFlagsForRule(rule, flags)])];
  return blocked.length
    ? [`- ${rule.id}: khớp điều kiện nhưng bị chặn bởi: ${blocked.join(', ')}.`]
    : [`- ${rule.id}: khớp.`];
}

/** Bảng đơn liên quan đã ẩn danh: không in tên người, nội dung, người nhập. */
function renderRelated(record: CaRecord): string[] {
  const rows = Array.isArray(record?.lienQuan?.don) ? record.lienQuan!.don! : [];
  const ba = (record as any).don?.banAn ?? (record as any).banAn;
  const curSo = String(ba?.soBanAnQd ?? '').trim();
  const curNgay = String(ba?.ngayBanAnQd?.iso ?? '').trim();
  const out = [`Đơn liên quan (${rows.length}, đã ẩn danh):`];
  rows.forEach((d: any, i: number) => {
    const relSo = String(d?.baQd?.so ?? '').trim();
    const relNgay = String(d?.baQd?.ngay?.iso ?? '').trim();
    const cungBa = !relSo && !relNgay ? 'không rõ' : (relSo === curSo && (!relNgay || relNgay === curNgay) ? 'cùng' : 'khác');
    out.push(
      `  #${i + 1} tag=${d?.tag ?? 'rỗng'} | thủ tục=${d?.thuTucGiaiQuyet ?? 'rỗng'} | ngày nhận=${d?.ngayNhan?.iso ?? 'rỗng'}`
      + ` | bản án=${cungBa} | KQ GQ=${d?.ketQuaGiaiQuyetTomTat ?? 'không'} | đã trả lại=${Boolean(d?.daTraLai)}`,
    );
  });
  return out;
}

function renderCase(record: CaRecord): string {
  const params = loadParams();
  const { rules, phien_ban_luat } = loadRules();
  const truth = thucTe(record, loadNhanXacNhan(), loadTruthMap());
  const facts = computeFacts(record, params);
  const suggestions = suggestWithDrafts(record, rules, params, { phien_ban_luat });
  const maDon = record.don?.tieuDe?.maDon?.trim() || 'không có số hiệu';
  const uuid = record.don?.urlDonId?.trim() || 'không có UUID';
  const lines = [
    `CA: ${maDon} [${uuid.slice(0, 8)}]`,
    `Nhãn thật: ${truth.nhan}${truth.chi_tiet ? ` (${truth.chi_tiet})` : ''}${truth.xac_nhan_boi_phong ? ' [Phong xác nhận]' : ''}`,
    `co_ban_scan: ${String(facts.co_ban_scan)}`,
    `thu_tuc: ${facts.thu_tuc ?? 'không rõ'}`,
    `cap_xet_xu: ${facts.cap_xet_xu ?? 'không rõ'}`,
    'Facts tóm tắt:',
    JSON.stringify(suggestions.goi_y_ca_luat_nhap.facts_tom_tat, null, 2),
    ...renderRelated(record),
    `Toàn bộ cờ: ${facts.canh_bao_hoi.length ? facts.canh_bao_hoi.join(', ') : '(không có)'}`,
    'Kết quả từng luật:',
    ...rules.flatMap((rule) => renderRule(rule, facts as unknown as Record<string, unknown>, facts.canh_bao_hoi)),
    `Gợi ý cuối (gồm luật nháp): ${suggestions.goi_y_ca_luat_nhap.huong}${suggestions.goi_y_ca_luat_nhap.chi_tiet ? ` (${suggestions.goi_y_ca_luat_nhap.chi_tiet})` : ''}`,
    `Luật khớp: ${suggestions.goi_y_ca_luat_nhap.luat_khop.join(', ') || '(không có)'}`,
    'Lý do:',
    ...suggestions.goi_y_ca_luat_nhap.ly_do.map((reason) => `- ${reason}`),
  ];
  return lines.join('\n');
}

export function runSoiCa(opts: { terms: string[]; casesDir?: string; outDir?: string; now?: Date }): { outputPath: string; text: string } {
  const casesDir = path.resolve(opts.casesDir ?? dirs.cases);
  const matches = readMatches(casesDir, opts.terms);
  const foundKeys = new Set(matches.flatMap((record) => [record.don?.tieuDe?.maDon?.trim(), record.don?.urlDonId?.trim().slice(0, 8)]).filter(Boolean));
  const missing = opts.terms.filter((term) => !foundKeys.has(term));
  const sections = [
    'SOI CA (OFFLINE — KHÔNG MỞ TRÌNH DUYỆT, KHÔNG GỌI MẠNG)',
    `Thư mục sổ ca: ${casesDir}`,
    '',
    ...(matches.length ? matches.map((record) => renderCase(record)) : ['Không tìm thấy ca nào khớp mã đơn hoặc tiền tố UUID đã yêu cầu.']),
    ...(missing.length ? ['', `Không tìm thấy ca: ${missing.join(', ')}.`] : []),
    '',
  ];
  const text = sections.join('\n\n');
  const outDir = path.resolve(opts.outDir ?? dirs.backtest);
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `soi-ca-${formatTimestamp(opts.now)}.txt`);
  fs.writeFileSync(outputPath, text, 'utf8');
  return { outputPath, text };
}

function parseArgs(argv: string[]): { terms: string[]; casesDir?: string } {
  const terms: string[] = [];
  let casesDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--thu-muc') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('Thiếu đường dẫn sau tham số --thu-muc.');
      casesDir = value;
    } else if (arg.startsWith('--thu-muc=')) {
      casesDir = arg.slice('--thu-muc='.length);
      if (!casesDir) throw new Error('Thiếu đường dẫn trong tham số --thu-muc=.');
    } else if (arg.startsWith('--')) {
      throw new Error(`Tham số không hỗ trợ: ${arg}`);
    } else {
      terms.push(arg);
    }
  }
  if (!terms.length) throw new Error('Cần nhập ít nhất một mã đơn hoặc 8 ký tự đầu UUID.');
  return { terms, casesDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = runSoiCa(args);
    console.log(result.text);
    console.log(`Đã ghi file soi ca: ${result.outputPath}`);
  } catch (err) {
    console.error(`[SOI CA] Lỗi: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
