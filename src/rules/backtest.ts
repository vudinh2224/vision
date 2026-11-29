import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { suggest } from './engine';
import { computeFacts } from './facts';
import { loadNhanXacNhan, loadParams, loadRules, loadTruthMap, type RulesLoadOptions } from './loader';
import { thucTe } from './truth';
import type {
  CaRecord,
  CanhBaoHoiCode,
  FactsTomTat,
  HuongXuLy,
  Rule,
  ThucTeKetQua,
  ThucTeNhan,
} from './types';

export type LoaiKetQuaSo = 'khop' | 'lech' | 'dung_cho_can_hoi' | 'bo_sot' | 'chua_xu_ly' | 'loai_tru' | 'di_san_he_cu' | 'he_cu_khong_scan';

export interface BacktestCaseResult {
  file: string;
  ma_don: string | null;
  url_don_id: string | null;
  thuc_te: ThucTeKetQua;
  goi_y: {
    huong: HuongXuLy;
    chi_tiet?: string;
    so_nguoi_can_nhap?: number;
    ly_do: string[];
    luat_khop: string[];
    canh_bao_hoi: CanhBaoHoiCode[];
    facts_tom_tat: FactsTomTat;
    phien_ban_luat: string;
  };
  doi_chieu_he_thong: {
    co_idDonTrung: boolean;
    co_thongTinDonTrung: boolean;
    coThoiHanKN: string | null;
    hanKhangNghiHienThi: string | null;
  };
  ket_qua_so: LoaiKetQuaSo;
  chi_tiet_khop: boolean | null;
  coBanScan: boolean | null;
  canh_bao_du_lieu: string[];
  canh_bao_doc: string[];
  don_lien_quan_soi: Array<{ tag: string | null; thu_tuc: string | null; co_ket_qua_giai_quyet: boolean }>;
}

export interface RuleAccuracyStat {
  id: string;
  huong: HuongXuLy;
  trang_thai: Rule['trang_thai'];
  so_ca_khop: number;
  so_dung_huong: number;
  so_sai: number;
  so_bi_chan: number;
  ti_le_dung_phan_tram: number | null;
  ma_don_sai: string[];
}

export interface BacktestSummary {
  thoi_gian: string;
  thu_muc_ca: string[];
  thu_muc_ra: string;
  phien_ban_luat: string;
  so_luat_da_duyet: number;
  so_luat_nhap: number;
  tong_file_json: number;
  so_file_hong: number;
  so_trung_lap_url_don_id: number;
  so_chua_xu_ly: number;
  so_loai_tru: number;
  so_di_san_he_cu: number;
  so_he_cu_khong_scan: number;
  so_chua_phan_loai: number;
  tong_ca_doi_chieu: number;
  khop: number;
  khop_chi_tiet_trung: number;
  tong_trung_khop_huong: number;
  lech: number;
  dung_cho_can_hoi: number;
  bo_sot: number;
  co_ban_scan: { co: number; khong: number; chua_ro: number };
}

export interface BacktestReport {
  tom_tat: BacktestSummary;
  ma_tran: Record<string, Record<HuongXuLy, number>>;
  do_chinh_xac_theo_luat: RuleAccuracyStat[];
  mau_theo_huong: Record<string, { so_ca: number; mau_nho: boolean }>;
  file_hong: Array<{ file: string; loi: string }>;
  gia_tri_da_gap: {
    loaiKetQua: Record<string, number>;
    tagLienQuan: Record<string, number>;
    thuTucGiaiQuyet: Record<string, number>;
    noiChuyenDen: Record<string, number>;
    trangThaiDon: Record<string, number>;
    trangThaiThuLyDon: Record<string, number>;
    donViChuyenDenNoiBo: Record<string, number>;
    loaiAn: Record<string, number>;
    lyDoTraLaiDon: Record<string, number>;
    loaiForm: Record<string, number>;
    capXetXu: Record<string, number>;
  };
  ca: BacktestCaseResult[];
}

const TRUTH_ORDER: Exclude<ThucTeNhan, 'chua_xu_ly' | 'loai_tru' | 'di_san_he_cu'>[] = [
  'trung',
  'thu_ly_moi',
  'tra_lai',
  'chua_du_dieu_kien',
  'chuyen_ngoai',
  'luu_theo_doi',
  'khac',
  'chua_phan_loai',
];
const SUGGEST_ORDER: HuongXuLy[] = ['trung', 'thu_ly_moi', 'tra_lai', 'chua_du_dieu_kien', 'chuyen_ngoai', 'can_hoi'];
const COVERED_TRUTH = new Set<ThucTeNhan>(['trung', 'thu_ly_moi', 'tra_lai', 'chua_du_dieu_kien', 'chuyen_ngoai']);
const SMALL_SAMPLE_LIMIT = 10;

export function formatBacktestTimestamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}`;
}

function inc(map: Record<string, number>, val: string | null | undefined): void {
  const s = (val ?? '').trim();
  const key = s || '(rỗng)';
  map[key] = (map[key] ?? 0) + 1;
}

export function getCoBanScan(record: CaRecord | null | undefined): boolean | null {
  const bs = record?.don?.banScan;
  if (!bs || typeof bs !== 'object') return null;
  return Boolean(bs.coKhungXem && !bs.coThongBaoKhongTaiDuoc);
}

export function formatCoBanScanLabel(v: boolean | null): string {
  return v === true ? 'có' : v === false ? 'không' : 'chưa rõ';
}

export function compareCase(truth: ThucTeKetQua, huong: HuongXuLy, goiYChiTiet?: string): { loai: LoaiKetQuaSo; chiTietKhop: boolean | null } {
  if (truth.nhan === 'chua_xu_ly') return { loai: 'chua_xu_ly', chiTietKhop: null };
  if (truth.nhan === 'loai_tru') return { loai: 'loai_tru', chiTietKhop: null };
  if (truth.nhan === 'di_san_he_cu') return { loai: 'di_san_he_cu', chiTietKhop: null };
  if (COVERED_TRUTH.has(truth.nhan)) {
    if (huong === truth.nhan) {
      let chiTietKhop: boolean | null = null;
      if (truth.nhan === 'trung' && truth.chi_tiet && truth.chi_tiet !== 'khong_ro_ket_qua') {
        chiTietKhop = truth.chi_tiet === goiYChiTiet;
      }
      if (truth.nhan === 'chuyen_ngoai' && truth.chi_tiet) {
        chiTietKhop = truth.chi_tiet === goiYChiTiet;
      }
      return { loai: 'khop', chiTietKhop };
    }
    if (huong === 'can_hoi') return { loai: 'bo_sot', chiTietKhop: null };
    return { loai: 'lech', chiTietKhop: null };
  }
  return { loai: huong === 'can_hoi' ? 'dung_cho_can_hoi' : 'lech', chiTietKhop: null };
}

function formatCountMap(title: string, map: Record<string, number>): string[] {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
  if (entries.length === 0) return [`  - ${title}: (không có)`];
  return [
    `  - ${title}:`,
    ...entries.map(([k, v]) => `      + ${k}: ${v}`),
  ];
}

function formatMatrix(matrix: Record<string, Record<HuongXuLy, number>>): string[] {
  const colW = 19;
  const rowW = 20;
  const header = 'Thật \\ Gợi ý'.padEnd(rowW) + SUGGEST_ORDER.map((c) => c.padStart(colW)).join('');
  const sep = '-'.repeat(rowW + colW * SUGGEST_ORDER.length);
  const rows = TRUTH_ORDER.map((t) => {
    const r = matrix[t];
    return t.padEnd(rowW) + SUGGEST_ORDER.map((c) => String(r[c] ?? 0).padStart(colW)).join('');
  });
  return [header, sep, ...rows];
}

function formatCaseLine(c: BacktestCaseResult): string[] {
  // Mã đơn: "<số hiệu hoặc 'không số hiệu'> [8 ký tự uuid]"
  const shortUuid = c.url_don_id ? c.url_don_id.slice(0, 8) : c.file.slice(0, 8);
  const maDonDisplay = c.ma_don ? `${c.ma_don} [${shortUuid}]` : `không số hiệu [${shortUuid}]`;
  const xacNhan = c.thuc_te.xac_nhan_boi_phong ? ' [nhãn do Phong xác nhận]' : '';
  const thucTeText = (c.thuc_te.chi_tiet ? `${c.thuc_te.nhan} (${c.thuc_te.chi_tiet})` : c.thuc_te.nhan) + xacNhan;
  const goiYText = c.goi_y.chi_tiet ? `${c.goi_y.huong} (${c.goi_y.chi_tiet})` : c.goi_y.huong;
  const lines = [
    `  * ${maDonDisplay} (coBanScan=${formatCoBanScanLabel(c.coBanScan)})`,
    `    - Thật: ${thucTeText}${c.thuc_te.ly_do ? ` — ${c.thuc_te.ly_do}` : ''}`,
    `    - Gợi ý: ${goiYText} | Luật khớp: ${c.goi_y.luat_khop.join(', ') || '(không có)'}`,
    `    - Lý do: ${c.goi_y.ly_do.join(' ; ') || '(không có)'}`,
    `    - Cờ cần hỏi: ${c.goi_y.canh_bao_hoi.join(', ') || '(không có)'}`,
  ];
  if (c.doi_chieu_he_thong.co_idDonTrung || c.doi_chieu_he_thong.coThoiHanKN || c.doi_chieu_he_thong.hanKhangNghiHienThi) {
    lines.push(
      `    - Đối chiếu hệ thống (chỉ tham khảo): idDonTrung=${c.doi_chieu_he_thong.co_idDonTrung ? 'có' : 'không'}, coThoiHanKN=${c.doi_chieu_he_thong.coThoiHanKN ?? 'null'}, hanKN=${c.doi_chieu_he_thong.hanKhangNghiHienThi ?? 'null'}`,
    );
  }
  return lines;
}

function formatRelatedForMissedCase(c: BacktestCaseResult): string[] {
  if (!c.don_lien_quan_soi.length) return ['    - Đơn liên quan (soi): (không có)'];
  return [
    '    - Đơn liên quan (soi, không gồm tên):',
    ...c.don_lien_quan_soi.map((d, i) =>
      `      + #${i + 1}: tag=${d.tag ?? '(trống)'} | thủ tục=${d.thu_tuc ?? '(trống)'} | KQ GQ=${d.co_ket_qua_giai_quyet ? 'có' : 'không'}`),
  ];
}

/** Tạo nội dung báo cáo văn bản thuần bằng tiếng Việt (tuyệt đối không chứa họ tên/địa chỉ/nội dung đơn). */
export function renderBaoCao(report: BacktestReport, rules: Rule[]): string {
  const s = report.tom_tat;
  const nhapCount = rules.filter((r) => r.trang_thai === 'nhap').length;
  const duyetCount = rules.filter((r) => r.trang_thai === 'da_duyet').length;

  const lechCases = report.ca.filter((c) => c.ket_qua_so === 'lech');
  const boSotCases = report.ca.filter((c) => c.ket_qua_so === 'bo_sot');
  const khopCases = report.ca.filter((c) => c.ket_qua_so === 'khop');
  const loaiTruCases = report.ca.filter((c) => c.ket_qua_so === 'loai_tru');
  const diSanCases = report.ca.filter((c) => c.ket_qua_so === 'di_san_he_cu');
  const heCuCases = report.ca.filter((c) => c.ket_qua_so === 'he_cu_khong_scan' || c.coBanScan === false);
  const heCuVaDiSanCases = report.ca.filter((c) => c.ket_qua_so === 'di_san_he_cu' || c.ket_qua_so === 'he_cu_khong_scan');
  const choDuyetThuLyCases = report.ca.filter((c) => c.ket_qua_so === 'chua_xu_ly' && /chờ duyệt thụ lý/i.test(String(c.thuc_te.chi_tiet ?? '') + ' ' + String(c.thuc_te.ly_do ?? '')));
  const unclassifiedCases = report.ca.filter((c) => c.thuc_te.nhan === 'chua_phan_loai' && c.ket_qua_so !== 'he_cu_khong_scan');
  const uncoveredTruths = TRUTH_ORDER.filter((t) => !COVERED_TRUTH.has(t));
  const giaHanCases = report.ca.filter((c) => c.goi_y.facts_tom_tat.da_tung_nop_trong_nam_dau);

  // Mẫu số chính: ca có scan (hoặc chưa rõ scan), không loại trừ, không di sản, không chưa xử lý
  const evaluatedExclHeCu = report.ca.filter(
    (c) => c.ket_qua_so !== 'chua_xu_ly' && c.ket_qua_so !== 'loai_tru' && c.ket_qua_so !== 'di_san_he_cu' && c.ket_qua_so !== 'he_cu_khong_scan' && c.coBanScan !== false,
  );
  const pctStr = (n: number, denom: number) => (denom > 0 ? ` (${Math.round((n / denom) * 100)}%)` : '');

  // Ma trận chuyển ngoài chi tiết (trên mẫu số)
  const chuyenNgoaiThuc = report.ca.filter(
    (c) => c.thuc_te.nhan === 'chuyen_ngoai' && c.ket_qua_so !== 'chua_xu_ly' && c.ket_qua_so !== 'loai_tru' && c.ket_qua_so !== 'di_san_he_cu' && c.ket_qua_so !== 'he_cu_khong_scan' && c.coBanScan !== false,
  );
  const toaKhacThuc = chuyenNgoaiThuc.filter((c) => c.thuc_te.chi_tiet === 'toa_khac');
  const ngoaiToaAnThuc = chuyenNgoaiThuc.filter((c) => c.thuc_te.chi_tiet === 'ngoai_toa_an');

  // Cờ chặn trong ca bỏ sót
  const cochansBoSot: Record<string, number> = {};
  const cochansThucTeHuong: Record<string, Record<string, number>> = {};
  for (const c of boSotCases) {
    for (const co of c.goi_y.canh_bao_hoi) {
      cochansBoSot[co] = (cochansBoSot[co] ?? 0) + 1;
      if (!cochansThucTeHuong[co]) cochansThucTeHuong[co] = {};
      const h = c.thuc_te.nhan;
      cochansThucTeHuong[co][h] = (cochansThucTeHuong[co][h] ?? 0) + 1;
    }
  }

  const fold = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

  const out: string[] = [
    `Mẫu số ${s.tong_ca_doi_chieu} / tổng ${s.tong_file_json} ca`,
    'BÁO CÁO BACKTEST BỘ LUẬT GỢI Ý XỬ LÝ ĐƠN (OFFLINE)',
    '====================================================',
    `Thời gian chạy   : ${s.thoi_gian}`,
    `Thư mục sổ ca    : ${s.thu_muc_ca.join(' ; ')}`,
    `Phiên bản luật   : ${s.phien_ban_luat} (${rules.length} luật: ${duyetCount} đã duyệt, ${nhapCount} nháp)`,
    '',
    '1. TÓM TẮT',
    `  - Tổng file JSON đọc được : ${s.tong_file_json} (lỗi hỏng: ${s.so_file_hong}, trùng urlDonId bỏ qua: ${s.so_trung_lap_url_don_id})`,
    `  - Đơn chưa xử lý (loại)   : ${s.so_chua_xu_ly}${choDuyetThuLyCases.length ? ` (gồm ${choDuyetThuLyCases.length} ca "Chờ duyệt thụ lý" loại tạm)` : ''}`,
    `  - Đơn loại trừ (xác nhận) : ${s.so_loai_tru}`,
    `  - Di sản hệ cũ (loại mẫu) : ${s.so_di_san_he_cu}`,
    `  - Đơn hệ cũ (không scan)  : ${heCuCases.length} ca — KHÔNG tính vào ma trận chính và khớp/lệch/bỏ sót`,
    `  - Ca chưa phân loại truth : ${s.so_chua_phan_loai}`,
    `  - Mẫu số đối chiếu chính  : ${s.tong_ca_doi_chieu} / tổng ${s.tong_file_json} ca (đều không tính hệ cũ/di sản/loại trừ)`,
    `  - Khớp hướng              : ${s.khop}${pctStr(s.khop, s.tong_ca_doi_chieu)}${s.tong_trung_khop_huong ? ` (trong đó trùng khớp chi tiết: ${s.khop_chi_tiet_trung}/${s.tong_trung_khop_huong})` : ''}`,
    `  - LỆCH (cần xem gấp)      : ${s.lech}${pctStr(s.lech, s.tong_ca_doi_chieu)}`,
    `  - Đúng chỗ cần hỏi (định nghĩa: thật ∉ COVERED_TRUTH và engine nói can_hoi) : ${s.dung_cho_can_hoi}${pctStr(s.dung_cho_can_hoi, s.tong_ca_doi_chieu)}`,
    `  - Bỏ sót (cần hỏi)        : ${s.bo_sot}${pctStr(s.bo_sot, s.tong_ca_doi_chieu)}`,
    `  - Nhãn coBanScan          : có=${s.co_ban_scan.co}, không=${s.co_ban_scan.khong}, chưa rõ=${s.co_ban_scan.chua_ro}`,
    '',
    '2. MA TRẬN ĐỐI CHIẾU (HÀNG = THẬT, CỘT = GỢI Ý)',
    ...formatMatrix(report.ma_tran).map((l) => `  ${l}`),
    '',
    '2b. ĐỘ CHÍNH XÁC THEO TỪNG LUẬT (mẫu số bỏ ca hệ cũ)',
    ...report.do_chinh_xac_theo_luat.map((r) => {
      const pct = r.ti_le_dung_phan_tram === null ? 'n/a' : `${r.ti_le_dung_phan_tram}%`;
      const saiList = r.ma_don_sai.length ? ` | mã đơn sai: ${r.ma_don_sai.join(', ')}` : '';
      const chanText = r.so_bi_chan ? ` | bị chặn bởi cờ: ${r.so_bi_chan}` : '';
      return `  * ${r.id} (${r.huong}, ${r.trang_thai}): khớp=${r.so_ca_khop}, đúng=${r.so_dung_huong}, sai=${r.so_sai} (${pct})${chanText}${saiList}`;
    }),
    '',
    `2c. CẢNH BÁO MẪU NHỎ (NGƯỠNG < ${SMALL_SAMPLE_LIMIT} CA THẬT)`,
    ...TRUTH_ORDER.map((t) => {
      const info = report.mau_theo_huong[t];
      return info.mau_nho
        ? `  - ${t}: ${info.so_ca} ca → mẫu quá nhỏ, chưa kết luận`
        : `  - ${t}: ${info.so_ca} ca`;
    }),
    '',
    '2d. NHÓM THẬT CHUYỂN NGOÀI (chi tiết)',
    `  - Tổng chuyen_ngoai thật  : ${chuyenNgoaiThuc.length}`,
    `  - Nhóm toa_khac           : ${toaKhacThuc.length} ca`,
    ...(toaKhacThuc.length > 0 ? [`    + Engine đúng hướng  : ${toaKhacThuc.filter((c) => c.ket_qua_so === 'khop').length}`,
      `    + Engine sai           : ${toaKhacThuc.filter((c) => c.ket_qua_so === 'lech').length}`,
      `    + Engine hỏi (bỏ sót) : ${toaKhacThuc.filter((c) => c.ket_qua_so === 'bo_sot').length}`,
      ...(() => {
        const wrongNoi: string[] = [];
        for (const c of toaKhacThuc.filter((c) => c.ket_qua_so === 'khop')) {
          const thucNoiNhan = (c.thuc_te as any).noi_nhan as string | undefined;
          const goiNoiNhan = (c.goi_y as any).noi_nhan as string | undefined;
          if (thucNoiNhan && goiNoiNhan && fold(thucNoiNhan) !== fold(goiNoiNhan)) {
            wrongNoi.push(`      * ${c.ma_don ?? c.url_don_id}: gợi ý="${goiNoiNhan}" ≠ thật="${thucNoiNhan}"`);
          }
        }
        return wrongNoi.length > 0 ? [`    + Khớp hướng nhưng sai tên tòa nhận:`, ...wrongNoi] : [];
      })(),
    ] : []),
    `  - Nhóm ngoai_toa_an       : ${ngoaiToaAnThuc.length} ca`,
    ...(ngoaiToaAnThuc.length > 0 ? [
      `    + Engine đúng hướng  : ${ngoaiToaAnThuc.filter((c) => c.ket_qua_so === 'khop').length}`,
      `    + Engine sai           : ${ngoaiToaAnThuc.filter((c) => c.ket_qua_so === 'lech').length}`,
      `    + Engine hỏi (bỏ sót) : ${ngoaiToaAnThuc.filter((c) => c.ket_qua_so === 'bo_sot').length}`,
    ] : []),
    '',
    `3. DANH SÁCH CA LỆCH (${lechCases.length})`,
    ...(lechCases.length ? lechCases.flatMap(formatCaseLine) : ['  (Không có ca lệch)']),
    '',
    `4. DANH SÁCH CA BỎ SÓT — ENGINE NÓI CẦN HỎI (${boSotCases.length})`,
    ...(boSotCases.length ? boSotCases.flatMap((c) => [...formatCaseLine(c), ...formatRelatedForMissedCase(c)]) : ['  (Không có ca bỏ sót)']),
    '',
    `4b. CỜ CHẶN NHIỀU NHẤT TRONG CÁC CA BỎ SÓT`,
    ...(() => {
      const sorted = Object.entries(cochansBoSot).sort((a, b) => b[1] - a[1]);
      if (sorted.length === 0) return ['  (Không có ca bỏ sót)'];
      return sorted.map(([co, cnt]) => {
        const theoHuong = cochansThucTeHuong[co] ?? {};
        const huongStr = Object.entries(theoHuong).map(([h, n]) => `${h}:${n}`).join(', ');
        return `  - ${co}: ${cnt} ca (thật → ${huongStr || '?'})`;
      });
    })(),
    '',
    `5. TÓM TẮT CA KHỚP (${khopCases.length})`,
    ...(khopCases.length
      ? khopCases.map((c) => {
          const shortUuid = c.url_don_id ? c.url_don_id.slice(0, 8) : c.file.slice(0, 8);
          const maDonDisplay = c.ma_don ? `${c.ma_don} [${shortUuid}]` : `không số hiệu [${shortUuid}]`;
          const xacNhan = c.thuc_te.xac_nhan_boi_phong ? ' | nhãn do Phong xác nhận' : '';
          const giaHan = c.goi_y.facts_tom_tat.da_tung_nop_trong_nam_dau ? ' | có đơn năm đầu' : '';
          return `  * ${maDonDisplay}: thật=${c.thuc_te.nhan}${c.thuc_te.chi_tiet ? `(${c.thuc_te.chi_tiet})` : ''} → gợi ý=${c.goi_y.huong}${c.goi_y.chi_tiet ? `(${c.goi_y.chi_tiet})` : ''} [${c.goi_y.luat_khop.join(',')}${giaHan}${xacNhan}] (coBanScan=${formatCoBanScanLabel(c.coBanScan)})`;
        })
      : ['  (Chưa có ca khớp)']),
    ...(loaiTruCases.length
      ? [
          '',
          `5b. CA LOẠI TRỪ KHỎI MẪU SỐ (${loaiTruCases.length})`,
          ...loaiTruCases.map((c) => {
            const shortUuid = c.url_don_id ? c.url_don_id.slice(0, 8) : c.file.slice(0, 8);
            const maDonDisplay = c.ma_don ? `${c.ma_don} [${shortUuid}]` : `không số hiệu [${shortUuid}]`;
            return `  * ${maDonDisplay}: nhãn do Phong xác nhận = loai_tru — ${c.thuc_te.ly_do ?? ''}`;
          }),
        ]
      : []),
    ...(heCuVaDiSanCases.length
      ? [
          '',
          `5c. Đơn hệ cũ / di sản (không đưa vào độ chính xác) (${heCuVaDiSanCases.length} ca)`,
          ...(() => {
            const heCuByTruth: Record<string, number> = {};
            for (const c of heCuVaDiSanCases) {
              heCuByTruth[c.thuc_te.nhan] = (heCuByTruth[c.thuc_te.nhan] ?? 0) + 1;
            }
            return Object.entries(heCuByTruth)
              .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))
              .map(([h, n]) => `  - ${h}: ${n} ca`);
          })(),
        ]
      : []),
    '',
    '6. GIÁ TRỊ ĐÃ GẶP TRONG DỮ LIỆU (KÈM SỐ LẦN)',
    ...formatCountMap('loaiKetQua (bảng kết quả giải quyết)', report.gia_tri_da_gap.loaiKetQua),
    ...formatCountMap('tag đơn liên quan', report.gia_tri_da_gap.tagLienQuan),
    ...formatCountMap('thuTucGiaiQuyet', report.gia_tri_da_gap.thuTucGiaiQuyet),
    ...formatCountMap('noiChuyenDen', report.gia_tri_da_gap.noiChuyenDen),
    ...formatCountMap('trangThaiDon', report.gia_tri_da_gap.trangThaiDon),
    ...formatCountMap('trangThaiThuLyDon', report.gia_tri_da_gap.trangThaiThuLyDon),
    ...formatCountMap('donViChuyenDenNoiBo', report.gia_tri_da_gap.donViChuyenDenNoiBo),
    ...formatCountMap('loaiAn', report.gia_tri_da_gap.loaiAn),
    ...formatCountMap('lyDoTraLaiDon', report.gia_tri_da_gap.lyDoTraLaiDon),
    ...formatCountMap('loaiForm', report.gia_tri_da_gap.loaiForm),
    ...formatCountMap('capXetXu', report.gia_tri_da_gap.capXetXu),
    '',
    '7. ĐIỀU CHƯA XÁC MINH / GIẢ ĐỊNH ĐÃ DÙNG',
    '  - Biên thời hạn 1/3/5 năm: giả định "<= cùng ngày tháng của năm sau" là còn trong hạn (29/02 cộng sang năm không nhuận lấy 28/02).',
    '  - Ngày gửi đơn khi nhận Điện tử hoặc Trực tiếp: tạm dùng ngayTiepNhan.',
    '  - Tách nhiều người trong ô người đứng đơn của bảng đơn liên quan theo dấu phẩy/chấm phẩy (chưa kiểm chứng đủ trên nhiều ca thật).',
    '  - Kết quả VKS đang giải quyết (ket_qua_vks_dang_giai_quyet): luôn false vì chưa chốt tên loaiKetQua của VKS (xem mục 6 để xác nhận).',
    `  - Cờ da_tung_nop_trong_nam_dau (nộp trong 1 năm đầu để xét mốc 5 năm): kích hoạt ở ${giaHanCases.length} ca (${giaHanCases.map((c) => c.ma_don ?? c.url_don_id ?? c.file).join(', ') || 'không có'}).`,
    `  - Nhãn "Chờ duyệt thụ lý": tạm xếp nhóm chua_xu_ly (loại tạm khỏi mẫu số, ${choDuyetThuLyCases.length} ca) vì chưa cấp số, chờ Trưởng/Phó phòng duyệt — cần Phong xác nhận.`,
    '',
    `7b. CA CHƯA ĐƯỢC PHÂN LOẠI (${unclassifiedCases.length})`,
    '  Ghi chú: cần Phong cho nghĩa của trangThaiThuLyDon chưa có trong bảng ánh xạ.',
    ...(unclassifiedCases.length
      ? unclassifiedCases.map((c) => {
          const shortUuid = c.url_don_id ? c.url_don_id.slice(0, 8) : c.file.slice(0, 8);
          const maDonDisplay = c.ma_don ? `${c.ma_don} [${shortUuid}]` : `không số hiệu [${shortUuid}]`;
          return `  * ${maDonDisplay}: chi_tiet=${c.thuc_te.chi_tiet ?? '(rỗng)'}${c.thuc_te.ly_do ? ` — ${c.thuc_te.ly_do}` : ''}`;
        })
      : ['  (Không có ca chưa phân loại)']),
    '',
    '7c. CA CHƯA CÓ LUẬT (NHÓM THẬT CHƯA PHỦ BỞI BỘ LUẬT)',
    ...uncoveredTruths.map((t) => {
      const cnt = report.mau_theo_huong[t]?.so_ca ?? 0;
      const dungHoi = report.ma_tran[t]?.can_hoi ?? 0;
      const lechCnt = cnt - dungHoi;
      return `  - ${t}: ${cnt} ca (engine trả can_hoi=${dungHoi}, lệch=${lechCnt})`;
    }),
    `  - di_san_he_cu (đã loại khỏi mẫu số): ${diSanCases.length} ca`,
    '',
    '8. CẢNH BÁO DỮ LIỆU & FILE HỎNG',
  ];

  if (report.file_hong.length) {
    out.push('  - File JSON hỏng:');
    for (const f of report.file_hong) out.push(`      + ${f.file}: ${f.loi}`);
  } else {
    out.push('  - File JSON hỏng: không có.');
  }

  const dataWarns = report.ca.filter((c) => c.canh_bao_du_lieu.length > 0 || c.canh_bao_doc.length > 0);
  if (dataWarns.length) {
    out.push(`  - Ca có cảnh báo dữ liệu/đọc đơn (${dataWarns.length}):`);
    for (const c of dataWarns) {
      const shortUuid = c.url_don_id ? c.url_don_id.slice(0, 8) : c.file.slice(0, 8);
      const maDonDisplay = c.ma_don ? `${c.ma_don} [${shortUuid}]` : `không số hiệu [${shortUuid}]`;
      const tags = [...c.canh_bao_du_lieu, ...c.canh_bao_doc.map((w) => `[đọc] ${w}`)];
      out.push(`      + ${maDonDisplay}: ${tags.join(' | ')}`);
    }
  } else {
    out.push('  - Cảnh báo dữ liệu/đọc đơn: không có.');
  }

  return out.join('\n') + '\n';
}

/** Chạy backtest offline trên một hoặc nhiều thư mục sổ ca (gộp theo `urlDonId`), xuất `ketqua.json` và `bao-cao.txt`. */
export function runBacktest(opts: {
  casesDir?: string;
  casesDirs?: string[];
  outDir?: string;
  rulesLoadOpts?: RulesLoadOptions;
} = {}): { report: BacktestReport; reportText: string; outDir: string } {
  const inputDirs = (opts.casesDirs?.length ? opts.casesDirs : [opts.casesDir ?? dirs.cases]).map((d) => path.resolve(d));
  for (const d of inputDirs) {
    if (!fs.existsSync(d)) {
      throw new Error(`Không tìm thấy thư mục sổ ca: ${d}`);
    }
  }

  const params = loadParams(opts.rulesLoadOpts);
  const { rules, phien_ban_luat } = loadRules(opts.rulesLoadOpts);
  const truthMap = loadTruthMap(opts.rulesLoadOpts);
  const nhanXacNhanMap = loadNhanXacNhan(opts.rulesLoadOpts?.nhanXacNhanPath);

  const outDir = path.resolve(opts.outDir ?? path.join(dirs.backtest, formatBacktestTimestamp()));
  fs.mkdirSync(outDir, { recursive: true });

  const fileHong: Array<{ file: string; loi: string }> = [];
  const caResults: BacktestCaseResult[] = [];
  const seenUrlDonIds = new Set<string>();
  let tongFileJson = 0;
  let soTrungLap = 0;

  const matrix: Record<string, Record<HuongXuLy, number>> = {};
  for (const t of TRUTH_ORDER) {
    matrix[t] = { trung: 0, thu_ly_moi: 0, tra_lai: 0, chua_du_dieu_kien: 0, chuyen_ngoai: 0, can_hoi: 0 };
  }

  const counts = {
    loaiKetQua: {} as Record<string, number>,
    tagLienQuan: {} as Record<string, number>,
    thuTucGiaiQuyet: {} as Record<string, number>,
    noiChuyenDen: {} as Record<string, number>,
    trangThaiDon: {} as Record<string, number>,
    trangThaiThuLyDon: {} as Record<string, number>,
    donViChuyenDenNoiBo: {} as Record<string, number>,
    loaiAn: {} as Record<string, number>,
    lyDoTraLaiDon: {} as Record<string, number>,
    loaiForm: {} as Record<string, number>,
    capXetXu: {} as Record<string, number>,
  };

  let soChuaXuLy = 0;
  let soLoaiTru = 0;
  let soDiSanHeCu = 0;
  let soChuaPhanLoai = 0;
  let khop = 0;
  let khopChiTietTrung = 0;
  let tongTrungKhopHuong = 0;
  let lech = 0;
  let dungChoCanHoi = 0;
  let boSot = 0;

  for (const casesDir of inputDirs) {
    const jsonFiles = fs.readdirSync(casesDir).filter((f) => f.toLowerCase().endsWith('.json')).sort();
    for (const file of jsonFiles) {
      tongFileJson++;
      const labelFile = inputDirs.length > 1 ? `${path.basename(casesDir)}/${file}` : file;
      const full = path.join(casesDir, file);
      let parsed: unknown;
      try {
        parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      } catch (err) {
        fileHong.push({ file: labelFile, loi: (err as Error).message });
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fileHong.push({ file: labelFile, loi: 'Nội dung JSON không phải đối tượng hồ sơ ca.' });
        continue;
      }

      const record = parsed as CaRecord;
      const don = record.don;
      const urlDonId = (don?.urlDonId ?? '').trim() || null;
      if (urlDonId) {
        if (seenUrlDonIds.has(urlDonId)) {
          soTrungLap++;
          continue;
        }
        seenUrlDonIds.add(urlDonId);
      }

      // Thống kê giá trị đã gặp (thuần danh mục/trạng thái, tuyệt đối không lấy họ tên/địa chỉ/nội dung)
      inc(counts.loaiForm, don?.loaiForm);
      inc(counts.thuTucGiaiQuyet, don?.thongTinChung?.thuTucGiaiQuyet);
      inc(counts.noiChuyenDen, don?.xuLy?.noiChuyenDen);
      inc(counts.trangThaiDon, don?.xuLy?.trangThaiDon);
      inc(counts.trangThaiThuLyDon, don?.xuLy?.trangThaiThuLyDon);
      inc(counts.donViChuyenDenNoiBo, don?.xuLy?.donViChuyenDenNoiBo);
      inc(counts.lyDoTraLaiDon, don?.xuLy?.lyDoTraLaiDon);
      inc(counts.loaiAn, don?.banAn?.loaiAn ?? don?.khieuNai?.loaiAn);
      inc(counts.capXetXu, don?.banAn?.capXetXu);
      for (const kq of record.lienQuan?.ketQuaGiaiQuyet ?? []) inc(counts.loaiKetQua, kq?.loaiKetQua);
      for (const ld of record.lienQuan?.don ?? []) {
        inc(counts.tagLienQuan, ld?.tag);
        inc(counts.thuTucGiaiQuyet, ld?.thuTucGiaiQuyet);
      }

      const facts = computeFacts(record, params);
      const truth = thucTe(record, nhanXacNhanMap, truthMap);
      const s = suggest(record, rules, params, { phien_ban_luat, baoGomLuatNhap: true });
      const cmp = compareCase(truth, s.huong, s.chi_tiet);
      const coBanScan = getCoBanScan(record);
      let ketQuaSo: LoaiKetQuaSo = cmp.loai;

      if (cmp.loai === 'chua_xu_ly') {
        soChuaXuLy++;
      } else if (cmp.loai === 'loai_tru') {
        soLoaiTru++;
      } else if (cmp.loai === 'di_san_he_cu') {
        soDiSanHeCu++;
      } else if (coBanScan === false) {
        ketQuaSo = 'he_cu_khong_scan';
      } else {
        if (truth.nhan === 'chua_phan_loai') soChuaPhanLoai++;
        matrix[truth.nhan][s.huong]++;
        if (cmp.loai === 'khop') {
          khop++;
          if (truth.nhan === 'trung') {
            tongTrungKhopHuong++;
            if (cmp.chiTietKhop) khopChiTietTrung++;
          }
        } else if (cmp.loai === 'lech') {
          lech++;
        } else if (cmp.loai === 'dung_cho_can_hoi') {
          dungChoCanHoi++;
        } else if (cmp.loai === 'bo_sot') {
          boSot++;
        }
      }

      const { nguoi_can_nhap, ...restSuggestion } = s;
      const rawReadWarns = [...new Set([...(record.canhBao ?? []), ...(don?.canhBao ?? [])].filter(Boolean))];
      const donLienQuanSoi = (record.lienQuan?.don ?? []).map((d) => ({
        tag: d?.tag?.trim() || null,
        thu_tuc: d?.thuTucGiaiQuyet?.trim() || null,
        co_ket_qua_giai_quyet: Boolean(d?.ketQuaGiaiQuyetTomTat?.trim()),
      }));

      caResults.push({
        file: labelFile,
        ma_don: don?.tieuDe?.maDon ?? null,
        url_don_id: urlDonId,
        thuc_te: truth,
        goi_y: {
          ...restSuggestion,
          ...(nguoi_can_nhap !== undefined ? { so_nguoi_can_nhap: nguoi_can_nhap.length } : {}),
        },
        doi_chieu_he_thong: {
          co_idDonTrung: Boolean((don?.banAn?.idDonTrung ?? don?.khieuNai?.idDonTrung ?? '').trim()),
          co_thongTinDonTrung: Boolean((don?.banAn?.thongTinDonTrung ?? don?.khieuNai?.thongTinDonTrung ?? '').trim()),
          coThoiHanKN: don?.banAn?.coThoiHanKN?.label ?? don?.banAn?.coThoiHanKN?.heThongGoiYRaw ?? null,
          hanKhangNghiHienThi: don?.banAn?.hanKhangNghiHienThi ?? null,
        },
        ket_qua_so: ketQuaSo,
        chi_tiet_khop: cmp.chiTietKhop,
        coBanScan,
        canh_bao_du_lieu: facts.canh_bao_du_lieu,
        canh_bao_doc: rawReadWarns,
        don_lien_quan_soi: donLienQuanSoi,
      });
    }
  }

  const soHeCuKhongScan = caResults.filter((c) => c.ket_qua_so === 'he_cu_khong_scan' || c.coBanScan === false).length;
  const evaluatedCases = caResults.filter(
    (c) => c.ket_qua_so !== 'chua_xu_ly' && c.ket_qua_so !== 'loai_tru' && c.ket_qua_so !== 'di_san_he_cu' && c.ket_qua_so !== 'he_cu_khong_scan',
  );
  // Mẫu số độ chính xác theo luật: bỏ đơn hệ cũ
  const evaluatedExclHeCuForLuat = evaluatedCases.filter((c) => c.coBanScan !== false);
  const doChinhXacTheoLuat: RuleAccuracyStat[] = rules.map((r) => {
    const fired = evaluatedExclHeCuForLuat.filter((c) => c.goi_y.huong === r.huong && c.goi_y.luat_khop.includes(r.id));
    const blocked = evaluatedExclHeCuForLuat.filter((c) => c.goi_y.huong === 'can_hoi' && c.goi_y.luat_khop.includes(r.id));
    const right = fired.filter((c) => c.thuc_te.nhan === r.huong);
    const wrong = fired.filter((c) => c.thuc_te.nhan !== r.huong);
    return {
      id: r.id,
      huong: r.huong,
      trang_thai: r.trang_thai,
      so_ca_khop: fired.length,
      so_dung_huong: right.length,
      so_sai: wrong.length,
      so_bi_chan: blocked.length,
      ti_le_dung_phan_tram: fired.length > 0 ? Math.round((right.length / fired.length) * 100) : null,
      ma_don_sai: wrong.map((c) => c.ma_don ?? c.url_don_id ?? c.file),
    };
  });
  const mauTheoHuong: Record<string, { so_ca: number; mau_nho: boolean }> = {};
  for (const t of TRUTH_ORDER) {
    const soCa = SUGGEST_ORDER.reduce((acc, col) => acc + (matrix[t][col] ?? 0), 0);
    mauTheoHuong[t] = { so_ca: soCa, mau_nho: soCa < SMALL_SAMPLE_LIMIT };
  }

  const tongDoiChieu = evaluatedCases.length;
  const duyetCount = rules.filter((r) => r.trang_thai === 'da_duyet').length;
  const nhapCount = rules.length - duyetCount;
  const coBanScanCounts = {
    co: caResults.filter((c) => c.coBanScan === true).length,
    khong: caResults.filter((c) => c.coBanScan === false).length,
    chua_ro: caResults.filter((c) => c.coBanScan === null).length,
  };
  const report: BacktestReport = {
    tom_tat: {
      thoi_gian: new Date().toISOString(),
      thu_muc_ca: inputDirs,
      thu_muc_ra: outDir,
      phien_ban_luat,
      so_luat_da_duyet: duyetCount,
      so_luat_nhap: nhapCount,
      tong_file_json: tongFileJson,
      so_file_hong: fileHong.length,
      so_trung_lap_url_don_id: soTrungLap,
      so_chua_xu_ly: soChuaXuLy,
      so_loai_tru: soLoaiTru,
      so_di_san_he_cu: soDiSanHeCu,
      so_he_cu_khong_scan: soHeCuKhongScan,
      so_chua_phan_loai: soChuaPhanLoai,
      tong_ca_doi_chieu: tongDoiChieu,
      khop,
      khop_chi_tiet_trung: khopChiTietTrung,
      tong_trung_khop_huong: tongTrungKhopHuong,
      lech,
      dung_cho_can_hoi: dungChoCanHoi,
      bo_sot: boSot,
      co_ban_scan: coBanScanCounts,
    },
    ma_tran: matrix,
    do_chinh_xac_theo_luat: doChinhXacTheoLuat,
    mau_theo_huong: mauTheoHuong,
    file_hong: fileHong,
    gia_tri_da_gap: counts,
    ca: caResults,
  };

  const reportText = renderBaoCao(report, rules);
  fs.writeFileSync(path.join(outDir, 'ketqua.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'bao-cao.txt'), reportText, 'utf8');

  return { report, reportText, outDir };
}
