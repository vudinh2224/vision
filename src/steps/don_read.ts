import crypto from 'node:crypto';
import type { Page } from 'playwright';
import { WorkError, type RunContext, type StepFn } from '../engine/types';
import { donLabel } from '../util/don-label';
import { chuanHoaTen } from '../util/ten';
import { PAGE_DUMP_JS, type RawField, type RawPage } from './don_dom';

export const PHIEN_BAN_BO_DOC = 'don-read/3';

export interface Ngay { iso: string | null; raw: string }
export const parseNgay = (raw: string | null | undefined): Ngay | null => {
  const s = (raw ?? '').trim(); if (!s || s === '-') return null;
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  return { iso: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null, raw: s };
};

export type LoaiForm = 'gdt_tt' | 'khieu_nai_to_cao';
export interface NguoiThamGia { hoTenGoc: string; hoTenChuanHoa: string; khoaSoSanh: string; daiDienUyQuyenCho: string | null; coNamSinh: boolean }

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

export async function dumpPage(page: Page): Promise<RawPage> {
  return (await page.evaluate(PAGE_DUMP_JS)) as RawPage;
}

/** Phân tích dữ liệu thô của trang sửa đơn thành đối tượng có cấu trúc. Hàm thuần: kiểm thử trực tiếp trên fixture. */
export function parseDon(raw: RawPage): { outcome: 'ok' | 'unsupported_form'; formName: string; don?: any; soTruong: number } {
  const canhBao: string[] = [];
  const m = /Chỉnh sửa\s+(.+?)\s+-\s+Mã đơn:\s*(\S+)\s+-\s+Người đứng đơn:\s*(.*)$/.exec(raw.title);
  const loaiHinhDon = m?.[1] ?? null; const maDon = m?.[2] ?? null; const nguoiTieuDe = m?.[3] ?? null;
  const f = raw.fields; let truong = 0;
  const get = (id: string): RawField | undefined => f[id];
  const text = (id: string): string | null => { const x = get(id); if (!x) return null; const v = (x.shown ?? x.value ?? '').trim(); return v ? v : null; };
  const val = (id: string): string | null => { const x = get(id); if (!x) return null; const v = (x.value ?? '').trim(); return v ? v : null; };
  const checked = (id: string): boolean | null => { const x = get(id); return x ? x.checked : null; };
  const radio = (name: string) => { const list = raw.radiosByName[name] ?? get(name)?.radios ?? null; if (!list) return null; const on = list.find((r) => r.checked); return { value: on?.value ?? null, label: on?.label ?? null, heThongGoiYRaw: list.find((r) => r.labelChecked && !r.checked)?.value ?? null }; };

  let loaiForm: LoaiForm | null = null;
  if (!loaiHinhDon) { if (get('thongTinBanAn_loaiDonKNTC')) loaiForm = 'khieu_nai_to_cao'; else if (get('thongTinBanAn_capXetXu')) loaiForm = 'gdt_tt'; } // trang Chi tiết không có tiêu đề "Chỉnh sửa …": nhận dạng theo trường
  // "CV chuyển đơn" (đơn kèm công văn chuyển của cơ quan khác, hệ thật 02/12): cùng bộ ô với đơn GĐT/TT, thêm ô "Loại đơn chuyển" và bảng
  // "Danh sách công văn". Loại đơn chuyển là GĐT/TT → đọc như đơn GĐT/TT kèm phần công văn; loại khác → chưa hỗ trợ.
  const laCongVan = !!loaiHinhDon && /(^|\s)(cv|cong van) chuyen don/.test(fold(loaiHinhDon));
  const loaiDonChuyen = text('loaiDonChuyen');
  if (laCongVan) { if (loaiDonChuyen && /gdt/.test(fold(loaiDonChuyen))) loaiForm = 'gdt_tt'; }
  else if (loaiHinhDon) { const k = fold(loaiHinhDon); if (/gdt/.test(k)) loaiForm = 'gdt_tt'; else if (/khieu nai/.test(k) && /to cao/.test(k)) loaiForm = 'khieu_nai_to_cao'; }
  if (!loaiForm) return { outcome: 'unsupported_form', formName: laCongVan ? `${loaiHinhDon} (loại đơn chuyển: ${loaiDonChuyen ?? 'không đọc được'})` : (loaiHinhDon ?? '(không đọc được tiêu đề)'), soTruong: 0 };

  const need = (id: string) => { if (!get(id)) canhBao.push(`không thấy trường ${id}`); else truong++; };
  const common = ['hinhThucNhan', 'soHieuDon', 'ngayTiepNhan', 'ngayLamDon', 'nguoiGuiDon', 'noiDung'].map((x) => `thongTinChiTietDon_${x}`);
  const banAnIds = ['loaiQdBa', 'soBanAnQd', 'ngayBanAnQd'].map((x) => `thongTinBanAn_${x}`);
  const xuLyIds = ['noiChuyenDen'].map((x) => `thongTinChuyenDonVO_${x}`);
  [...common, ...banAnIds, ...xuLyIds].forEach(need);
  // Khối thông tin bản án có thể vắng ở đơn chuyển ngoài/lưu theo dõi: chỉ đếm, không cảnh báo.
  (loaiForm === 'gdt_tt' ? ['thongTinBanAn_capXetXu', 'thongTinBanAn_thuTucGiaiQuyet'] : ['thongTinBanAn_loaiDonKNTC', 'thongTinBanAn_lanGiaiQuyetKhieuNai']).forEach((id) => { if (get(id)) truong++; });

  const noiDungRaw = get('thongTinChiTietDon_noiDung')?.value ?? '';
  const daXuLyText = raw.saved.find((s) => s && !/^dự kiến$/i.test(s)) ?? null;
  const dia = (p: string) => ({ tinh: text(`thongTinChiTietDon_${p}_tenTinh`) ?? text(`thongTinChiTietDon_${p}_maTinh`), huyen: text(`thongTinChiTietDon_${p}_tenHuyen`), xa: text(`thongTinChiTietDon_${p}_tenXa`) ?? text(`thongTinChiTietDon_${p}_maXa`), chiTiet: val(`thongTinChiTietDon_${p}_diaChi`) });

  // người đứng đơn: nhóm nguoiLienQuan_dsNguoiDungDon_<i>_*
  const nguoiDungDon: any[] = [];
  for (let i = 0; Object.keys(f).some((k) => k.startsWith(`nguoiLienQuan_dsNguoiDungDon_${i}_`) && (f[k].value ?? '').trim()); i++) {
    const p = `nguoiLienQuan_dsNguoiDungDon_${i}_`;
    // Người đứng đơn là cơ quan/tổ chức: đọc từ phapNhan_tenFullVi hoặc ô chứa "coQuan" khi không có tenDoiTuongLienQuan; ghi lại mã các ô có giá trị để xác minh.
    const idsCoGiaTri = Object.keys(f).filter((k) => k.startsWith(p) && (f[k].value ?? '').trim()).map((k) => k.slice(p.length));
    const coQuanKey = idsCoGiaTri.find((k) => /co_?quan/i.test(k));
    const tenCoQuan = coQuanKey ? val(`${p}${coQuanKey}`) : null;
    const tenCaNhan = val(`${p}tenDoiTuongLienQuan`);
    const tenPhapNhan = val(`${p}phapNhan_tenFullVi`);
    const dungPhapNhan = !tenCaNhan && !!tenPhapNhan;
    if (!tenCaNhan && !tenPhapNhan && !tenCoQuan) canhBao.push(`người đứng đơn #${i + 1}: không thấy tên ở ô quen thuộc; các ô có giá trị: ${idsCoGiaTri.join(', ') || 'không'}.`);
    const pieces = dungPhapNhan ? [tenPhapNhan!] : String(tenCaNhan ?? tenCoQuan ?? '').split(/\s*[,;]\s*/).filter(Boolean);
    if (!dungPhapNhan && pieces.length > 1) canhBao.push(`người đứng đơn #${i + 1}: ô tên chứa ${pieces.length} người (cách nhau bằng dấu phẩy), đã tách riêng.`);
    const loaiDoiTuong = dungPhapNhan ? 'Doanh nghiệp, tổ chức' : (radio(`${p}loaiDoiTuong`)?.label ?? null);
    for (const piece of pieces.length ? pieces : ['']) {
    const t = chuanHoaTen(piece);
    canhBao.push(...t.canhBao.map((c) => `người đứng đơn #${i + 1}: ${c}`));
    nguoiDungDon.push({ coQuan: tenCoQuan, cacOCoGiaTri: idsCoGiaTri, tuCach: text(`${p}loaiConNguoi`), loaiDoiTuong, hoTenGoc: t.hoTenGoc, hoTenChuanHoa: t.hoTenChuanHoa, khoaSoSanh: t.khoaSoSanh, daiDienUyQuyenCho: t.daiDienUyQuyenCho, chuThich: t.chuThich, namSinhTrongTen: t.namSinh, gioiTinh: text(`${p}gioiTinh`), coNamSinh: !!val(`${p}ngaySinh`), coCccd: !!val(`${p}soCccd`), coSoDienThoai: !!val(`${p}sdt`) });
    truong++;
    }
  }

  // Đơn chưa/không có khối "Người đứng đơn" (vd đơn chuyển ngoài, OCR lỗi): dự phòng từ ô "Người gửi", đánh dấu nguồn để không nhầm là dữ liệu đã nhập.
  let nguoiLienQuanIds: string[] | undefined;
  if (nguoiDungDon.length === 0 && val('thongTinChiTietDon_nguoiGuiDon')) {
    nguoiLienQuanIds = Object.keys(f).filter((k) => k.startsWith('nguoiLienQuan_')).sort();
    canhBao.push('khối người đứng đơn trống/không đọc được');
    for (const piece of String(val('thongTinChiTietDon_nguoiGuiDon')).split(/\s*[,;]\s*/).filter(Boolean)) {
      const t = chuanHoaTen(piece);
      nguoiDungDon.push({ tuCach: null, loaiDoiTuong: null, hoTenGoc: t.hoTenGoc, hoTenChuanHoa: t.hoTenChuanHoa, khoaSoSanh: t.khoaSoSanh, daiDienUyQuyenCho: t.daiDienUyQuyenCho, chuThich: t.chuThich, namSinhTrongTen: t.namSinh, gioiTinh: null, coNamSinh: false, coCccd: false, coSoDienThoai: false, nguon: 'nguoiGuiDon' });
    }
  }

  const thamGia = (heading: RegExp): NguoiThamGia[] => {
    const t = raw.tables.find((x) => x.header[1] === 'Họ và tên' && x.header[2] === 'Năm sinh' && x.heading && heading.test(x.heading));
    if (!t) return [];
    return t.rows.map((r) => { const c = chuanHoaTen(r.cells[1]?.text ?? ''); return { hoTenGoc: c.hoTenGoc, hoTenChuanHoa: c.hoTenChuanHoa, khoaSoSanh: c.khoaSoSanh, daiDienUyQuyenCho: c.daiDienUyQuyenCho, coNamSinh: !!(r.cells[2]?.text ?? '').replace(/-/g, '').trim() }; }).filter((x) => x.hoTenGoc && !/chưa có dữ liệu/i.test(x.hoTenGoc));
  };

  const thoiHan = radio('thongTinBanAn_coThoiHanKN');
  const don: any = {
    loaiForm,
    tieuDe: { loaiHinhDon, maDon, nguoiDungDonTieuDe: nguoiTieuDe },
    thanhTienTrinh: { tomTatKetQuaDaLuu: daXuLyText, daXuLy: !!daXuLyText && !/^chưa/i.test(daXuLyText) && raw.buocXong !== false, ...(raw.buocXong !== undefined ? { buocXong: raw.buocXong } : {}) },
    thongTinChung: {
      hinhThucNhan: text('thongTinChiTietDon_hinhThucNhan'), soHieuDon: val('thongTinChiTietDon_soHieuDon'),
      ngayTiepNhan: parseNgay(val('thongTinChiTietDon_ngayTiepNhan')), ngayLamDon: parseNgay(val('thongTinChiTietDon_ngayLamDon')),
      maBiThu: val('thongTinChiTietDon_maBiThu'), ngayTheoDauBuuDien: parseNgay(val('thongTinChiTietDon_ngayTheoDauBuuDien')),
      nguoiGuiDon: val('thongTinChiTietDon_nguoiGuiDon'), coSoDienThoaiNguoiGui: !!val('thongTinChiTietDon_soDienThoaiNguoiGui'),
      diaChiBiThu: dia('diaChiBiThu'), diaChiLienLac: dia('diaChiLienLac'),
      hinhThucDon: loaiHinhDon, thuTucGiaiQuyet: text('thongTinBanAn_thuTucGiaiQuyet'),
    },
    noiDung: {
      doDai: noiDungRaw.length,
      co: noiDungRaw.trim().length > 0,
      hashSha256: noiDungRaw ? crypto.createHash('sha256').update(noiDungRaw).digest('hex') : null,
      text: noiDungRaw.trim() ? noiDungRaw : null,
    },
    ghiChu: val('thongTinChiTietDon_ghiChu'),
    nguoiDungDon,
    ...(nguoiLienQuanIds !== undefined ? { nguoiLienQuanIds } : {}),
    xuLy: {
      noiChuyenDen: text('thongTinChuyenDonVO_noiChuyenDen'), donViChuyenDenToaKhac: text('thongTinChuyenDonVO_tenDonViChuyenDenToaKhac'), donViChuyenDenNoiBo: text('thongTinChuyenDonVO_maDonViChuyenDenNoiBo') ?? val('thongTinChuyenDonVO_donViChuyenDenNoiBo'),
      trangThaiDon: text('thongTinChuyenDonVO_trangThaiDon'), trangThaiThuLyDon: text('thongTinChuyenDonVO_trangThaiThuLyDon'), lyDoTraLaiDon: text('thongTinChuyenDonVO_lyDoTraLaiDon'),
      isXinHoanThiHanhAn: checked('thongTinChuyenDonVO_isXinHoanThiHanhAn'), coNoiDungToCao: checked('thongTinChuyenDonVO_coNoiDungToCao'), yKienChiDao: text('thongTinChiTietDon_yKienChiDao'),
    },
    nguoiThamGiaToTung: { nguyenDon: thamGia(/^Nguyên đơn/), biDon: thamGia(/^Bị đơn/), nguoiCoQuyenLoiNghiaVu: thamGia(/^Người có quyền lợi/) },
    banScan: raw.banScan ?? { coKhungXem: false, soPhanTu: 0, coThongBaoKhongTaiDuoc: false },
    canhBao,
  };
  if (laCongVan) don.congVanChuyen = docCongVan(raw, loaiDonChuyen, canhBao);
  const toa = text('thongTinBanAn_maToaXetXu') ?? val('thongTinBanAn_tenToaXetXu');
  if (loaiForm === 'gdt_tt') {
    don.banAn = {
      loaiQdBa: text('thongTinBanAn_loaiQdBa'), loaiAn: text('thongTinChuyenDonVO_loaiVuAn'), soBanAnQd: val('thongTinBanAn_soBanAnQd'), ngayBanAnQd: parseNgay(val('thongTinBanAn_ngayBanAnQd')),
      toaXetXu: toa, capXetXu: text('thongTinBanAn_capXetXu'),
      coThoiHanKN: thoiHan ? { value: thoiHan.value, label: thoiHan.label, heThongGoiYRaw: thoiHan.heThongGoiYRaw } : null,
      hanKhangNghiHienThi: raw.hanKhangNghi, idDonTrung: val('thongTinBanAn_idDonTrung'), thongTinDonTrung: val('thongTinBanAn_thongTinDonTrung'),
    };
  } else {
    const lan = radio('thongTinBanAn_lanGiaiQuyetKhieuNai'); const loai = radio('thongTinBanAn_loaiDonKNTC');
    don.khieuNai = {
      loaiBaQd: text('thongTinBanAn_loaiQdBa'), loaiAn: text('thongTinChuyenDonVO_loaiVuAn'), loaiDonKNTC: loai ? { value: loai.value, label: loai.label } : null,
      lanGiaiQuyetKhieuNai: lan ? { value: lan.value, label: lan.label } : null, isKhieuNaiToCaoHanhVi: checked('thongTinBanAn_isKhieuNaiToCaoHanhVi'),
      soQuyetDinh: val('thongTinBanAn_soBanAnQd'), ngayQuyetDinh: parseNgay(val('thongTinBanAn_ngayBanAnQd')), toaRaQuyetDinh: toa,
      idDonTrung: val('thongTinBanAn_idDonTrung'), thongTinDonTrung: val('thongTinBanAn_thongTinDonTrung'),
    };
  }
  return { outcome: 'ok', formName: loaiHinhDon ?? '', don, soTruong: truong };
}

/** Bảng "Danh sách công văn" (khối "Thông tin công văn chuyển đơn") và bảng "Đơn thụ lý kèm" của trang CV chuyển đơn. Đọc theo tên cột, không theo vị trí. */
function docCongVan(raw: RawPage, loaiDonChuyen: string | null, canhBao: string[]) {
  const bang = raw.tables.find((t) => t.header.includes('Số công văn') && t.header.includes('Trích yếu'));
  const cot = (t: RawPage['tables'][number], ten: string) => t.header.indexOf(ten);
  const danhSach = (bang?.rows ?? []).map((r) => {
    const o = (ten: string) => { const i = bang ? cot(bang, ten) : -1; const v = i >= 0 ? (r.cells[i]?.text ?? '').trim() : ''; return v || null; };
    return { soCongVan: o('Số công văn'), ngayCongVan: parseNgay(o('Ngày công văn')), loaiCongVan: o('Loại công văn'), ngayNhan: parseNgay(o('Ngày nhận')), trichYeu: o('Trích yếu'), congVanChinh: o('Công văn chính'), donViGui: o('Đơn vị gửi/Người gửi') };
  }).filter((x) => x.soCongVan || x.trichYeu);
  if (!bang) canhBao.push('đơn CV chuyển đơn nhưng không thấy bảng "Danh sách công văn"');
  else if (!danhSach.length) canhBao.push('đơn CV chuyển đơn nhưng bảng "Danh sách công văn" trống');
  const kem = raw.tables.find((t) => t.header.includes('Số đơn') && t.header.includes('Loại văn bản'));
  const soDonThuLyKem = (kem?.rows ?? []).filter((r) => r.cells.some((c) => c.text.trim()) && !r.cells.some((c) => /chưa có đơn thụ lý kèm/i.test(c.text))).length;
  return { loaiDonChuyen, danhSach, soDonThuLyKem };
}

const urlDonId = (page: Page) => /\/(?:them-moi|chi-tiet)\/([\w-]+)/.exec(new URL(page.url()).pathname)?.[1] ?? null;

export const read_don: StepFn = async (ctx: RunContext) => {
  const raw = await dumpPage(ctx.page);
  if (!raw.title && Object.keys(raw.fields).length === 0) throw new WorkError('not_edit_page', 'Trang hiện tại không phải trang sửa đơn (không thấy tiêu đề và các ô thông tin).', undefined, 'error');
  const r = parseDon(raw);
  if (r.outcome === 'unsupported_form') {
    ctx.log.warn(`Loại đơn chưa hỗ trợ: "${r.formName}". Bỏ qua đơn này.`, undefined, 'work');
    return { outcome: 'unsupported_form', message: `Loại đơn chưa hỗ trợ: ${r.formName}` };
  }
  const don = r.don; don.urlDonId = urlDonId(ctx.page);
  if (!don.tieuDe.maDon) don.tieuDe.maDon = (ctx.vars.item as any)?.maDon ?? null; // trang Chi tiết không có tiêu đề: lấy mã đơn từ hàng danh sách
  const label = donLabel(don);
  for (const w of don.canhBao) ctx.log.warn(`Đơn ${label}: ${w}`, undefined, 'work');
  ctx.vars.don = don;
  ctx.log.info(`Đã đọc đơn ${label} (${don.loaiForm}): ${r.soTruong} trường, ${don.canhBao.length} cảnh báo.`);
  return { message: `Đã đọc đơn ${label} (${don.loaiForm}): ${r.soTruong} trường, ${don.canhBao.length} cảnh báo.` };
};
