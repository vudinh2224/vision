import fs from 'node:fs';
import path from 'node:path';
import { dirs, files } from '../paths';
import { WorkError, type RunContext, type StepFn } from '../engine/types';
import { assertSession, pollUntil, readTabCounters, recordCaseUuids, rowKeys, scope, waitTableReady } from './util';

export interface ParsedRow {
  rowKey: string;
  stt: string;
  maDon: string;
  soHieu: string;
  nguoiGui: string;
  diaChi: string;
  ngayTrenDon: string;
  ngayToaNhan: string;
  hinhThucDon: string;
  hinhThucTiepNhan: string;
  quaHanGiaiQuyet: boolean;
  hanKhangNghi: string;
  hanKhangNghiGhiChu: string;
  soBaQd: string;
  ngayBaQd: string;
  toaRaBaQd: string;
  thuTucGiaiQuyet: string;
  trangThai: string;
  nguoiXuLy: string;
  coNutSua: boolean;
  /** Toàn bộ chữ của hàng – dùng để tra lỗi khi giao diện đổi. */
  raw: string;
}

const first = (re: RegExp, s: string): string => (re.exec(s)?.[1] ?? '').trim();

const normTrangThai = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Kiểm tra trạng thái hàng có nằm trong danh sách bỏ qua không (không phân biệt hoa/thường, bỏ khoảng trắng thừa, giữ dấu). */
export function khopTrangThai(trangThai: string, boQuaTrangThai: string[], boQuaTrangThaiRong = false): boolean {
  const n = normTrangThai(trangThai);
  if (!n) return boQuaTrangThaiRong;
  return boQuaTrangThai.some((x) => normTrangThai(x) === n);
}

function readUuidSet(filePath: string): Set<string> {
  try {
    if (!fs.existsSync(filePath)) return new Set();
    const arr = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.map((x: any) => (typeof x === 'string' ? x : String(x?.urlDonId ?? ''))).filter(Boolean));
  } catch {
    return new Set();
  }
}

/** Tách thông tin từ chữ hiển thị của một hàng (đã kiểm chứng trên cấu trúc DOM của bản chụp thật). */
export function parseRowText(rowKey: string, cells: string[], raw: string, coNutSua: boolean): ParsedRow {
  const ba = first(/Số BA\/QĐ:\s*(.+)/, raw);
  const m = /^(.*?)\s+-\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+-\s+(.*)$/.exec(ba);
  const han = /Hạn kháng nghị:\s*(\d{1,2}\/\d{1,2}\/\d{4})(?:\s*\(([^)]*)\))?/.exec(raw);
  const statusCell = (cells[5] ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  return {
    rowKey,
    stt: (cells[1] ?? '').trim(),
    maDon: first(/Mã đơn:\s*([0-9A-Za-z_-]+?)(?=\s|Số hiệu:|$)/, raw),
    soHieu: first(/Số hiệu:\s*(\S+)/, raw),
    nguoiGui: first(/Người gửi:\s*(.+)/, raw),
    diaChi: first(/Địa chỉ:\s*(.+)/, raw),
    ngayTrenDon: first(/Ngày trên đơn:\s*(\d{1,2}\/\d{1,2}\/\d{4})/, raw),
    ngayToaNhan: first(/Ngày tòa nhận:\s*(\d{1,2}\/\d{1,2}\/\d{4})/, raw),
    hinhThucDon: first(/Hình thức đơn:\s*(.+)/, raw),
    hinhThucTiepNhan: first(/Hình thức tiếp nhận:\s*(.+)/, raw),
    quaHanGiaiQuyet: /vượt quá hạn giải quyết/i.test(raw),
    hanKhangNghi: han?.[1] ?? '',
    hanKhangNghiGhiChu: han?.[2] ?? '',
    soBaQd: m ? m[1].trim() : ba,
    ngayBaQd: m ? m[2] : '',
    toaRaBaQd: m ? m[3].replace(/\)\s*$/, '').trim() : '',
    thuTucGiaiQuyet: first(/Thủ tục giải quyết:\s*(.+)/, raw),
    trangThai: statusCell[0] ?? '',
    nguoiXuLy: first(/Xử lý:\s*(.+)/, cells[6] ?? raw),
    coNutSua,
    raw: raw.replace(/\s*\n\s*/g, ' | ').trim(),
  };
}

async function readRows(ctx: RunContext): Promise<ParsedRow[]> {
  const sc = await scope(ctx);
  const rows = await sc.locator('tr.ant-table-row[data-row-key]').evaluateAll((trs) =>
    trs.map((tr) => ({
      key: tr.getAttribute('data-row-key') ?? '',
      cells: Array.from(tr.querySelectorAll(':scope > td')).map((td) => (td as HTMLElement).innerText),
      raw: (tr as HTMLElement).innerText,
      edit: !!tr.querySelector('button[aria-label="Sửa đơn"]'),
    })),
  );
  return rows.map((r) => parseRowText(r.key, r.cells, r.raw, r.edit));
}

async function readCounters(ctx: RunContext): Promise<Record<string, number>> {
  const txt = await (await scope(ctx)).innerText().catch(() => '');
  const out: Record<string, number> = {};
  for (const m of txt.matchAll(/(Tổng số|Đơn của tôi|Chờ xử lý|Đang xử lý|Đã xử lý)\s*\((\d+)\)/g)) {
    if (!(m[1] in out)) out[m[1]] = Number(m[2]);
  }
  return out;
}

/** Duyệt toàn bộ các trang của bảng hiện tại, thu thập mọi hàng. Không thay đổi dữ liệu trên hệ thống (chỉ đọc). */
export const collect_rows: StepFn = async (ctx, params) => {
  const maxPages = Math.min(Number(params.maxPages ?? ctx.settings.maxPages), ctx.settings.maxPages);
  const all: ParsedRow[] = [];
  const seen = new Set<string>();
  let page = 1;
  let warned = false;
  const pre = params.soHieuPrefix ? String(params.soHieuPrefix) : '';
  const minMaDonLen = Number.isFinite(Number(params.maDonToiThieuChuSo)) && Number(params.maDonToiThieuChuSo) > 0
    ? Math.floor(Number(params.maDonToiThieuChuSo))
    : 0;
  const isShortMaDon = (r: ParsedRow): boolean => {
    if (minMaDonLen <= 0) return false;
    const alnumLen = (r.maDon ?? '').replace(/[^0-9A-Za-z]/g, '').length;
    return alnumLen > 0 && alnumLen < minMaDonLen;
  };
  const boQuaTrangThai = Array.isArray(params.boQuaTrangThai) ? params.boQuaTrangThai.map(String) : [];
  const boQuaTrangThaiRong = Boolean(params.boQuaTrangThaiRong);
  // Bỏ qua theo cột "Hình thức đơn" ngay ở danh sách (so chuỗi con, không phân biệt hoa thường), vd ["kèm CV"]:
  // loại đơn Vision chưa hỗ trợ thì khỏi mở + OCR (mỗi đơn ~1–2 phút) rồi mới bỏ qua.
  const boQuaHinhThuc = Array.isArray(params.boQuaHinhThucDon) ? params.boQuaHinhThucDon.map((x: unknown) => String(x).toLowerCase().normalize('NFC')).filter(Boolean) : [];
  const khopHinhThuc = (r: ParsedRow) => boQuaHinhThuc.some((x) => String(r.hinhThucDon ?? '').toLowerCase().normalize('NFC').includes(x));
  // Ngược lại: CHỈ lấy các hình thức đơn này (dùng cho flow khảo sát một loại đơn).
  const chiLayHinhThuc = Array.isArray(params.chiLayHinhThucDon) ? params.chiLayHinhThucDon.map((x: unknown) => String(x).toLowerCase().normalize('NFC')).filter(Boolean) : [];
  const ngoaiChiLay = (r: ParsedRow) => chiLayHinhThuc.length > 0 && !chiLayHinhThuc.some((x) => String(r.hinhThucDon ?? '').toLowerCase().normalize('NFC').includes(x));
  const khongXemDuocSet = params.boQuaDaLay ? readUuidSet(path.join(dirs.data, 'cases-khong-xem-duoc.json')) : new Set<string>();
  const heCuSet = params.boQuaDaLay ? readUuidSet(path.join(dirs.data, 'cases-he-cu.json')) : new Set<string>();
  const wanted = (r: ParsedRow) =>
    (!pre || r.soHieu.startsWith(pre)) &&
    !isShortMaDon(r) &&
    !khopTrangThai(r.trangThai, boQuaTrangThai, boQuaTrangThaiRong) &&
    !khopHinhThuc(r) && !ngoaiChiLay(r) &&
    (!params.boQuaDaLay || (!fs.existsSync(path.join(dirs.cases, `${r.rowKey}.json`)) && !khongXemDuocSet.has(r.rowKey) && !heCuSet.has(r.rowKey)));

  ctx.vars.truncated = false; // bắt đầu lại từ đầu mỗi lần (kể cả khi bị thử lại sau hết phiên)
  const counters = await readCounters(ctx);
  ctx.vars.counters = counters;
  const activeAtStart = await (await scope(ctx)).locator('.ant-tabs-tab-active').first().getAttribute('data-node-key').catch(() => null);
  const targetTab = String(params.tab ?? activeAtStart ?? ctx.vars.activeTab ?? '');
  if (targetTab) ctx.vars.activeTab = targetTab;

  for (;;) {
    ctx.checkCancel();
    await assertSession(ctx);
    const { empty } = await waitTableReady(ctx, { tabKey: targetTab });
    if (!empty) {
      const rows = await readRows(ctx);
      let added = 0;
      for (const r of rows) {
        if (!r.rowKey || seen.has(r.rowKey)) continue;
        seen.add(r.rowKey);
        all.push(r);
        added++;
        if (!r.maDon && !warned) {
          warned = true;
          ctx.log.warn('Có hàng không đọc được "Mã đơn" – giao diện bảng có thể đã đổi. Xem cột "raw" trong kết quả để kiểm tra.', { sample: r.raw.slice(0, 200) }, 'work');
        }
      }
      ctx.log.info(`Trang ${page}: ${rows.length} hàng (mới ${added}).`);
      if (params.stopAfterKept && all.filter(wanted).length >= Number(params.stopAfterKept)) { ctx.vars.truncated = true; break; }
      if (rows.length > 0 && added === 0) {
        ctx.log.warn(`Trang ${page} không có hàng mới – dừng để tránh lặp.`, undefined, 'work');
        break;
      }
    } else {
      ctx.log.info(`Trang ${page}: danh sách trống.`);
    }

    if (page >= maxPages) {
      if (params.stopAfterKept && all.filter(wanted).length < Number(params.stopAfterKept)) {
        ctx.log.warn(`Đã đạt giới hạn ${maxPages} trang nhưng mới giữ ${all.filter(wanted).length}/${params.stopAfterKept} đơn (tăng "Số trang tối đa" trong Cài đặt nếu muốn duyệt sâu hơn).`, undefined, 'work');
      } else {
        ctx.log.warn(`Đã đạt giới hạn ${maxPages} trang (đặt trong Cài đặt) – chưa chắc đã lấy hết.`, undefined, 'work');
      }
      ctx.vars.truncated = true;
      break;
    }
    const next = (await scope(ctx)).locator('li.ant-pagination-next:not(.ant-pagination-disabled)').first();
    if ((await next.count()) === 0) break;
    const before = await rowKeys(ctx);
    await next.locator('button, a').first().click();
    page++;
    await pollUntil(ctx, `chuyển sang trang ${page}`, ctx.settings.stepTimeoutMs, async () => {
      if ((await (await scope(ctx)).locator('.ant-spin-spinning:visible').count()) > 0) return false;
      const now = await rowKeys(ctx);
      return now.length > 0 && now.join('|') !== before.join('|');
    }).catch((e) => {
      if (e instanceof WorkError && e.code === 'timeout') {
        throw new WorkError('pagination_stuck', `Bấm "trang sau" nhưng bảng không đổi (trang ${page}).`, undefined, 'error');
      }
      throw e;
    });
  }

  ctx.vars.rows = all;
  ctx.vars.rowCount = all.length;
  const activeTab = await (await scope(ctx))
    .locator('.ant-tabs-tab-active').first().getAttribute('data-node-key').catch(() => null);
  const resolvedTab = targetTab || activeTab || '';
  const expected = resolvedTab ? ((await readTabCounters(ctx))[resolvedTab] ?? null) : null;
  const radioAll = await (await scope(ctx))
    .locator('label.ant-radio-wrapper-checked input[value="TAT_CA"]').count().then((n) => n > 0).catch(() => true);
  ctx.vars.activeTab = activeTab ?? (resolvedTab || null);
  const listVerified = expected !== null && ((expected === all.length) || (expected === 0 && all.length === 0));
  ctx.vars.counter = expected;
  ctx.vars.listVerified = listVerified;
  if (activeTab === 'cho-xu-ly' && radioAll && expected !== null && all.length < expected && !ctx.vars.truncated) {
    throw new WorkError('list_count_mismatch', `Nhãn tab báo ${expected} đơn nhưng chỉ đọc được ${all.length} dòng.`, { expected, actual: all.length }, 'error');
  }
  if (expected !== null && all.length > expected) ctx.log.warn(`Đọc được ${all.length} dòng, lớn hơn bộ đếm tab (${expected}); cần kiểm tra lại giao diện.`, undefined, 'work');

  const trangThaiDaThay: Record<string, number> = {};
  for (const r of all) {
    const key = r.trangThai.trim() || '(trống)';
    trangThaiDaThay[key] = (trangThaiDaThay[key] ?? 0) + 1;
  }

  // Chỉ giữ đơn theo tiền tố số hiệu (nếu có), mã đơn tối thiểu, lọc trạng thái và chưa có trong sổ ca (data/cases) khi được yêu cầu.
  let daCoTrongSo = 0;
  let conChuaLayTrongDanhSach = 0;
  const hasFilter = Boolean(pre || minMaDonLen > 0 || params.boQuaDaLay || boQuaTrangThai.length > 0 || boQuaTrangThaiRong || boQuaHinhThuc.length > 0 || chiLayHinhThuc.length > 0);
  if (hasFilter) {
    const totalRead = all.length;
    const kept = all.filter(wanted);
    if (boQuaHinhThuc.length > 0) ctx.log.info(`Bỏ qua ${all.filter(khopHinhThuc).length} đơn theo hình thức đơn (${(params.boQuaHinhThucDon as unknown[]).map(String).join(', ')}) ngay ở danh sách.`);
    if (minMaDonLen > 0) {
      const shortRows = all.filter((r) => isShortMaDon(r));
      if (shortRows.length > 0) {
        recordCaseUuids(path.join(dirs.data, 'cases-he-cu.json'), shortRows.map((r) => r.rowKey));
      }
      ctx.log.info(`Bỏ qua ${shortRows.length} đơn hệ cũ (mã đơn ngắn) ngay ở danh sách.`);
    }
    if (boQuaTrangThai.length > 0 || boQuaTrangThaiRong) {
      let boQuaTt = 0;
      let boQuaRong = 0;
      for (const r of all) {
        if (!normTrangThai(r.trangThai)) {
          if (boQuaTrangThaiRong) boQuaRong++;
        } else if (khopTrangThai(r.trangThai, boQuaTrangThai, false)) {
          boQuaTt++;
        }
      }
      const ttSummary = Object.entries(trangThaiDaThay).map(([k, v]) => `${k}: ${v}`).join(', ');
      ctx.log.info(`Bỏ qua ${boQuaTt + boQuaRong} đơn (trạng thái: ${boQuaTt}, rỗng: ${boQuaRong}); giữ ${kept.length}; trạng thái đã thấy: ${ttSummary}.`);
    }
    if (params.boQuaDaLay) {
      daCoTrongSo = all.filter((r) => (!pre || r.soHieu.startsWith(pre)) && !isShortMaDon(r) && !khopTrangThai(r.trangThai, boQuaTrangThai, boQuaTrangThaiRong) && (fs.existsSync(path.join(dirs.cases, `${r.rowKey}.json`)) || khongXemDuocSet.has(r.rowKey) || heCuSet.has(r.rowKey))).length;
    }
    const isHugeTotal = targetTab === 'tong-so' || (expected !== null && expected > 10000);
    conChuaLayTrongDanhSach = expected !== null && expected > totalRead ? kept.length + (expected - totalRead) : kept.length;
    if (isHugeTotal) {
      ctx.log.info(
        `Đã lấy ${kept.length} đơn trong ${totalRead} đơn đầu danh sách (mới nhất)${expected !== null ? ` (tổng toàn hệ thống ${expected})` : ''}${params.boQuaDaLay ? `; bỏ qua ${daCoTrongSo} đơn đã lưu/không xem được` : ''}.`,
      );
    } else {
      ctx.log.info(
        `Giữ lại ${kept.length}/${totalRead} đơn${pre ? ` có số hiệu bắt đầu bằng "${pre}"` : ''}${params.boQuaDaLay ? `, chưa có trong sổ ca (bỏ qua ${daCoTrongSo} đơn đã lưu${expected !== null && expected > totalRead ? `; còn khoảng ${conChuaLayTrongDanhSach} đơn chưa lấy` : ctx.vars.truncated ? '; còn đơn ở trang sau chưa duyệt hết' : ''})` : ''}.`,
      );
    }
    all.length = 0; all.push(...kept); ctx.vars.rows = all; ctx.vars.rowCount = all.length;
  }

  // lưu kết quả của lần chạy
  const runDir = path.join(dirs.runs, ctx.runId);
  fs.mkdirSync(runDir, { recursive: true });
  const payload = {
    runId: ctx.runId, flowId: ctx.flowId, at: new Date().toISOString(),
    counters, counter: expected, listVerified, truncated: !!ctx.vars.truncated, trangThaiDaThay, rowCount: all.length, rows: all,
  };
  fs.writeFileSync(path.join(runDir, 'rows.json'), JSON.stringify(payload, null, 2));
  fs.writeFileSync(files.lastRun, JSON.stringify(payload, null, 2));
  return {
    message: params.boQuaDaLay
      ? `Thu thập xong ${all.length} đơn mới qua ${page} trang (bỏ qua ${daCoTrongSo} đã lưu${ctx.vars.truncated ? ', còn đơn chưa lấy' : ''}).`
      : `Thu thập xong ${all.length} đơn qua ${page} trang.`,
  };
};
