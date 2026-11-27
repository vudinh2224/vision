import fs from 'node:fs';
import { WorkError, type RunContext, type StepFn } from '../engine/types';
import { donLabel } from '../util/don-label';
import { chuanHoaTen } from '../util/ten';
import type { RawRow, RawTable } from './don_dom';
import { dumpPage, parseNgay } from './don_read';
import { safeClick } from './guard';
import { assertNotices, assertSession, pollUntil, scope } from './util';

const lines = (s: string) => s.split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const stripPhone = (s: string) => s.replace(/^\(?\s*sdt\s*[\d. ]+\)?\s*/i, '').replace(/^[\d. ]{8,}\s*-\s*/, '').trim();

export function parseNguoiDungDon(cellText: string) {
  const ls = lines(cellText); const t = chuanHoaTen(ls[0] ?? '');
  const diaChi = stripPhone(ls.slice(1).join(' ')) || null;
  return { goc: t.hoTenGoc, hoTenChuanHoa: t.hoTenChuanHoa, khoaSoSanh: t.khoaSoSanh, daiDienUyQuyenCho: t.daiDienUyQuyenCho, diaChi };
}

const NHAN = ['Số hiệu', 'Ngày nhận', 'Ngày trên đơn', 'BA/QĐ', 'Thủ tục giải quyết', 'Thẩm phán', 'Đã nhận', 'Chưa chuyển', 'Ngày chuyển', 'Ghi chú', 'KQ GQ', 'Đã trả lại'];
const DONG_DAU = ['Số hiệu', 'Ngày nhận', 'Ngày trên đơn'];
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

/** Phân tích cột "Thông tin đơn" THEO NHÃN (không theo vị trí dòng). Nhãn lạ đầu dòng → chuaPhanTich. */
export function parseThongTinDon(cellText: string) {
  const vals: Record<string, string> = {}; const chuaPhanTich: string[] = []; let cur: string | null = null;
  for (const line of lines(cellText)) {
    const lead = DONG_DAU.find((n) => line.startsWith(n + ':'));
    if (lead) {
      const re = new RegExp(`(${DONG_DAU.join('|')}):`, 'g'); const idx: Array<{ k: string; at: number; end: number }> = [];
      for (let m = re.exec(line); m; m = re.exec(line)) idx.push({ k: m[1], at: m.index, end: m.index + m[0].length });
      idx.forEach((x, i) => { vals[x.k] = line.slice(x.end, i + 1 < idx.length ? idx[i + 1].at : undefined).trim(); });
      cur = null; continue;
    }
    const nhan = NHAN.find((n) => line.startsWith(n + ':'));
    if (nhan) { cur = nhan; vals[nhan] = line.slice(nhan.length + 1).trim(); continue; }
    if (cur === 'Ghi chú' || cur === 'KQ GQ') { vals[cur] = `${vals[cur]} ${line}`.trim(); continue; }
    if (/^[A-ZĐÀ-Ỹ][^:]{1,30}:/.test(line)) chuaPhanTich.push(line); else if (cur) vals[cur] = `${vals[cur]} ${line}`.trim(); else chuaPhanTich.push(line);
  }
  const ba = vals['BA/QĐ'] ? vals['BA/QĐ'].split(';').map((x) => x.trim()) : [];
  const so = ba.find((x) => /^Số\s/.test(x))?.replace(/^Số\s*/, '') ?? null; const ngay = ba.find((x) => /^Ngày\s*:/.test(x))?.replace(/^Ngày\s*:\s*/, '') ?? null;
  const toa = ba.find((x) => !/^Số\s/.test(x) && !/^Ngày\s*:/.test(x)) ?? null;
  const daNhan = vals['Đã nhận']; const chuaChuyen = vals['Chưa chuyển'];
  const daTraLaiText = vals['Đã trả lại'];
  return {
    soHieu: vals['Số hiệu'] || null, ngayNhan: parseNgay(vals['Ngày nhận']), ngayTrenDon: parseNgay(vals['Ngày trên đơn']),
    baQd: vals['BA/QĐ'] ? { so, ngay: parseNgay(ngay), toaAn: toa } : null, thuTucGiaiQuyet: vals['Thủ tục giải quyết'] || null, thamPhan: vals['Thẩm phán'] || null,
    chuyenDen: { trangThai: daNhan !== undefined ? 'da_nhan' : chuaChuyen !== undefined ? 'chua_chuyen' : null, nguyenVan: daNhan ?? chuaChuyen ?? null },
    ngayChuyen: parseNgay(vals['Ngày chuyển']), ghiChu: vals['Ghi chú'] || null, ketQuaGiaiQuyetTomTat: vals['KQ GQ'] || null,
    daTraLai: daTraLaiText !== undefined, lyDoTraLai: daTraLaiText || null,
    chuaPhanTich,
  };
}

const mapBanAn = (r: RawRow) => ({ stt: clean(r.cells[0]?.text), deNghiXemXet: r.cells[1]?.radioChecked === true, vuAn: clean(r.cells[2]?.text), loaiBaQd: clean(r.cells[3]?.text), giaiDoan: clean(r.cells[4]?.text), soBanAn: clean(r.cells[5]?.text), ngayBanAn: parseNgay(r.cells[6]?.text), toaRaBanAn: clean(r.cells[7]?.text), trangThaiBanAn: clean(r.cells[8]?.text) });
const mapKetQua = (r: RawRow) => { const n = parseNguoiDungDon(r.cells[3]?.text ?? ''); return { rowKey: r.key, deNghiXemXet: r.cells[1]?.radioChecked === true, loaiKetQua: clean(r.cells[2]?.text), nguoiDungDon: { goc: n.goc, hoTenChuanHoa: n.hoTenChuanHoa, khoaSoSanh: n.khoaSoSanh, daiDienUyQuyenCho: n.daiDienUyQuyenCho }, soVanBan: clean(r.cells[4]?.text), ngayKetQua: parseNgay(r.cells[5]?.text), toaAn: clean(r.cells[6]?.text) }; };
const mapDon = (r: RawRow) => {
  const nguoi = parseNguoiDungDon(r.cells[1]?.text ?? ''); const tt = parseThongTinDon(r.cells[2]?.text ?? '');
  const st = lines(r.cells[4]?.text ?? ''); const num = (re: RegExp) => st.map((l) => re.exec(l)?.[1]).find(Boolean) ?? null;
  const tao = r.cells[5]; const taoText = tao?.text ?? '';
  const link = r.cells[1]?.links.find((h) => /\/qla\/quan-ly-don\/chi-tiet\//.test(h));
  const tags = r.cells[4]?.tags ?? [];
  const daTraLai = tt.daTraLai || tags.some((t) => fold(t) === 'da tra lai');
  return {
    rowKey: r.key, urlChiTiet: link ? new URL(link, 'https://x.invalid').pathname : null, nguoiDungDon: { goc: nguoi.goc, hoTenChuanHoa: nguoi.hoTenChuanHoa, khoaSoSanh: nguoi.khoaSoSanh, daiDienUyQuyenCho: nguoi.daiDienUyQuyenCho },
    diaChi: nguoi.diaChi, ...tt, daTraLai, nguoiNhap: clean(r.cells[3]?.text) || null, tag: tags[0] ?? null, soThuLy: num(/^Số TL:\s*(.+)$/), ngayThuLy: parseNgay(num(/^Ngày TL:\s*(.+)$/) ?? ''),
    soVanBanDon: Number(num(/Văn bản của đơn \((\d+)\)/) ?? 0) || 0,
    thaoTac: { nutHienCo: tao?.buttons ?? [], dangDuocChonLamTrung: (tao?.buttons ?? []).some((b) => /^Hủy trùng$/i.test(b)) || /Trùng với đơn:/i.test(taoText), maDonTrung: /Trùng với đơn:\s*(\S+)/i.exec(taoText)?.[1] ?? null },
  };
};

const SIG = {
  banAn: (h: string[]) => h.includes('Vụ án') && h.includes('Loại BA/QĐ'),
  ketQua: (h: string[]) => h.includes('Loại kết quả') && h.includes('Người đứng đơn'),
  don: (h: string[]) => h.includes('Thông tin người đứng đơn') && h.includes('Thông tin đơn'),
};

export function parseRelated(tables: RawTable[]) {
  const pick = (sig: (h: string[]) => boolean) => tables.filter((t) => sig(t.header));
  const rows = (ts: RawTable[]) => ts.flatMap((t) => t.rows).filter((r) => !(r.cells.length <= 1));
  return {
    banAn: rows(pick(SIG.banAn)).map(mapBanAn), ketQuaGiaiQuyet: rows(pick(SIG.ketQua)).map(mapKetQua), don: rows(pick(SIG.don)).map(mapDon),
    thieuBang: (['banAn', 'ketQua', 'don'] as const).filter((k) => pick(SIG[k]).length === 0),
  };
}

/** Đọc cả các trang tiếp theo của bảng "Danh sách đơn liên quan" (nếu có phân trang) bằng safeClick vào phân trang của CHÍNH bảng đó. */
async function docNhieuTrang(ctx: RunContext, raw: Awaited<ReturnType<typeof dumpPage>>) {
  const max = ctx.settings.maxRelatedPages; let truncated = false;
  const don = raw.tables.find((t) => SIG.don(t.header)); if (!don) return { tables: raw.tables, truncated };
  let acc: RawRow[] = [...don.rows]; let page = 1; let more = don.hasNextPage;
  while (more) {
    if (page >= max) { truncated = true; ctx.log.warn(`Bảng đơn liên quan còn trang sau nhưng đã đạt giới hạn ${max} trang.`, undefined, 'work'); break; }
    const sc = await scope(ctx);
    const wrapper = sc.locator('.ant-table-wrapper').filter({ has: ctx.page.locator('th', { hasText: 'Thông tin đơn' }) }).first();
    const next = wrapper.locator('xpath=..').locator('li.ant-pagination-next:not(.ant-pagination-disabled) button').first();
    if (!(await next.count())) break;
    const before = acc.map((r) => r.key).join('|');
    await safeClick(ctx, next, { allow: ['.ant-pagination-next'] });
    page++;
    let fresh: RawRow[] = [];
    await pollUntil(ctx, 'bảng đơn liên quan chuyển trang', ctx.settings.stepTimeoutMs, async () => { await assertSession(ctx); await assertNotices(ctx); const r = await dumpPage(ctx.page); const t = r.tables.find((x) => SIG.don(x.header)); if (!t || !t.rows.length) return false; fresh = t.rows; more = t.hasNextPage; return t.rows.map((x) => x.key).join('|') !== before; });
    acc = [...acc, ...fresh.filter((r) => !acc.some((a) => a.key === r.key))];
  }
  return { tables: raw.tables.map((t) => (t === don ? { ...t, rows: acc } : t)), truncated };
}

export const read_related: StepFn = async (ctx) => {
  const raw = await dumpPage(ctx.page);
  const { tables, truncated } = await docNhieuTrang(ctx, raw);
  let r = parseRelated(tables);
  // Đơn đã chọn "đơn trùng" thì đơn đó phải có trong bảng liên quan; bảng có thể còn đang tải (hiện trống giả) → đọc lại vài lần.
  const idTrung = ctx.vars.don?.banAn?.idDonTrung ?? ctx.vars.don?.khieuNai?.idDonTrung ?? null;
  const label = donLabel(ctx.vars.don);
  if (idTrung && !r.don.some((d) => d.rowKey === idTrung)) {
    for (let i = 0; i < 8 && !r.don.some((d) => d.rowKey === idTrung); i++) {
      await ctx.sleep(1000); ctx.checkCancel();
      r = parseRelated((await docNhieuTrang(ctx, await dumpPage(ctx.page))).tables);
    }
    if (!r.don.some((d) => d.rowKey === idTrung)) ctx.log.warn(`Đơn ${label}: đơn trùng đã chọn không thấy trong bảng đơn liên quan (đã chờ 8 giây).`, undefined, 'work');
  }
  const canhBao: string[] = [];
  if (r.thieuBang.length === 3) canhBao.push('không thấy bảng liên quan nào (có thể không phải trang sửa đơn đầy đủ)');
  if (truncated) canhBao.push('bảng đơn liên quan chưa đọc hết (đạt giới hạn số trang)');
  const chua = r.don.filter((d) => d.chuaPhanTich.length).length; if (chua) canhBao.push(`${chua} hàng đơn liên quan có dòng chưa phân tích được (nhãn lạ)`);
  const dangChon = r.don.filter((d) => d.thaoTac.dangDuocChonLamTrung).length;
  for (const w of canhBao) ctx.log.warn(`Đơn ${label}: ${w}`, undefined, 'work');
  ctx.vars.lienQuan = { banAn: r.banAn, ketQuaGiaiQuyet: r.ketQuaGiaiQuyet, don: r.don, truncated, canhBao };
  const msg = `Đơn ${label}: ${r.banAn.length} bản án, ${r.ketQuaGiaiQuyet.length} kết quả giải quyết, ${r.don.length} đơn liên quan (đang chọn trùng: ${dangChon}), ${canhBao.length} cảnh báo.`;
  ctx.log.info(msg); return { message: msg };
};
