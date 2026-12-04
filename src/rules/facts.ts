import { chuanHoaTen } from '../util/ten';
import { loadToaCapTren, loadTuKhoaNoiDung } from './loader';
import { chuanHoaTenToa, laToaCapCaoHoacToaiCao, laToaTinhThanhPhoTw, lamSachTenToa, traCuuToaCapTren } from './toa';
import type {
  CaRecord,
  CanhBaoHoiCode,
  CapXetXuChuan,
  DonLienQuanDaTraLaiFact,
  DonLienQuanThuLyMoiFact,
  Facts,
  KhoangThoiGianFact,
  Params,
  ThuTucChuan,
  ToaCapTrenConfig,
  TuKhoaNoiDungConfig,
} from './types';

let cachedToaCapTren: ToaCapTrenConfig | null = null;
let cachedTuKhoaNoiDung: TuKhoaNoiDungConfig | null = null;
const getDefaultToaCapTren = () => (cachedToaCapTren ??= loadToaCapTren());
const getDefaultTuKhoaNoiDung = () => (cachedTuKhoaNoiDung ??= loadTuKhoaNoiDung());

const foldPreserveNewline = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

const fold = (s: string) => foldPreserveNewline(s).replace(/\s+/g, ' ').trim();

const nonEmpty = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim();
  return t ? t : null;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month1To12: number): number {
  if (month1To12 === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month1To12)) return 30;
  return 31;
}

export function parseIsoParts(iso: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!iso || typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return { y, m: mo, d };
}

export function normalizeIso(iso: string | null | undefined): string | null {
  const p = parseIsoParts(iso);
  return p ? `${p.y}-${pad2(p.m)}-${pad2(p.d)}` : null;
}

/** Cộng số năm theo lịch dương; ngày 29/02 sang năm không nhuận được ghìm về 28/02. */
/** Văn bản kết quả giải quyết ghi Viện kiểm sát đang giải quyết (thông báo của VKS, chưa phải kết quả của Tòa). */
export function laVksDangGiaiQuyet(kq: string | null): boolean {
  return Boolean(kq) && fold(kq as string).includes('vien kiem sat dang giai quyet');
}

/** Lấy ngày thông báo VKS dạng ISO từ chuỗi "... số: 524 - Ngày: 23/06/2026 - ...". Không đọc được -> null. */
export function layNgayThongBaoVks(kq: string | null): string | null {
  const m = kq ? /ng[àa]y:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(kq) : null;
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

export function addCalendarYears(iso: string, years: number): string {
  const p = parseIsoParts(iso);
  if (!p) throw new Error(`Ngày ISO không hợp lệ: ${iso}`);
  const y = p.y + years;
  const d = Math.min(p.d, daysInMonth(y, p.m));
  return `${y}-${pad2(p.m)}-${pad2(d)}`;
}

/** Cộng số tháng theo lịch dương; ghìm ngày cuối tháng nếu tháng đích ngắn hơn. */
export function addCalendarMonths(iso: string, months: number): string {
  const p = parseIsoParts(iso);
  if (!p) throw new Error(`Ngày ISO không hợp lệ: ${iso}`);
  const totalMonths = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(totalMonths / 12);
  const m = (totalMonths % 12) + 1;
  const d = Math.min(p.d, daysInMonth(y, m));
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function diffDaysUtc(fromIso: string, toIso: string): number {
  const a = parseIsoParts(fromIso)!;
  const b = parseIsoParts(toIso)!;
  const tA = Date.UTC(a.y, a.m - 1, a.d);
  const tB = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((tB - tA) / 86400000);
}

/** Tính khoảng thời gian tròn theo lịch (năm, tháng, ngày) từ `fromIso` tới `toIso`. */
export function diffCalendar(fromIso: string, toIso: string): KhoangThoiGianFact {
  if (toIso < fromIso) {
    const d = diffDaysUtc(fromIso, toIso); // số âm
    return { nam: 0, thang: 0, ngay: d, mo_ta: `trước mốc ${Math.abs(d)} ngày` };
  }
  let nam = 0;
  while (addCalendarYears(fromIso, nam + 1) <= toIso) nam++;
  const afterYears = addCalendarYears(fromIso, nam);
  let thang = 0;
  while (thang < 11 && addCalendarMonths(afterYears, thang + 1) <= toIso) thang++;
  const afterMonths = addCalendarMonths(afterYears, thang);
  const ngay = diffDaysUtc(afterMonths, toIso);
  const parts: string[] = [];
  if (nam > 0 || (thang === 0 && ngay === 0)) parts.push(`${nam} năm`);
  if (thang > 0) parts.push(`${thang} tháng`);
  if (ngay > 0) parts.push(`${ngay} ngày`);
  return { nam, thang, ngay, mo_ta: parts.join(' ') };
}

export function chuanHoaThuTuc(raw: string | null | undefined): ThuTucChuan | null {
  const s = nonEmpty(raw);
  if (!s) return null;
  const k = fold(s);
  const hasGdt = k.includes('giam doc tham') || /\bgdt\b/.test(k);
  const hasTt = k.includes('tai tham') || /\btt\b/.test(k);
  if (hasGdt && hasTt) return 'ket_hop';
  if (hasGdt) return 'giam_doc_tham';
  if (hasTt) return 'tai_tham';
  if (k.includes('chua xac dinh')) return 'chua_xac_dinh';
  return 'khac';
}

export function chuanHoaCapXetXu(raw: string | null | undefined): CapXetXuChuan | null {
  const s = nonEmpty(raw);
  if (!s) return null;
  const k = fold(s);
  if (k.includes('phuc tham')) return 'phuc_tham';
  if (k.includes('so tham')) return 'so_tham';
  if (k.includes('giam doc tham') || k.includes('tai tham')) return 'giam_doc_tham';
  return 'khac';
}

function addKeyUnique(out: string[], seen: Set<string>, key: string | null | undefined): void {
  const k = (key ?? '').trim();
  if (!k || seen.has(k)) return;
  seen.add(k);
  out.push(k);
}

/** Tách và chuẩn hóa khóa người từ chuỗi hoặc đối tượng người đứng đơn liên quan (giữ cả đại diện và người được đại diện). */
function extractRelatedPersonKeys(nguoi: { goc?: string | null; hoTenChuanHoa?: string | null; khoaSoSanh?: string | null; daiDienUyQuyenCho?: string | null } | null | undefined): {
  keys: string[];
  daTachNhieuNguoi: boolean;
} {
  if (!nguoi) return { keys: [], daTachNhieuNguoi: false };
  const keys: string[] = [];
  const seen = new Set<string>();
  const rawSource = nonEmpty(nguoi.goc) ?? nonEmpty(nguoi.hoTenChuanHoa);
  let daTachNhieuNguoi = false;

  if (rawSource) {
    const pieces = rawSource.split(/\s*[,;]\s*/).filter(Boolean);
    if (pieces.length > 1) daTachNhieuNguoi = true;
    for (const piece of pieces) {
      const t = chuanHoaTen(piece);
      addKeyUnique(keys, seen, t.khoaSoSanh);
      if (t.daiDienUyQuyenCho) {
        addKeyUnique(keys, seen, chuanHoaTen(t.daiDienUyQuyenCho).khoaSoSanh);
      }
    }
  } else if (nguoi.khoaSoSanh) {
    addKeyUnique(keys, seen, nguoi.khoaSoSanh);
    if (nguoi.daiDienUyQuyenCho) {
      addKeyUnique(keys, seen, chuanHoaTen(nguoi.daiDienUyQuyenCho).khoaSoSanh);
    }
  }
  return { keys, daTachNhieuNguoi };
}

/** Tính toàn bộ dữ kiện (`Facts`) thuần bằng code từ hồ sơ ca `don-read/1` hoặc `don-read/2` và tham số. Không dùng "gợi ý của hệ thống". */
export function computeFacts(
  record: CaRecord,
  params: Params,
  extra: { toaCapTren?: ToaCapTrenConfig; tuKhoaNoiDung?: TuKhoaNoiDungConfig } = {},
): Facts {
  const toaCapTrenCfg = extra.toaCapTren ?? getDefaultToaCapTren();
  const tuKhoaCfg = extra.tuKhoaNoiDung ?? getDefaultTuKhoaNoiDung();
  const don = record?.don ?? null;
  const rawForm = don?.loaiForm ?? null;
  const loai_form: Facts['loai_form'] = rawForm === 'gdt_tt' || rawForm === 'khieu_nai_to_cao' ? rawForm : null;
  const bs = don?.banScan;
  const co_ban_scan: boolean | null =
    bs && typeof bs === 'object' && typeof bs.coKhungXem === 'boolean' ? bs.coKhungXem : null;
  let thu_tuc = chuanHoaThuTuc(don?.thongTinChung?.thuTucGiaiQuyet);
  let thu_tuc_vision_doan = false;

  const ba = don?.banAn ?? null;
  const cap_xet_xu = chuanHoaCapXetXu(ba?.capXetXu);
  const co_ban_an = Boolean(
    ba && (nonEmpty(ba.soBanAnQd) || normalizeIso(ba.ngayBanAnQd?.iso) || nonEmpty(ba.capXetXu) || nonEmpty(ba.toaXetXu) || nonEmpty(ba.loaiQdBa))
  );

  // Tòa xét xử sơ thẩm & tra cứu tòa tỉnh/thành phố cấp trên
  let toa_so_tham: string | null = null;
  let la_toa_cap_duoi: boolean | null = null;
  let toa_cap_tren: string | null = null;
  let nhieuToaSoTham = false;
  if (cap_xet_xu === 'so_tham') {
    const primaryToa = nonEmpty(ba?.toaXetXu);
    const lqBanAn = Array.isArray(record?.lienQuan?.banAn) ? record!.lienQuan!.banAn! : [];
    const lqToas = lqBanAn
      .filter((b) => b?.deNghiXemXet === true)
      .map((b) => nonEmpty(b?.toaRaBanAn))
      .filter((x): x is string => x !== null);
    const rawToas = primaryToa ? [primaryToa, ...lqToas] : lqToas; // T-12.10: tòa khác nhau giữa bản án chính và bản án đề nghị liên quan -> hỏi
    const distinctNorm = new Map<string, string>();
    for (const t of rawToas) {
      const k = chuanHoaTenToa(t);
      if (k && !distinctNorm.has(k)) distinctNorm.set(k, t);
    }
    if (distinctNorm.size > 1) {
      nhieuToaSoTham = true;
    } else if (distinctNorm.size === 1) {
      const onlyRaw = [...distinctNorm.values()][0];
      toa_so_tham = lamSachTenToa(onlyRaw);
      if (laToaTinhThanhPhoTw(onlyRaw, toaCapTrenCfg) || laToaCapCaoHoacToaiCao(onlyRaw)) {
        la_toa_cap_duoi = false;
        toa_cap_tren = null;
      } else {
        la_toa_cap_duoi = true;
        toa_cap_tren = traCuuToaCapTren(onlyRaw, toaCapTrenCfg);
      }
    }
  }

  // Người đứng đơn hiện tại: lấy khoaSoSanh + khóa của người được ủy quyền + cờ CCCD / ủy quyền / tổ chức / dự phòng.
  const nguoi: string[] = [];
  const nguoiSeen = new Set<string>();
  const dsNguoi = Array.isArray(don?.nguoiDungDon) ? don!.nguoiDungDon! : [];
  let nguoi_thieu_ten = dsNguoi.length === 0;
  let rawThieuCccd = false;
  let co_uy_quyen = false;
  let nguoi_gui_la_to_chuc = false;

  const nguoi_dung_don_khong_doc_duoc =
    (dsNguoi.length > 0 && dsNguoi.every((p) => p?.nguon === 'nguoiGuiDon')) ||
    (don?.canhBao ?? []).some((w) => w.includes('khối người đứng đơn trống/không đọc được'));

  for (const p of dsNguoi) {
    const primary = nonEmpty(p?.khoaSoSanh) ?? (nonEmpty(p?.hoTenGoc) ? nonEmpty(chuanHoaTen(p!.hoTenGoc).khoaSoSanh) : null);
    if (!primary) {
      nguoi_thieu_ten = true;
    } else {
      addKeyUnique(nguoi, nguoiSeen, primary);
    }
    if (nonEmpty(p?.daiDienUyQuyenCho)) {
      addKeyUnique(nguoi, nguoiSeen, chuanHoaTen(p!.daiDienUyQuyenCho).khoaSoSanh);
      co_uy_quyen = true;
    }
    if (fold(p?.tuCach ?? '').includes('uy quyen')) {
      co_uy_quyen = true;
    }

    if (p?.nguon !== 'nguoiGuiDon') {
      const loaiDoiTuongFold = fold(p?.loaiDoiTuong ?? '');
      const hasOrgField = Boolean(nonEmpty(p?.coQuan)) || (p?.cacOCoGiaTri ?? []).some((k) => /phapnhan|co_?quan/i.test(k));
      const isOrgLabel = /(co quan|to chuc|doanh nghiep|phap nhan)/.test(loaiDoiTuongFold);
      if (isOrgLabel || hasOrgField) {
        nguoi_gui_la_to_chuc = true;
      } else if (loaiDoiTuongFold === 'ca nhan' && p?.coCccd === false) {
        rawThieuCccd = true;
      }
    }
  }

  // Phân loại nội dung đơn (noi_dung_loai) và kính gửi VKS (noi_dung_gui_vks)
  const hasNoiDungText = don?.noiDung?.co !== false && typeof don?.noiDung?.text === 'string' && don.noiDung.text.trim().length > 0;
  const noiDungText = hasNoiDungText ? don!.noiDung!.text! : null;
  let noi_dung_loai: string[] | null = null;
  let noi_dung_gui_vks: boolean | null = null;
  if (noiDungText !== null) {
    const normSpaceText = noiDungText.replace(/\s+/g, ' ').trim().toLowerCase();
    const matchedTypes: string[] = [];
    for (const [loaiKey, phrases] of Object.entries(tuKhoaCfg.loai ?? {})) {
      if (phrases.some((p) => normSpaceText.includes(p.replace(/\s+/g, ' ').trim().toLowerCase()))) {
        matchedTypes.push(loaiKey);
      }
    }
    if (!matchedTypes.includes('de_nghi_vks')) {
      const patterns = params.bieuThucNoiDungGuiVks?.giaTri ?? [];
      const foldedText = foldPreserveNewline(noiDungText);
      const regexMatched = patterns.some((pat) => {
        try {
          return new RegExp(foldPreserveNewline(pat), 'i').test(foldedText);
        } catch {
          return false;
        }
      });
      if (regexMatched) matchedTypes.push('de_nghi_vks');
    }
    noi_dung_loai = matchedTypes;
    noi_dung_gui_vks = matchedTypes.includes('de_nghi_vks');
  }

  // Ô Thủ tục TRỐNG ở đơn CHƯA XỬ LÝ (OCR không điền ô này – hệ thật 02/12), nội dung đơn không có dấu hiệu tái thẩm và không thuộc loại
  // tố cáo/kháng cáo/gửi VKS/bổ sung hồ sơ → Vision TẠM coi là Giám đốc thẩm, gắn cờ thông tin để Phong xác nhận khi duyệt.
  // Ô ghi rõ "Chưa xác định" thì KHÔNG đoán (vẫn hỏi, quy tắc đã chốt). Chỉ đoán khi bộ đọc THẤY bước "Thêm mới và xử lý đơn" chưa xong (buocXong=false); đơn đã lưu mà ô trống là Phong cố ý để trống (vd lưu theo dõi).
  const doanThuTuc = params.thuTucDoanKhiTrong;
  const ndDoan = noiDungText ? fold(noiDungText) : '';
  const loaiKhongPhaiGdt = (noi_dung_loai ?? []).some((x) => ['to_cao', 'khang_cao', 'de_nghi_vks', 'bo_sung_ho_so'].includes(x));
  // LLM cục bộ (nếu có) chỉ được làm THẬN TRỌNG hơn: LLM thấy tái thẩm / cả hai → không đoán. (Ý kiến "gửi VKS" của LLM KHÔNG dùng:
  // hệ thật 02/12 LLM báo gửi VKS cho cả 3 đơn kèm công văn – sai; dấu hiệu gửi VKS dùng luật từ khóa bieuThucNoiDungGuiVks.)
  const llm = don?.llm ?? null;
  const llmPhanDoi = !!llm && (llm.thu_tuc === 'tai_tham' || llm.thu_tuc === 'ca_hai');
  if (loai_form === 'gdt_tt' && thu_tuc === null && don?.thanhTienTrinh?.buocXong === false && doanThuTuc && doanThuTuc.bat !== false && ndDoan
    && !loaiKhongPhaiGdt && !llmPhanDoi && !doanThuTuc.giaTri.some((k) => ndDoan.includes(fold(k)))) {
    thu_tuc = 'giam_doc_tham';
    thu_tuc_vision_doan = true;
  }

  // T-20: thiếu ở khung nhập chỉ là thông tin; chưa được kết luận thiếu CCCD nếu chưa đọc scan/LLM.
  const thieu_cccd_ca_nhan = rawThieuCccd;
  // Chỉ true khi bước đọc scan/LLM xác nhận thiếu CCCD (T sau).
  const thieu_cccd_xac_nhan = false;
  const can_xem_scan = Boolean(rawThieuCccd && co_ban_scan !== false && !hasNoiDungText);

  // Mốc ngày hiệu lực & ngày gửi
  const ngay_hieu_luc = cap_xet_xu === 'phuc_tham' ? normalizeIso(ba?.ngayBanAnQd?.iso) : null;

  const hinhThucNhan = fold(don?.thongTinChung?.hinhThucNhan ?? '');
  const ngayBuuDien = normalizeIso(don?.thongTinChung?.ngayTheoDauBuuDien?.iso);
  const ngayTiepNhan = normalizeIso(don?.thongTinChung?.ngayTiepNhan?.iso);
  let ngay_gui: string | null = null;
  let co_ngay_gui_chac_chan = true;
  if (hinhThucNhan.includes('buu dien')) {
    if (ngayBuuDien) {
      ngay_gui = ngayBuuDien;
      co_ngay_gui_chac_chan = true;
    } else {
      ngay_gui = ngayTiepNhan;
      co_ngay_gui_chac_chan = false;
    }
  } else {
    ngay_gui = ngayTiepNhan;
    co_ngay_gui_chac_chan = ngayTiepNhan !== null;
  }

  let so_nam_tu_hieu_luc_den_gui: KhoangThoiGianFact | null = null;
  let trong_han_1_nam: boolean | null = null;
  let qua_1_nam_trong_3_nam: boolean | null = null;
  let qua_3_nam: boolean | null = null;
  let qua_5_nam: boolean | null = null;

  if (ngay_hieu_luc && ngay_gui) {
    so_nam_tu_hieu_luc_den_gui = diffCalendar(ngay_hieu_luc, ngay_gui);
    const moc1 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namDeNghi);
    const moc3 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namKhangNghi);
    const moc5 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namKhangNghiGiaHan);
    trong_han_1_nam = ngay_gui <= moc1;
    qua_1_nam_trong_3_nam = ngay_gui > moc1 && ngay_gui <= moc3;
    qua_3_nam = ngay_gui > moc3;
    qua_5_nam = ngay_gui > moc5;
  }

  // Đơn kèm công văn chuyển của cơ quan khác: ngày gửi có thể tính theo ngày công văn (sớm hơn ngày bì thư của tòa).
  // Chỉ gắn cờ hỏi khi hai mốc cho KẾT LUẬN THỜI HẠN khác nhau.
  const cv = don?.congVanChuyen ?? null;
  const la_cong_van_chuyen = !!cv;
  const cvChinh = cv?.danhSach?.[0] ?? null;
  const co_quan_chuyen = nonEmpty(cvChinh?.donViGui) ?? null;
  const ngay_cong_van = normalizeIso(cvChinh?.ngayCongVan?.iso) ?? null;
  let cong_van_lech_moc = false;
  if (la_cong_van_chuyen && ngay_hieu_luc && ngay_gui && ngay_cong_van && ngay_cong_van !== ngay_gui) {
    const nhom = (g: string) => {
      const m1 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namDeNghi);
      const m3 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namKhangNghi);
      const m5 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namKhangNghiGiaHan);
      return g <= m1 ? 1 : g <= m3 ? 3 : g <= m5 ? 5 : 9;
    };
    cong_van_lech_moc = nhom(ngay_cong_van) !== nhom(ngay_gui);
  }

  // Đơn liên quan thụ lý mới
  const tagSet = new Set(params.tagThuLyMoi.giaTri.map((t) => fold(t)));
  const allRelatedDon = Array.isArray(record?.lienQuan?.don) ? record!.lienQuan!.don! : [];
  const canh_bao_du_lieu: string[] = [];
  let daCoCanhBaoTachTenLienQuan = false;

  const don_lien_quan_thu_ly_moi: DonLienQuanThuLyMoiFact[] = [];
  const don_lien_quan_da_tra_lai: DonLienQuanDaTraLaiFact[] = [];
  const relatedParsed = allRelatedDon.map((d) => {
    const ext = extractRelatedPersonKeys(d?.nguoiDungDon);
    if (ext.daTachNhieuNguoi && !daCoCanhBaoTachTenLienQuan) {
      daCoCanhBaoTachTenLienQuan = true;
      canh_bao_du_lieu.push('ten_lien_quan_nhieu_nguoi_chua_xac_minh');
    }
    return { raw: d, keys: ext.keys };
  });

  for (const { raw: d, keys } of relatedParsed) {
    const tag = nonEmpty(d?.tag);
    const isDaTraLai = Boolean(d?.daTraLai) || (tag !== null && fold(tag) === 'da tra lai');
    if (isDaTraLai) {
      don_lien_quan_da_tra_lai.push({
        row_key: nonEmpty(d?.rowKey),
        ma_don: nonEmpty(d?.soHieu) ?? nonEmpty(d?.thaoTac?.maDonTrung) ?? nonEmpty(d?.rowKey),
        tag,
        da_tra_lai: true,
        ly_do_tra_lai: nonEmpty(d?.lyDoTraLai),
        thu_tuc: chuanHoaThuTuc(d?.thuTucGiaiQuyet),
        khoa_nguoi: keys,
        nguoi_nhap: nonEmpty(d?.nguoiNhap),
        ngay_nhan: normalizeIso(d?.ngayNhan?.iso),
      });
    }
    if (!tag || !tagSet.has(fold(tag))) continue;
    don_lien_quan_thu_ly_moi.push({
      row_key: nonEmpty(d?.rowKey),
      ma_don: nonEmpty(d?.soHieu) ?? nonEmpty(d?.thaoTac?.maDonTrung) ?? nonEmpty(d?.rowKey),
      tag,
      thu_tuc: chuanHoaThuTuc(d?.thuTucGiaiQuyet),
      khoa_nguoi: keys,
      co_ket_qua: Boolean(nonEmpty(d?.ketQuaGiaiQuyetTomTat)) && !laVksDangGiaiQuyet(nonEmpty(d?.ketQuaGiaiQuyetTomTat)), // T-17: thông báo VKS không phải kết quả giải quyết của Tòa
      nguoi_nhap: nonEmpty(d?.nguoiNhap),
      ngay_nhan: normalizeIso(d?.ngayNhan?.iso),
    });
  }

  // Tính trùng & cùng bản án khác người (áp dụng với mọi thủ tục xác định khác chua_xac_dinh/ket_hop)
  const thuTucXacDinh = thu_tuc !== null && thu_tuc !== 'chua_xac_dinh' && thu_tuc !== 'ket_hop';
  const sameThuTucDocs = thuTucXacDinh
    ? don_lien_quan_thu_ly_moi.filter((d) => d.thu_tuc !== null && d.thu_tuc === thu_tuc)
    : [];
  const co_don_lien_quan_da_tra_lai = don_lien_quan_da_tra_lai.length > 0;
  const trung_don_da_tra_lai = nguoi.length > 0 && thuTucXacDinh && don_lien_quan_da_tra_lai.some((d) => {
    if (d.thu_tuc === null || d.thu_tuc !== thu_tuc) return false;
    const s = new Set(d.khoa_nguoi);
    return nguoi.every((k) => s.has(k));
  });

  let day_du = false;
  let mot_phan = false;
  let nguoi_chua_phu: string[] = [];
  let don_trung_ma: string | null = null;
  let loai: 'co_ket_qua' | 'chua_co_ket_qua' | null = null;
  let cung_ban_an_khac_nguoi = false;

  if (nguoi.length > 0 && sameThuTucDocs.length > 0) {
    const fullMatches = sameThuTucDocs.filter((d) => {
      const s = new Set(d.khoa_nguoi);
      return nguoi.every((k) => s.has(k));
    });
    if (fullMatches.length > 0) {
      day_du = true;
      const chosen = fullMatches.find((d) => d.co_ket_qua) ?? fullMatches[0];
      don_trung_ma = chosen.ma_don;
      loai = chosen.co_ket_qua ? 'co_ket_qua' : 'chua_co_ket_qua';
    } else {
      const intersecting = sameThuTucDocs.filter((d) => d.khoa_nguoi.some((k) => nguoiSeen.has(k)));
      if (intersecting.length > 0) {
        const covered = new Set(sameThuTucDocs.flatMap((d) => d.khoa_nguoi));
        nguoi_chua_phu = nguoi.filter((k) => !covered.has(k));
        if (nguoi_chua_phu.length > 0) {
          mot_phan = true;
          don_trung_ma = intersecting[0].ma_don;
        }
      } else {
        cung_ban_an_khac_nguoi = true;
      }
    }
  }

  // Đã từng nộp trong năm đầu (mọi tag trong lienQuan.don)
  let da_tung_nop_trong_nam_dau = false;
  if (ngay_hieu_luc && nguoi.length > 0) {
    const moc1 = addCalendarYears(ngay_hieu_luc, params.thoiHan.namDeNghi);
    const currentUrlId = nonEmpty(don?.urlDonId);
    for (const { raw: d, keys } of relatedParsed) {
      if (currentUrlId && nonEmpty(d?.rowKey) === currentUrlId) continue;
      const ngayNhan = normalizeIso(d?.ngayNhan?.iso);
      if (!ngayNhan || ngayNhan > moc1) continue;
      if (keys.some((k) => nguoiSeen.has(k))) {
        da_tung_nop_trong_nam_dau = true;
        break;
      }
    }
  }

  // Có đơn liên quan cùng người đứng đơn và cùng bản án (bất kể tag) — dùng chặn R06
  const curSoBa = nonEmpty(ba?.soBanAnQd);
  const curSoBaFold = curSoBa ? fold(curSoBa) : null;
  const curNgayBa = normalizeIso(ba?.ngayBanAnQd?.iso);
  const currentUrlIdForRel = nonEmpty(don?.urlDonId);
  const donThuLyMoiCungNguoiBanAn = relatedParsed.filter(({ raw, keys }) => {
    const tag = nonEmpty(raw?.tag);
    if (!tag || !tagSet.has(fold(tag)) || nguoi.length === 0 || !keys.some((k) => nguoiSeen.has(k))) return false;
    const relSoBa = nonEmpty(raw?.baQd?.so);
    if (curSoBaFold && relSoBa && fold(relSoBa) !== curSoBaFold) return false;
    const relNgayBa = normalizeIso(raw?.baQd?.ngay?.iso);
    return !(curNgayBa && relNgayBa && relNgayBa !== curNgayBa);
  }).map(({ raw }) => ({
    thu_tuc: chuanHoaThuTuc(raw?.thuTucGiaiQuyet),
    co_ket_qua: Boolean(nonEmpty(raw?.ketQuaGiaiQuyetTomTat)) && !laVksDangGiaiQuyet(nonEmpty(raw?.ketQuaGiaiQuyetTomTat)),
  }));
  const don_lien_quan_thu_ly_moi_cung_nguoi_cung_ban_an = donThuLyMoiCungNguoiBanAn.length;
  const don_lien_quan_thu_ly_moi_cung_tai_tham = donThuLyMoiCungNguoiBanAn.filter((d) => d.thu_tuc === 'tai_tham').length;
  const don_lien_quan_thu_ly_moi_gdt_co_ket_qua = donThuLyMoiCungNguoiBanAn.filter((d) => d.thu_tuc === 'giam_doc_tham' && d.co_ket_qua).length;
  const don_lien_quan_thu_ly_moi_gdt_chua_ket_qua = donThuLyMoiCungNguoiBanAn.filter((d) => d.thu_tuc === 'giam_doc_tham' && !d.co_ket_qua).length;
  const don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_gdt = donThuLyMoiCungNguoiBanAn.length > 0 && donThuLyMoiCungNguoiBanAn.every((d) => d.thu_tuc === 'giam_doc_tham');
  const don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_co_ket_qua = don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_gdt && donThuLyMoiCungNguoiBanAn.every((d) => d.co_ket_qua);
  const don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_chua_ket_qua = don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_gdt && donThuLyMoiCungNguoiBanAn.every((d) => !d.co_ket_qua);
  let co_don_lien_quan_cung_nguoi_cung_ban_an = false;
  if (nguoi.length > 0) {
    for (const { raw: d, keys } of relatedParsed) {
      if (currentUrlIdForRel && nonEmpty(d?.rowKey) === currentUrlIdForRel) continue;
      if (!keys.some((k) => nguoiSeen.has(k))) continue;
      const relSoBa = nonEmpty(d?.baQd?.so);
      if (curSoBaFold && relSoBa && fold(relSoBa) !== curSoBaFold) continue;
      const relNgayBa = normalizeIso(d?.baQd?.ngay?.iso);
      if (curNgayBa && relNgayBa && relNgayBa !== curNgayBa) continue;
      co_don_lien_quan_cung_nguoi_cung_ban_an = true;
      break;
    }
  }

  // T-15: đơn liên quan đã thụ lý của cùng người + cùng bản án mà kết quả giải quyết ghi "Viện kiểm sát đang giải quyết"
  // (Phong chốt 28/11: -> trả lại, lý do VKS đang giải quyết; nếu đơn nộp lại kèm kết quả của VKS thì thụ lý mới -> cần đọc PDF, chưa tự động).
  // T-17: chữ "Viện kiểm sát đang giải quyết" chỉ chặn khi chưa có đơn thụ lý mới nhận SAU ngày thông báo VKS
  // (backtest 111688: nộp lại sau thông báo VKS đã được thụ lý mới -> đơn hiện tại là trùng với đơn đó, không trả lại).
  let ket_qua_vks_dang_giai_quyet = false;
  if (nguoi.length > 0) {
    const vksNgay: (string | null)[] = [];
    const thuLyMoiNgayNhan: string[] = [];
    for (const { raw: d, keys } of relatedParsed) {
      if (currentUrlIdForRel && nonEmpty(d?.rowKey) === currentUrlIdForRel) continue;
      if (!keys.some((k) => nguoiSeen.has(k))) continue;
      const tag = nonEmpty(d?.tag);
      if (!tag || !tagSet.has(fold(tag))) continue;
      const relSoBa = nonEmpty(d?.baQd?.so);
      if (curSoBaFold && relSoBa && fold(relSoBa) !== curSoBaFold) continue;
      const relNgayBa = normalizeIso(d?.baQd?.ngay?.iso);
      if (curNgayBa && relNgayBa && relNgayBa !== curNgayBa) continue;
      const ngayNhan = normalizeIso(d?.ngayNhan?.iso);
      if (ngayNhan) thuLyMoiNgayNhan.push(ngayNhan);
      const kq = nonEmpty(d?.ketQuaGiaiQuyetTomTat);
      if (laVksDangGiaiQuyet(kq)) vksNgay.push(layNgayThongBaoVks(kq));
    }
    if (vksNgay.length > 0) {
      const moc = vksNgay.filter((x): x is string => x !== null).sort().pop() ?? null;
      ket_qua_vks_dang_giai_quyet = moc === null || !thuLyMoiNgayNhan.some((n) => n > moc);
    }
  }

  // Cờ cần hỏi tự động
  const canh_bao_hoi: CanhBaoHoiCode[] = [];
  const pushFlag = (c: CanhBaoHoiCode) => {
    if (!canh_bao_hoi.includes(c)) canh_bao_hoi.push(c);
  };

  if (co_ban_scan === false) pushFlag('don_he_cu');
  if (co_ban_scan === null) pushFlag('chua_ro_ban_scan');
  if (loai_form !== 'gdt_tt') pushFlag('loai_don_chua_ho_tro');
  if (loai_form === 'gdt_tt' && (thu_tuc === null || thu_tuc === 'chua_xac_dinh')) pushFlag('thu_tuc_chua_xac_dinh');
  if (thu_tuc === 'ket_hop') pushFlag('thu_tuc_ket_hop');
  if (loai_form === 'gdt_tt' && !co_ban_an) pushFlag('thieu_ban_an');
  if (nhieuToaSoTham) pushFlag('nhieu_toa_so_tham');
  if (loai_form === 'gdt_tt' && cap_xet_xu === 'so_tham' && la_toa_cap_duoi === true && toa_cap_tren === null && co_ban_scan !== false) {
    pushFlag('khong_suy_ra_toa_tinh');
  }
  if (loai_form === 'gdt_tt' && cap_xet_xu === 'so_tham' && la_toa_cap_duoi === false) {
    pushFlag('so_tham_toa_tinh');
  }
  if (
    loai_form === 'gdt_tt' &&
    co_ban_an &&
    thu_tuc !== null &&
    !params.thuTucKhongThoiHan.giaTri.includes(thu_tuc) &&
    ngay_hieu_luc === null
  ) {
    pushFlag('ngay_hieu_luc_chua_ro');
  }
  if (nguoi_thieu_ten) pushFlag('nguoi_thieu_ten');
  if (cung_ban_an_khac_nguoi) pushFlag('cung_ban_an_khac_nguoi');
  if (co_don_lien_quan_cung_nguoi_cung_ban_an && !day_du && !mot_phan) {
    pushFlag('co_don_lien_quan_cung_nguoi_cung_ban_an');
  }
  if (!co_ngay_gui_chac_chan) pushFlag('ngay_gui_khong_chac_chan');
  if (cong_van_lech_moc) pushFlag('cong_van_chuyen_moc_ngay');
  // LLM đọc nội dung đơn thấy số bản án đề nghị (đã kiểm chứng có trong đơn) KHÁC số bản án đang điền ở form (vd OCR điền nhầm bản sơ thẩm – đơn 5708).
  const llmSo = llm?.ban_an_de_nghi?.so ?? null;
  const gonSo = (x: string) => fold(x).replace(/[^a-z0-9]/g, ''); // "471/2026/DS/PT" = "471/2026/DSPT" (hệ thật 02/12)
  const llm_ban_an_khac_form = !!(llmSo && co_ban_an && nonEmpty(ba?.soBanAnQd) && gonSo(llmSo) !== gonSo(String(ba?.soBanAnQd)));
  if (llm_ban_an_khac_form) pushFlag('llm_ban_an_khac_form');
  if (thu_tuc_vision_doan) pushFlag('thu_tuc_vision_doan');
  if (co_uy_quyen) pushFlag('co_uy_quyen');
  if (nguoi_dung_don_khong_doc_duoc) pushFlag('nguoi_dung_don_khong_doc_duoc');
  if (noi_dung_loai === null) pushFlag('noi_dung_chua_co_text');
  if (can_xem_scan) pushFlag('can_xem_scan');
  if (thieu_cccd_ca_nhan) pushFlag('thieu_cccd_ca_nhan');
  if (noi_dung_loai?.includes('bo_sung_ho_so')) pushFlag('bo_sung_ho_so_can_xem');
  if (!co_ban_an && noi_dung_loai?.includes('khang_cao') && !noi_dung_loai.includes('bo_sung_ho_so')) {
    pushFlag('chua_biet_toa_nhan');
  }
  const readWarnings = [...new Set([...(record?.canhBao ?? []), ...(don?.canhBao ?? [])].filter(Boolean))];
  if (readWarnings.length > 0) pushFlag('don_co_canh_bao_doc');

  return {
    loai_form,
    co_ban_scan,
    thu_tuc,
    thu_tuc_vision_doan,
    llm_thu_tuc: llm?.thu_tuc ?? null,
    llm_ban_an_so: llmSo,
    llm_ban_an_khac_form,
    la_cong_van_chuyen,
    co_quan_chuyen,
    ngay_cong_van,
    cap_xet_xu,
    co_ban_an,
    toa_so_tham,
    la_toa_cap_duoi,
    toa_cap_tren,
    nguoi,
    nguoi_thieu_ten,
    thieu_cccd_ca_nhan,
    thieu_cccd_xac_nhan,
    nguoi_dung_don_khong_doc_duoc,
    co_uy_quyen,
    nguoi_gui_la_to_chuc,
    noi_dung_loai,
    noi_dung_gui_vks,
    ngay_hieu_luc,
    ngay_gui,
    co_ngay_gui_chac_chan,
    so_nam_tu_hieu_luc_den_gui,
    trong_han_1_nam,
    qua_1_nam_trong_3_nam,
    qua_3_nam,
    qua_5_nam,
    don_lien_quan_thu_ly_moi,
    don_lien_quan_thu_ly_moi_cung_nguoi_cung_ban_an,
    don_lien_quan_thu_ly_moi_cung_tai_tham,
    don_lien_quan_thu_ly_moi_gdt_co_ket_qua,
    don_lien_quan_thu_ly_moi_gdt_chua_ket_qua,
    don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_gdt,
    don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_co_ket_qua,
    don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_chua_ket_qua,
    don_lien_quan_da_tra_lai,
    co_don_lien_quan_da_tra_lai,
    trung_don_da_tra_lai,
    co_don_lien_quan_cung_nguoi_cung_ban_an,
    trung: {
      day_du,
      mot_phan,
      nguoi_chua_phu,
      don_trung_ma,
      loai,
    },
    cung_ban_an_khac_nguoi,
    da_tung_nop_trong_nam_dau,
    ket_qua_vks_dang_giai_quyet,
    canh_bao_hoi,
    canh_bao_du_lieu,
  };
}
