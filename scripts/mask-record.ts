/**
 * Che hồ sơ đơn trước khi gửi cho kiến trúc sư: thay MỌI chuỗi không nằm trong danh sách "an toàn" bằng mã giả có quy luật
 * (cùng giá trị gốc → cùng mã giả, nên quan hệ trùng/khớp vẫn nhìn thấy được). Giữ nguyên cấu trúc, ngày tháng, loại, trạng thái.
 * Dùng: npx tsx scripts/mask-record.ts <hoso.json> [<hoso-da-che.json>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Khóa mà giá trị chuỗi là cấu trúc/danh mục công khai (không phải dữ liệu cá nhân) nên được giữ. */
const SAFE_KEYS = new Set([
  'loaiForm', 'loaiHinhDon', 'hinhThucDon', 'hinhThucNhan', 'tuCach', 'loaiDoiTuong', 'gioiTinh', 'loaiBaQd', 'loaiAn', 'giaiDoan', 'trangThaiBanAn', 'loaiKetQua',
  'thuTucGiaiQuyet', 'capXetXu', 'noiChuyenDen', 'trangThaiDon', 'trangThaiThuLyDon', 'lyDoTraLaiDon', 'yKienChiDao', 'tag', 'trangThai', 'iso', 'raw', 'label', 'value',
  'docLuc', 'runId', 'flowId', 'phienBanBoDoc', 'toaAn', 'toaRaBanAn', 'toaXetXu', 'toaRaQuyetDinh', 'tomTatKetQuaDaLuu', 'donViChuyenDenNoiBo', 'nguyenVan', 'stt', 'heThongGoiYRaw',
  'canhBao', 'level', 'class', 'entryId', 'stepId', 'at', 'path', 'hanKhangNghiHienThi',
]);
const CATEGORY: Array<[RegExp, string]> = [
  [/^(hoTen|goc|khoaSoSanh|daiDien|nguoi|thamPhan|nguoiNhap)/i, 'NGUOI'], [/diaChi|chiTiet|tinh|huyen|xa$/i, 'DIACHI'],
  [/ghiChu|ketQua|tomTat|chuaPhanTich|thongTin|noiDung|vuAn/i, 'VANBAN'], [/hash|sha/i, 'HASH'], [/url|rowKey|id|ma|so/i, 'MA'],
];

export function maskRecord(input: unknown): unknown {
  const maps = new Map<string, Map<string, string>>();
  const fake = (cat: string, original: string) => {
    let m = maps.get(cat); if (!m) maps.set(cat, (m = new Map()));
    let f = m.get(original); if (!f) m.set(original, (f = `${cat}-${String(m.size + 1).padStart(3, '0')}`));
    return f;
  };
  const catOf = (key: string) => CATEGORY.find(([re]) => re.test(key))?.[1] ?? 'TEXT';
  const walk = (v: unknown, key: string, safe: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key, safe || SAFE_KEYS.has(key)));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x, k, safe && !/^(urlChiTiet|url|rowKey|urlDonId)$/.test(k))]));
    if (typeof v !== 'string' || v === '') return v;
    if (key === 'nutHienCo') return v.replace(/^(Chuyển cho)\s+.+$/i, '$1 [NGUOI]');
    if (/^(Chọn làm đơn trùng|Hủy trùng|Lấy thông tin)$/i.test(v)) return v;
    if (SAFE_KEYS.has(key) || safe) return v;
    return fake(catOf(key), v);
  };
  return walk(input, '', false);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [inp, out] = process.argv.slice(2);
  if (!inp) { console.error('Dùng: npx tsx scripts/mask-record.ts <hoso.json> [<hoso-da-che.json>]'); process.exit(2); }
  const masked = maskRecord(JSON.parse(fs.readFileSync(inp, 'utf8')));
  const dest = out ?? inp.replace(/\.json$/i, '') + '.da-che.json';
  fs.writeFileSync(dest, JSON.stringify(masked, null, 2));
  console.log(`Đã che hồ sơ → ${dest}`);
}
