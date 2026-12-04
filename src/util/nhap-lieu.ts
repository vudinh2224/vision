/**
 * Quy tắc THUẦN (không đụng trang web) để Vision tự điền các ô bắt buộc còn trống và chuẩn bị "lưu tạm".
 * Mỗi quy tắc chỉ trả giá trị khi có CĂN CỨ CHẮC CHẮN trong dữ liệu của chính đơn; không chắc → null (để hỏi người dùng).
 * Kiểm thử đơn vị: test/nhap-lieu.unit.ts.
 */

export const fold = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Bộ giá trị khối "Xử lý đơn" (hoặc "Xử lý công văn chuyển đơn") mà Phong cho phép Vision bấm "Lưu thông tin" (03/12):
 * Nội bộ · Phòng Tiếp công dân… · Đơn đủ điều kiện · Thụ lý đơn "Không". Đơn vẫn nằm ở phòng, chưa chuyển đi đâu.
 * Đây là ĐIỀU KIỆN AN TOÀN, không phải tham số tùy chỉnh: sai bất kỳ ô nào → KHÔNG bấm Lưu.
 */
export const XU_LY_AN_TOAN = {
  noiChuyenDen: 'Nội bộ',
  donViBatDau: 'Phòng Tiếp công dân',
  trangThaiDon: 'Đơn đủ điều kiện',
  trangThaiThuLyDon: 'Không',
} as const;

export const ID_XU_LY = {
  noiChuyenDen: 'thongTinChuyenDonVO_noiChuyenDen',
  donVi: 'thongTinChuyenDonVO_maDonViChuyenDenNoiBo',
  trangThaiDon: 'thongTinChuyenDonVO_trangThaiDon',
  trangThaiThuLyDon: 'thongTinChuyenDonVO_trangThaiThuLyDon',
} as const;

export interface GiaTriXuLy { noiChuyenDen: string | null; donVi: string | null; trangThaiDon: string | null; trangThaiThuLyDon: string | null }

/** Các ô của khối Xử lý đơn KHÔNG đúng bộ giá trị an toàn (rỗng = được phép lưu). */
export function kiemTraXuLyAnToan(v: GiaTriXuLy): string[] {
  const sai: string[] = [];
  const eq = (a: string | null, b: string) => fold(a) === fold(b);
  if (!eq(v.noiChuyenDen, XU_LY_AN_TOAN.noiChuyenDen)) sai.push(`Nơi chuyển đến = "${v.noiChuyenDen ?? ''}" (cần "${XU_LY_AN_TOAN.noiChuyenDen}")`);
  if (!fold(v.donVi).startsWith(fold(XU_LY_AN_TOAN.donViBatDau))) sai.push(`Đơn vị chuyển đến = "${v.donVi ?? ''}" (cần "${XU_LY_AN_TOAN.donViBatDau}…")`);
  if (!eq(v.trangThaiDon, XU_LY_AN_TOAN.trangThaiDon)) sai.push(`Trạng thái đơn = "${v.trangThaiDon ?? ''}" (cần "${XU_LY_AN_TOAN.trangThaiDon}")`);
  if (!eq(v.trangThaiThuLyDon, XU_LY_AN_TOAN.trangThaiThuLyDon)) sai.push(`Thụ lý đơn = "${v.trangThaiThuLyDon ?? ''}" (cần "${XU_LY_AN_TOAN.trangThaiThuLyDon}")`);
  return sai;
}

/**
 * Chuẩn hóa số điện thoại về dạng e-QLTA nhận (chỉ chữ số, vd "0912.345.678" → "0912345678"; "+84 912…" → "0912…").
 * Chỉ sửa khi ô CHỈ gồm chữ số và dấu ngăn cách, và kết quả là MỘT số hợp lệ (10–11 số, bắt đầu bằng 0).
 * Trả null khi không cần/không được sửa (vd ô có chữ, có hai số điện thoại).
 */
export function chuanHoaSdt(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s || !/^[+\d\s.\-()]+$/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (/^\+?\s*84/.test(s) && d.startsWith('84')) d = `0${d.slice(2)}`;
  if (!/^0\d{9,10}$/.test(d)) return null;
  return d === s ? null : d;
}

/**
 * Giới tính theo số CCCD 12 số: chữ số thứ 4 là mã "thế kỷ và giới tính" (0 = Nam/1900s, 1 = Nữ/1900s, 2 = Nam/2000s, 3 = Nữ/2000s).
 * Chỉ nhận mã tỉnh 001–096 và mã thế kỷ 0–3; năm sinh (nếu có) phải khớp với 2 số năm trong CCCD.
 */
export function gioiTinhTuCccd(cccd: string | null | undefined, namSinh?: number | null): 'Nam' | 'Nữ' | null {
  const d = String(cccd ?? '').replace(/\s/g, '');
  if (!/^\d{12}$/.test(d)) return null;
  const tinh = Number(d.slice(0, 3)); const ma = Number(d[3]);
  if (tinh < 1 || tinh > 96 || ma > 3) return null;
  if (namSinh) { const nam = (ma < 2 ? 1900 : 2000) + Number(d.slice(4, 6)); if (nam !== namSinh) return null; }
  return ma % 2 === 0 ? 'Nam' : 'Nữ';
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Giới tính theo danh xưng đứng NGAY TRƯỚC họ tên đầy đủ trong đơn ("ông Nguyễn Văn A", "bà Trần Thị B"),
 * hoặc dòng "Giới tính: Nam/Nữ" khi đơn chỉ có một người. Bỏ qua mẫu "ông/bà". Thấy cả hai → không kết luận.
 * KHÔNG đoán theo tên đệm (dữ liệu đã lưu có người tên "Thị" ghi Nam).
 */
export function gioiTinhTuDanhXung(hoTen: string | null | undefined, ...vanBan: Array<string | null | undefined>): 'Nam' | 'Nữ' | null {
  const ten = fold(hoTen).replace(/^(ong|ba|cu ong|cu ba)\s+/, '');
  const goc = fold(hoTen);
  const thay = new Set<'Nam' | 'Nữ'>();
  if (/^(ong|cu ong)\s+\S/.test(goc)) thay.add('Nam');
  if (/^(ba|cu ba)\s+\S/.test(goc)) thay.add('Nữ');
  if (ten.split(' ').length >= 2) {
    const re = new RegExp(`(^|[^/\\w])(ong|ba)\\s*:?\\s+${escRe(ten)}(?![\\w])`, 'g');
    for (const t of vanBan) {
      for (const m of fold(t).matchAll(re)) thay.add(m[2] === 'ong' ? 'Nam' : 'Nữ');
    }
  }
  return thay.size === 1 ? [...thay][0] : null;
}

/** Dòng "Giới tính: Nam/Nữ" trong văn bản (chỉ dùng khi đơn có đúng một người đứng đơn). */
export function gioiTinhTuDong(...vanBan: Array<string | null | undefined>): 'Nam' | 'Nữ' | null {
  const thay = new Set<'Nam' | 'Nữ'>();
  for (const t of vanBan) for (const m of fold(t).matchAll(/gioi tinh\s*:?\s*(nam|nu)\b/g)) thay.add(m[1] === 'nam' ? 'Nam' : 'Nữ');
  return thay.size === 1 ? [...thay][0] : null;
}

const TIEN_TO_TINH = /^(tinh|thanh pho|tp\.?)\s+/;
const TIEN_TO_XA = /^(phuong|xa|thi tran|dac khu)\s+/;
const loi = (s: string, re: RegExp) => fold(s).replace(/[.,;:]+$/g, '').replace(re, '').trim();

/**
 * Chọn đúng MỘT mục trong danh sách địa danh (Tỉnh/Thành phố hoặc Phường/Xã) khớp với tên đọc được.
 * So khớp bỏ dấu, bỏ tiền tố ("Tỉnh", "Thành phố", "Phường", "Xã"…). Nhiều mục cùng khớp hoặc không mục nào → null.
 */
export function khopDiaDanh(ten: string | null | undefined, cacMuc: string[], loai: 'tinh' | 'xa'): string | null {
  const re = loai === 'tinh' ? TIEN_TO_TINH : TIEN_TO_XA;
  const k = loi(String(ten ?? ''), re);
  if (!k) return null;
  const hop = cacMuc.filter((m) => loi(m, re) === k);
  if (hop.length === 1) return hop[0];
  // Cùng lõi nhưng khác tiền tố (vd "Phường X" và "Xã X" cùng tỉnh): chỉ nhận khi tiền tố cũng khớp.
  const kDu = fold(ten).replace(/[.,;:]+$/g, '');
  const dung = hop.filter((m) => fold(m) === kDu);
  return dung.length === 1 ? dung[0] : null;
}

/**
 * Tìm địa danh trong một chuỗi địa chỉ tự do ("Thôn A, xã B, tỉnh C"): chỉ nhận khi tên mục đứng ngay sau tiền tố hành chính
 * ("tỉnh"/"thành phố"/"tp" hoặc "phường"/"xã"/"thị trấn"/"đặc khu") và đúng MỘT mục khớp.
 */
export function timDiaDanhTrongChuoi(chuoi: string | null | undefined, cacMuc: string[], loai: 'tinh' | 'xa'): string | null {
  const t = fold(chuoi);
  if (!t) return null;
  const re = loai === 'tinh' ? TIEN_TO_TINH : TIEN_TO_XA;
  const tienTo = loai === 'tinh' ? '(tinh|thanh pho|tp\\.?)' : '(phuong|xa|thi tran|dac khu)';
  const hop: Array<{ m: string; a: number; b: number }> = [];
  for (const m of cacMuc) {
    const k = loi(m, re);
    if (!k) continue;
    for (const x of t.matchAll(new RegExp(`(^|[\\s,;.(])${tienTo}\\s*${escRe(k)}(?![\\w])`, 'g'))) hop.push({ m, a: x.index!, b: x.index! + x[0].length });
  }
  // Bỏ mục chỉ khớp một PHẦN của tên dài hơn ở cùng chỗ ("tỉnh Mẫu" nằm trong "tỉnh Mẫu Sơn").
  const con = hop.filter((h) => !hop.some((k) => k.m !== h.m && k.a <= h.a && k.b >= h.b && k.b - k.a > h.b - h.a));
  const ten = [...new Set(con.map((h) => h.m))];
  return ten.length === 1 ? ten[0] : null;
}

/** Địa chỉ có dấu hiệu địa danh CŨ (trước sáp nhập 07/2025: còn cấp huyện/quận/thị xã) → không tự chọn Phường/Xã. */
export function laDiaChiCu(...chuoi: Array<string | null | undefined>): boolean {
  return chuoi.some((c) => /(^|[\s,;.])(huyen|quan|thi xa)\s+\S/.test(fold(c)));
}

/**
 * Giá trị LLM đề xuất để sửa lỗi định dạng chỉ được BỎ BỚT/ĐỔI CÁCH VIẾT, không thêm thông tin:
 * các chữ/số (bỏ dấu) của giá trị mới phải là dãy con theo thứ tự của giá trị cũ.
 */
export function chiDoiDinhDang(cu: string, moi: string): boolean {
  const a = fold(cu).replace(/[^a-z0-9]/g, ''); const b = fold(moi).replace(/[^a-z0-9]/g, '');
  if (!b || moi.trim() === cu.trim()) return false;
  let i = 0;
  for (const ch of a) { if (ch === b[i]) i++; if (i === b.length) return true; }
  return false;
}

export interface MucNhap { id: string; nhan: string; giaTri: string; nguon: string }
export interface KetQuaNhapLieu { daDien: MucNhap[]; conTrong: Array<{ id?: string; nhan: string; lyDo: string }> }
export type KetQuaLuu = 'da_luu' | 'bi_chan' | 'da_xu_ly_truoc' | 'co_don_trung' | 'khong_dat_xu_ly' | 'nghi_ocr_sai' | 'loi_nhap' | 'loi_he_thong' | 'hop_thoai' | 'khong_ro' | 'anh_tu_luu' | 'khong_tra_loi';

/**
 * Hệ thật 04/12 (đơn 5722): OCR ghi danh sách "Kính gửi" (Tòa án nhân dân Tối cao; Cơ quan Điều tra VKSND…) vào ô TÊN NGƯỜI ĐỨNG ĐƠN.
 * Cơ quan tư pháp nhận đơn gần như không bao giờ là người đứng đơn → nghi OCR sai: KHÔNG hỏi giới tính, KHÔNG tự lưu, hỏi anh.
 * (Tổ chức khác — công ty, hợp tác xã… — vẫn có thể là người đứng đơn: không chặn.) Trả về cụm từ khớp, hoặc null.
 */
export function laTenCoQuanNhanDon(ten: string | null | undefined): string | null {
  const f = fold(ten);
  const m = /\b(toa an nhan dan|tand(tc)?|vien kiem sat|vksnd(tc)?|co quan (canh sat )?dieu tra)\b/.exec(f);
  return m ? m[1] : null;
}

/** Tin Telegram ngắn cho một đơn. */
export function moTaLuuTam(ma: string, ketQua: KetQuaLuu, chiTiet: string, nhapLieu: KetQuaNhapLieu | undefined, daSua: string[]): string {
  const dong: string[] = [];
  if (ketQua === 'da_luu') dong.push(`✅ Đơn ${ma}: đã lưu tạm (Nội bộ · Phòng Tiếp công dân · Đủ điều kiện · Thụ lý "Không").`);
  else if (ketQua === 'anh_tu_luu') dong.push(`✅ Đơn ${ma}: anh đã tự nhập và lưu. Em ghi lại các ô anh nhập để học.`);
  else if (ketQua === 'khong_tra_loi') dong.push(`⏭ Đơn ${ma}: bỏ qua — ${chiTiet}`);
  else dong.push(`⚠️ Đơn ${ma}: CHƯA lưu — ${chiTiet}`);
  if (nhapLieu?.daDien.length) dong.push(`Em đã điền: ${nhapLieu.daDien.map((x) => `${x.nhan} = ${x.giaTri} (${x.nguon})`).join(' · ')}`);
  if (daSua.length) dong.push(`Em đã sửa: ${daSua.join(' · ')}`);
  if (ketQua !== 'da_luu' && ketQua !== 'khong_tra_loi' && nhapLieu?.conTrong.length) dong.push(`Còn thiếu: ${nhapLieu.conTrong.map((x) => `${x.nhan} (${x.lyDo})`).join(' · ')}`);
  return dong.join('\n');
}


export interface BanGhiLuuTam { maDon: string; ketQua: KetQuaLuu; chiTiet?: string; id?: string }

/**
 * Phong 04/12: hết lượt "Xử lý các đơn đang chờ" gửi danh sách chi tiết. Một đơn có nhiều bản ghi thì lấy bản ghi cuối.
 * loiKyThuat: đơn bị lỗi giữa chừng (không tới bước lưu); conLai: số đơn chưa làm; dung: lý do lượt dừng sớm (nếu có).
 */
export function tomTatLuotLuuTam(banGhi: BanGhiLuuTam[], loiKyThuat: Array<{ maDon: string; lyDo: string }>, conLai: number, dung?: string): string {
  const cuoi = new Map<string, BanGhiLuuTam>();
  for (const b of banGhi) cuoi.set(b.id || b.maDon, b);
  const ds = [...cuoi.values()];
  const nhom = (k: KetQuaLuu[]) => ds.filter((b) => k.includes(b.ketQua));
  const daLuu = nhom(['da_luu']); const anhLuu = nhom(['anh_tu_luu']); const khongTraLoi = nhom(['khong_tra_loi']);
  const chuaLuu = ds.filter((b) => !['da_luu', 'anh_tu_luu', 'khong_tra_loi'].includes(b.ketQua));
  const coBanGhi = new Set(ds.map((b) => b.maDon));
  const tong = ds.length + loiKyThuat.filter((x) => !coBanGhi.has(x.maDon)).length;
  const ngan = (s: string | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const dong: string[] = [`📋 ${dung ? 'Lượt "Xử lý các đơn đang chờ" DỪNG SỚM' : 'Xong lượt "Xử lý các đơn đang chờ"'}: đã làm ${tong} đơn.`];
  if (dung) dong.push(`Lý do dừng: ${ngan(dung)}`);
  if (!tong) dong.push('Không có đơn chờ xử lý nào mới để làm.');
  if (daLuu.length) dong.push(`✅ Đã lưu (${daLuu.length}): ${daLuu.map((b) => b.maDon).join(', ')}`);
  if (anhLuu.length) dong.push(`👤 Anh tự lưu (${anhLuu.length}): ${anhLuu.map((b) => b.maDon).join(', ')}`);
  if (khongTraLoi.length) dong.push(`⏭ Bỏ qua vì anh chưa trả lời (${khongTraLoi.length}): ${khongTraLoi.map((b) => b.maDon).join(', ')} — lượt sau em hỏi lại.`);
  if (chuaLuu.length) { dong.push(`⚠️ Chưa lưu (${chuaLuu.length}):`); for (const b of chuaLuu) dong.push(`• ${b.maDon} — ${ngan(b.chiTiet) || b.ketQua}`); }
  const loi = loiKyThuat.filter((x) => !coBanGhi.has(x.maDon));
  if (loi.length) { dong.push(`❌ Không làm được (${loi.length}):`); for (const x of loi) dong.push(`• ${x.maDon} — ${ngan(x.lyDo)}`); }
  if (conLai > 0) dong.push(`Còn ${conLai} đơn chưa làm trong lượt này.`);
  return dong.join('\n');
}

/** Lấy các bản ghi data/luu-tam.jsonl của MỘT lượt chạy (theo runId). Dòng hỏng bị bỏ. */
export function banGhiCuaLuot(noiDungJsonl: string, runId: string): BanGhiLuuTam[] {
  const out: BanGhiLuuTam[] = [];
  for (const line of noiDungJsonl.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const x = JSON.parse(line);
      if (x?.runId === runId && x.ketQua) out.push({ maDon: String(x.maDon ?? String(x.urlDonId ?? '').slice(0, 8)), ketQua: x.ketQua, chiTiet: x.chiTiet, id: x.urlDonId ? String(x.urlDonId) : undefined });
    } catch { /* dòng hỏng: bỏ */ }
  }
  return out;
}
