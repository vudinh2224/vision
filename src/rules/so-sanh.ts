import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirs } from '../paths';
import { compareCase, formatBacktestTimestamp, formatCoBanScanLabel, getCoBanScan, type LoaiKetQuaSo } from './backtest';
import { loadNhanXacNhan, loadRules, loadTruthMap, type RulesLoadOptions } from './loader';
import { thucTe } from './truth';
import type { CaRecord, HuongXuLy, Rule, SuggestionFile, ThucTeKetQua, ThucTeNhan } from './types';

export interface SoSanhCaseResult {
  file: string;
  url_don_id: string;
  ma_don: string | null;
  co_ho_so_ca: boolean;
  coBanScan: boolean | null;
  goi_y: {
    huong: HuongXuLy;
    chi_tiet: string | null;
    luat_khop: string[];
    ly_do: string[];
    luc: string | null;
  };
  thuc_te: ThucTeKetQua | null;
  ket_qua_so: LoaiKetQuaSo | 'chua_co_ca';
  chi_tiet_khop: boolean | null;
}

export interface DirectionMatchStat {
  huong: Exclude<ThucTeNhan, 'chua_xu_ly' | 'loai_tru' | 'di_san_he_cu'>;
  so_ca: number;
  khop: number;
  dung_cho_can_hoi: number;
  lech: number;
  bo_sot: number;
  ti_le_khop_phan_tram: number | null;
}

export interface RuleMatchStat {
  id: string;
  huong: HuongXuLy;
  trang_thai: Rule['trang_thai'];
  so_ca_goi_y: number;
  khop: number;
  lech: number;
  ti_le_khop_phan_tram: number | null;
  ma_don_lech: string[];
}

export interface SoSanhReport {
  tom_tat: {
    thoi_gian: string;
    thu_muc_goi_y: string;
    thu_muc_ca: string;
    thu_muc_ra: string;
    phien_ban_luat: string;
    tong_file_goi_y: number;
    so_file_hong: number;
    so_chua_co_ca: number;
    so_cho_phong_xu_ly: number;
    so_loai_tru: number;
    so_di_san_he_cu: number;
    tong_ca_doi_chieu: number;
    khop: number;
    khop_chi_tiet_trung: number;
    tong_trung_khop_huong: number;
    lech: number;
    dung_cho_can_hoi: number;
    bo_sot: number;
    ti_le_khop_phan_tram: number | null;
    co_ban_scan: { co: number; khong: number; chua_ro: number };
  };
  ty_le_theo_huong: DirectionMatchStat[];
  ty_le_theo_luat: RuleMatchStat[];
  file_hong: Array<{ file: string; loi: string }>;
  ca: SoSanhCaseResult[];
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

function buildCaseIndex(casesDir: string): Map<string, CaRecord> {
  const map = new Map<string, CaRecord>();
  if (!fs.existsSync(casesDir)) return map;
  for (const file of fs.readdirSync(casesDir)) {
    if (!file.toLowerCase().endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(casesDir, file), 'utf8')) as CaRecord;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const id = (parsed.don?.urlDonId ?? path.basename(file, '.json')).trim();
      if (id) map.set(id, parsed);
    } catch { /* bỏ qua file ca hỏng khi lập chỉ mục */ }
  }
  return map;
}

/** Tạo báo cáo đối chiếu giữa gợi ý đã lưu và kết quả Phong đã xử lý (tiếng Việt, không chứa tên/nội dung đơn). */
export function renderSoSanhBaoCao(report: SoSanhReport): string {
  const s = report.tom_tat;
  const pct = s.ti_le_khop_phan_tram === null ? 'n/a' : `${s.ti_le_khop_phan_tram}%`;
  const lechCases = report.ca.filter((c) => c.ket_qua_so === 'lech');
  const boSotCases = report.ca.filter((c) => c.ket_qua_so === 'bo_sot');
  const evaluatedCases = report.ca.filter(
    (c) => c.ket_qua_so === 'khop' || c.ket_qua_so === 'lech' || c.ket_qua_so === 'dung_cho_can_hoi' || c.ket_qua_so === 'bo_sot',
  );

  const out: string[] = [
    'BÁO CÁO ĐỐI CHIẾU GỢI Ý VỚI KẾT QUẢ XỬ LÝ THẬT (OFFLINE)',
    '==========================================================',
    `Thời gian chạy    : ${s.thoi_gian}`,
    `Thư mục gợi ý     : ${s.thu_muc_goi_y}`,
    `Thư mục sổ ca     : ${s.thu_muc_ca}`,
    `Phiên bản luật    : ${s.phien_ban_luat}`,
    '',
    '1. TÓM TẮT',
    `  - Tổng file gợi ý         : ${s.tong_file_goi_y} (lỗi hỏng: ${s.so_file_hong}, chưa có hồ sơ ca: ${s.so_chua_co_ca})`,
    `  - Chờ Phong xử lý         : ${s.so_cho_phong_xu_ly}`,
    `  - Đơn loại trừ (xác nhận) : ${s.so_loai_tru}`,
    `  - Di sản hệ cũ (loại mẫu) : ${s.so_di_san_he_cu}`,
    `  - Tổng ca đã đối chiếu    : ${s.tong_ca_doi_chieu}`,
    `  - Khớp hướng              : ${s.khop} (${pct})${s.tong_trung_khop_huong ? ` (trùng khớp chi tiết: ${s.khop_chi_tiet_trung}/${s.tong_trung_khop_huong})` : ''}`,
    `  - LỆCH                    : ${s.lech}`,
    `  - Đúng chỗ cần hỏi        : ${s.dung_cho_can_hoi}`,
    `  - Bỏ sót (gợi ý cần hỏi)  : ${s.bo_sot}`,
    `  - Nhãn coBanScan          : có=${s.co_ban_scan.co}, không=${s.co_ban_scan.khong}, chưa rõ=${s.co_ban_scan.chua_ro}`,
    '',
    '2. TỶ LỆ KHỚP THEO TỪNG HƯỚNG THẬT',
    ...report.ty_le_theo_huong.map((d) => {
      const dPct = d.ti_le_khop_phan_tram === null ? 'n/a' : `${d.ti_le_khop_phan_tram}%`;
      return `  - ${d.huong}: ${d.so_ca} ca | khớp=${d.khop}, đúng cần hỏi=${d.dung_cho_can_hoi}, lệch=${d.lech}, bỏ sót=${d.bo_sot} (${dPct})`;
    }),
    '',
    '3. TỶ LỆ KHỚP THEO TỪNG LUẬT',
    ...report.ty_le_theo_luat.map((r) => {
      const rPct = r.ti_le_khop_phan_tram === null ? 'n/a' : `${r.ti_le_khop_phan_tram}%`;
      const lechTxt = r.ma_don_lech.length ? ` | mã đơn lệch: ${r.ma_don_lech.join(', ')}` : '';
      return `  * ${r.id} (${r.huong}, ${r.trang_thai}): gợi ý=${r.so_ca_goi_y}, khớp=${r.khop}, lệch=${r.lech} (${rPct})${lechTxt}`;
    }),
    '',
    `4. DANH SÁCH CA LỆCH (${lechCases.length})`,
    ...(lechCases.length
      ? lechCases.flatMap((c) => {
          const ma = c.ma_don ?? c.url_don_id;
          const gy = c.goi_y.chi_tiet ? `${c.goi_y.huong} (${c.goi_y.chi_tiet})` : c.goi_y.huong;
          const tt = c.thuc_te ? (c.thuc_te.chi_tiet ? `${c.thuc_te.nhan} (${c.thuc_te.chi_tiet})` : c.thuc_te.nhan) : '?';
          return [
            `  * Mã đơn: ${ma} (coBanScan=${formatCoBanScanLabel(c.coBanScan)})`,
            `    - Gợi ý : ${gy} [${c.goi_y.luat_khop.join(', ') || 'không có'}]`,
            `    - Thật  : ${tt}${c.thuc_te?.ly_do ? ` — ${c.thuc_te.ly_do}` : ''}`,
            `    - Lý do : ${c.goi_y.ly_do.join(' ; ') || '(không có)'}`,
          ];
        })
      : ['  (Không có ca lệch)']),
    '',
    `5. DANH SÁCH CA BỎ SÓT — GỢI Ý CẦN HỎI (${boSotCases.length})`,
    ...(boSotCases.length
      ? boSotCases.map((c) => {
          const ma = c.ma_don ?? c.url_don_id;
          const tt = c.thuc_te ? (c.thuc_te.chi_tiet ? `${c.thuc_te.nhan} (${c.thuc_te.chi_tiet})` : c.thuc_te.nhan) : '?';
          return `  * ${ma}: thật=${tt} | lý do gợi ý=${c.goi_y.ly_do.join(' ; ') || '(không có)'} (coBanScan=${formatCoBanScanLabel(c.coBanScan)})`;
        })
      : ['  (Không có ca bỏ sót)']),
    '',
    `6. CHI TIẾT NHÃN coBanScan TỪNG CA ĐÃ ĐỐI CHIẾU (${evaluatedCases.length})`,
    ...(evaluatedCases.length
      ? evaluatedCases.map((c) => {
          const ma = c.ma_don ?? c.url_don_id;
          return `  * ${ma}: ket_qua=${c.ket_qua_so}, goi_y=${c.goi_y.huong}, that=${c.thuc_te?.nhan ?? '?'}, coBanScan=${formatCoBanScanLabel(c.coBanScan)}`;
        })
      : ['  (Chưa có ca nào được xử lý để đối chiếu)']),
    '',
    '7. LƯU Ý',
    '  - Muốn có kết quả thật mới nhất từ e-QLTA, hãy chạy quy trình "Làm mới ca đã lưu" (m2a-lam-moi-ca) rồi chạy lại: npm run so-sanh',
  ];

  if (report.file_hong.length) {
    out.push('');
    out.push('8. FILE GỢI Ý HỎNG');
    for (const f of report.file_hong) out.push(`  - ${f.file}: ${f.loi}`);
  }

  return out.join('\n') + '\n';
}

/** Đối chiếu toàn bộ gợi ý trong `data/suggestions` với kết quả thật trong `data/cases`. */
export function runSoSanh(opts: {
  suggestionsDir?: string;
  casesDir?: string;
  outDir?: string;
  rulesLoadOpts?: RulesLoadOptions;
} = {}): { report: SoSanhReport; reportText: string; outDir: string } {
  const suggestionsDir = path.resolve(opts.suggestionsDir ?? dirs.suggestions);
  const casesDir = path.resolve(opts.casesDir ?? dirs.cases);
  const outDir = path.resolve(opts.outDir ?? path.join(dirs.backtest, `so-sanh-${formatBacktestTimestamp()}`));
  fs.mkdirSync(outDir, { recursive: true });

  const { rules, phien_ban_luat } = loadRules(opts.rulesLoadOpts);
  const truthMap = loadTruthMap(opts.rulesLoadOpts);
  const nhanXacNhanMap = loadNhanXacNhan(opts.rulesLoadOpts?.nhanXacNhanPath);
  const caseById = buildCaseIndex(casesDir);

  const fileHong: Array<{ file: string; loi: string }> = [];
  const caResults: SoSanhCaseResult[] = [];
  let tongFileGoiY = 0;
  let soChuaCoCa = 0;
  let soChoPhongXuLy = 0;
  let soLoaiTru = 0;
  let soDiSanHeCu = 0;
  let khop = 0;
  let khopChiTietTrung = 0;
  let tongTrungKhopHuong = 0;
  let lech = 0;
  let dungChoCanHoi = 0;
  let boSot = 0;

  const sugFiles = fs.existsSync(suggestionsDir)
    ? fs.readdirSync(suggestionsDir).filter((f) => f.toLowerCase().endsWith('.json')).sort()
    : [];

  for (const file of sugFiles) {
    tongFileGoiY++;
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(suggestionsDir, file), 'utf8'));
    } catch (err) {
      fileHong.push({ file, loi: (err as Error).message });
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fileHong.push({ file, loi: 'Nội dung JSON không phải đối tượng gợi ý.' });
      continue;
    }

    const sug = parsed as Partial<SuggestionFile>;
    const urlDonId = String(sug.urlDonId ?? path.basename(file, '.json')).trim();
    const lastHist = Array.isArray(sug.lich_su) && sug.lich_su.length > 0 ? sug.lich_su[sug.lich_su.length - 1] : null;
    const goiYHuong: HuongXuLy = (lastHist?.huong ?? sug.goi_y?.huong ?? 'can_hoi') as HuongXuLy;
    const goiYChiTiet: string | null = lastHist?.chi_tiet ?? sug.goi_y?.chi_tiet ?? null;
    const goiYLuatKhop: string[] = Array.isArray(lastHist?.luat_khop)
      ? lastHist.luat_khop
      : Array.isArray(sug.goi_y?.luat_khop)
        ? sug.goi_y.luat_khop
        : [];
    const goiYLyDo: string[] = Array.isArray(sug.goi_y?.ly_do) ? sug.goi_y.ly_do : [];

    const caseRecord = caseById.get(urlDonId);
    if (!caseRecord) {
      soChuaCoCa++;
      caResults.push({
        file,
        url_don_id: urlDonId,
        ma_don: sug.maDon ?? null,
        co_ho_so_ca: false,
        coBanScan: null,
        goi_y: { huong: goiYHuong, chi_tiet: goiYChiTiet, luat_khop: goiYLuatKhop, ly_do: goiYLyDo, luc: lastHist?.luc ?? null },
        thuc_te: null,
        ket_qua_so: 'chua_co_ca',
        chi_tiet_khop: null,
      });
      continue;
    }

    const truth = thucTe(caseRecord, nhanXacNhanMap, truthMap);
    const cmp = compareCase(truth, goiYHuong, goiYChiTiet ?? undefined);
    const coBanScan = getCoBanScan(caseRecord);
    const maDon = sug.maDon ?? caseRecord.don?.tieuDe?.maDon ?? null;

    if (cmp.loai === 'chua_xu_ly') {
      soChoPhongXuLy++;
    } else if (cmp.loai === 'loai_tru') {
      soLoaiTru++;
    } else if (cmp.loai === 'di_san_he_cu') {
      soDiSanHeCu++;
    } else if (cmp.loai === 'khop') {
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

    caResults.push({
      file,
      url_don_id: urlDonId,
      ma_don: maDon,
      co_ho_so_ca: true,
      coBanScan,
      goi_y: { huong: goiYHuong, chi_tiet: goiYChiTiet, luat_khop: goiYLuatKhop, ly_do: goiYLyDo, luc: lastHist?.luc ?? null },
      thuc_te: truth,
      ket_qua_so: cmp.loai,
      chi_tiet_khop: cmp.chiTietKhop,
    });
  }

  const evaluated = caResults.filter(
    (c) => c.ket_qua_so === 'khop' || c.ket_qua_so === 'lech' || c.ket_qua_so === 'dung_cho_can_hoi' || c.ket_qua_so === 'bo_sot',
  );

  const tyLeTheoHuong: DirectionMatchStat[] = TRUTH_ORDER.map((h) => {
    const group = evaluated.filter((c) => c.thuc_te?.nhan === h);
    const gKhop = group.filter((c) => c.ket_qua_so === 'khop').length;
    const gDungHoi = group.filter((c) => c.ket_qua_so === 'dung_cho_can_hoi').length;
    const gLech = group.filter((c) => c.ket_qua_so === 'lech').length;
    const gBoSot = group.filter((c) => c.ket_qua_so === 'bo_sot').length;
    const hit = gKhop + gDungHoi;
    return {
      huong: h,
      so_ca: group.length,
      khop: gKhop,
      dung_cho_can_hoi: gDungHoi,
      lech: gLech,
      bo_sot: gBoSot,
      ti_le_khop_phan_tram: group.length > 0 ? Math.round((hit / group.length) * 100) : null,
    };
  });

  const tyLeTheoLuat: RuleMatchStat[] = rules.map((r) => {
    const fired = evaluated.filter((c) => c.goi_y.huong === r.huong && c.goi_y.luat_khop.includes(r.id));
    const right = fired.filter((c) => c.ket_qua_so === 'khop');
    const wrong = fired.filter((c) => c.ket_qua_so !== 'khop');
    return {
      id: r.id,
      huong: r.huong,
      trang_thai: r.trang_thai,
      so_ca_goi_y: fired.length,
      khop: right.length,
      lech: wrong.length,
      ti_le_khop_phan_tram: fired.length > 0 ? Math.round((right.length / fired.length) * 100) : null,
      ma_don_lech: wrong.map((c) => c.ma_don ?? c.url_don_id),
    };
  });

  const coBanScanCounts = {
    co: caResults.filter((c) => c.coBanScan === true).length,
    khong: caResults.filter((c) => c.coBanScan === false).length,
    chua_ro: caResults.filter((c) => c.coBanScan === null).length,
  };

  const tongDoiChieu = evaluated.length;
  const report: SoSanhReport = {
    tom_tat: {
      thoi_gian: new Date().toISOString(),
      thu_muc_goi_y: suggestionsDir,
      thu_muc_ca: casesDir,
      thu_muc_ra: outDir,
      phien_ban_luat,
      tong_file_goi_y: tongFileGoiY,
      so_file_hong: fileHong.length,
      so_chua_co_ca: soChuaCoCa,
      so_cho_phong_xu_ly: soChoPhongXuLy,
      so_loai_tru: soLoaiTru,
      so_di_san_he_cu: soDiSanHeCu,
      tong_ca_doi_chieu: tongDoiChieu,
      khop,
      khop_chi_tiet_trung: khopChiTietTrung,
      tong_trung_khop_huong: tongTrungKhopHuong,
      lech,
      dung_cho_can_hoi: dungChoCanHoi,
      bo_sot: boSot,
      ti_le_khop_phan_tram: tongDoiChieu > 0 ? Math.round(((khop + dungChoCanHoi) / tongDoiChieu) * 100) : null,
      co_ban_scan: coBanScanCounts,
    },
    ty_le_theo_huong: tyLeTheoHuong,
    ty_le_theo_luat: tyLeTheoLuat,
    file_hong: fileHong,
    ca: caResults,
  };

  const reportText = renderSoSanhBaoCao(report);
  fs.writeFileSync(path.join(outDir, 'ketqua.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'bao-cao.txt'), reportText, 'utf8');

  return { report, reportText, outDir };
}

function parseCliArgs(argv: string[]): { suggestionsDir?: string; casesDir?: string; outDir?: string } {
  const out: { suggestionsDir?: string; casesDir?: string; outDir?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--goiy' && argv[i + 1]) {
      out.suggestionsDir = argv[++i];
    } else if (arg === '--ca' && argv[i + 1]) {
      out.casesDir = argv[++i];
    } else if (arg === '--ra' && argv[i + 1]) {
      out.outDir = argv[++i];
    } else if (arg.startsWith('--ra=')) {
      out.outDir = arg.slice(5);
    } else if (arg.startsWith('--')) {
      throw new Error(`Tham số không hỗ trợ: ${arg}`);
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    const { report, outDir } = runSoSanh(args);
    const s = report.tom_tat;
    const pct = s.ti_le_khop_phan_tram === null ? 'n/a' : `${s.ti_le_khop_phan_tram}%`;
    console.log(`[SO-SANH] Xong (${s.phien_ban_luat}).`);
    console.log(`  Đối chiếu: ${s.tong_ca_doi_chieu} ca (chờ Phong xử lý: ${s.so_cho_phong_xu_ly}, loại trừ: ${s.so_loai_tru}, chưa có ca: ${s.so_chua_co_ca})`);
    console.log(`  Khớp: ${s.khop} (${pct}) | Đúng chỗ cần hỏi: ${s.dung_cho_can_hoi} | Lệch: ${s.lech} | Bỏ sót: ${s.bo_sot}`);
    console.log(`  Đã xuất báo cáo tại: ${outDir}`);
  } catch (err) {
    console.error(`[SO-SANH] Lỗi: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
