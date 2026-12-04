import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBacktest, formatCoBanScanLabel, getCoBanScan } from '../src/rules/backtest';
import { suggest, suggestWithDrafts } from '../src/rules/engine';
import { addCalendarYears, computeFacts, diffCalendar } from '../src/rules/facts';
import { loadNhanXacNhan, loadParams, loadRules, loadToaCapTren, validateNhanXacNhan, validateParams, validateRules } from '../src/rules/loader';
import { runSoSanh } from '../src/rules/so-sanh';
import { runSoiCa } from '../src/rules/soi-ca';
import { traCuuToaCapTren, laToaTinhThanhPhoTw, lamSachTenToa } from '../src/rules/toa';
import { thucTe } from '../src/rules/truth';
import type { CaRecord, NguoiDungDonRecord, Rule, SuggestionFile, ToaCapTrenConfig } from '../src/rules/types';
import { evalWhen } from '../src/rules/when';
import { mergeDefaultTelegramCommands } from '../src/settings';
import { chuanHoaTen } from '../src/util/ten';
import { khopTrangThai } from '../src/steps/collect';
import { donViTheoLoaiAn, keHoachDien } from '../src/steps/dien_form';
const params = loadParams();
const { rules, phien_ban_luat } = loadRules();

function makeNguoi(raw: string, extra: Partial<NguoiDungDonRecord> = {}): NguoiDungDonRecord {
  const t = chuanHoaTen(raw);
  return {
    loaiDoiTuong: 'Cá nhân',
    coCccd: true,
    hoTenGoc: t.hoTenGoc,
    hoTenChuanHoa: t.hoTenChuanHoa,
    khoaSoSanh: t.khoaSoSanh,
    daiDienUyQuyenCho: t.daiDienUyQuyenCho,
    chuThich: t.chuThich,
    namSinhTrongTen: t.namSinh,
    ...extra,
  };
}

function makeRelatedDon(opts: {
  rowKey?: string;
  soHieu?: string;
  nguoi?: string;
  ngayNhan?: string;
  thuTuc?: string;
  tag?: string;
  ketQua?: string | null;
  nguoiNhap?: string;
}) {
  const t = chuanHoaTen(opts.nguoi ?? 'Nguyễn Văn A');
  return {
    rowKey: opts.rowKey ?? 'rel-1',
    soHieu: opts.soHieu ?? '09D99900001',
    nguoiDungDon: {
      goc: opts.nguoi ?? 'Nguyễn Văn A',
      hoTenChuanHoa: t.hoTenChuanHoa,
      khoaSoSanh: t.khoaSoSanh,
      daiDienUyQuyenCho: t.daiDienUyQuyenCho,
    },
    ngayNhan: opts.ngayNhan ? { iso: opts.ngayNhan, raw: opts.ngayNhan } : null,
    thuTucGiaiQuyet: opts.thuTuc ?? 'Giám đốc thẩm',
    tag: opts.tag ?? 'Thụ lý mới',
    ketQuaGiaiQuyetTomTat: opts.ketQua ?? null,
    nguoiNhap: opts.nguoiNhap ?? 'Cán bộ X',
  };
}

function makeCa(opts: {
  maDon?: string;
  urlDonId?: string;
  loaiForm?: 'gdt_tt' | 'khieu_nai_to_cao';
  thuTuc?: string | null;
  capXetXu?: string | null;
  toaXetXu?: string | null;
  ngayBanAn?: string | null;
  soBanAn?: string | null;
  noBanAn?: boolean;
  hinhThucNhan?: string | null;
  ngayTiepNhan?: string | null;
  ngayBuuDien?: string | null;
  nguoi?: Array<string | NguoiDungDonRecord>;
  noiDungText?: string | null;
  lienQuanDon?: any[];
  xuLy?: any;
  idDonTrung?: string | null;
  daXuLy?: boolean;
  canhBao?: string[];
  banScan?: { coKhungXem: boolean; soPhanTu: number; coThongBaoKhongTaiDuoc?: boolean } | null;
} = {}): CaRecord {
  const nguoiList = (opts.nguoi ?? ['Ông Nguyễn Văn A']).map((n) => (typeof n === 'string' ? makeNguoi(n) : n));
  return {
    meta: { docLuc: '2026-11-26T10:00:00.000Z', phienBanBoDoc: 'don-read/2' },
    don: {
      loaiForm: opts.loaiForm ?? 'gdt_tt',
      urlDonId: opts.urlDonId ?? `uuid-gia-${opts.maDon ?? '0001'}`,
      tieuDe: { maDon: opts.maDon ?? '09D00012345', loaiHinhDon: 'Đơn đề nghị GĐT/TT' },
      thanhTienTrinh: { daXuLy: opts.daXuLy ?? false },
      thongTinChung: {
        hinhThucNhan: opts.hinhThucNhan === undefined ? 'Bưu điện' : opts.hinhThucNhan,
        ngayTiepNhan: opts.ngayTiepNhan ? { iso: opts.ngayTiepNhan, raw: opts.ngayTiepNhan } : { iso: '2026-01-10', raw: '10/01/2026' },
        ngayTheoDauBuuDien: opts.ngayBuuDien === null ? null : { iso: opts.ngayBuuDien ?? '2026-01-05', raw: '' },
        thuTucGiaiQuyet: opts.thuTuc === undefined ? 'Giám đốc thẩm' : opts.thuTuc,
      },
      noiDung: {
        doDai: (opts.noiDungText ?? 'Đề nghị xem xét bản án phúc thẩm').length,
        co: opts.noiDungText !== null,
        hashSha256: '0'.repeat(64),
        text: opts.noiDungText === undefined ? 'Đề nghị xem xét bản án phúc thẩm' : opts.noiDungText,
      },
      nguoiDungDon: nguoiList,
      banAn: opts.noBanAn
        ? null
        : {
            loaiQdBa: 'Bản án',
            loaiAn: 'Dân sự',
            soBanAnQd: opts.soBanAn === undefined ? '10/2025/DS-PT' : opts.soBanAn,
            ngayBanAnQd: opts.ngayBanAn === null ? null : { iso: opts.ngayBanAn ?? '2025-07-21', raw: '' },
            capXetXu: opts.capXetXu === undefined ? 'Phúc thẩm' : opts.capXetXu,
            toaXetXu: opts.toaXetXu ?? null,
            idDonTrung: opts.idDonTrung ?? null,
          },
      xuLy: opts.xuLy ?? null,
      canhBao: opts.canhBao ?? [],
      ...(opts.banScan !== undefined ? { banScan: opts.banScan === null ? null : { coKhungXem: opts.banScan.coKhungXem, soPhanTu: opts.banScan.soPhanTu ?? 0, coThongBaoKhongTaiDuoc: opts.banScan.coThongBaoKhongTaiDuoc ?? false } } : {}),
    },
    lienQuan: {
      banAn: [],
      ketQuaGiaiQuyet: [],
      don: opts.lienQuanDon ?? [],
    },
    canhBao: opts.canhBao ?? [],
  };
}

// (1) Cộng năm theo lịch và biên 1/3/5 năm (kể cả 29/02)
assert.equal(addCalendarYears('2024-02-29', 1), '2025-02-28');
assert.equal(addCalendarYears('2024-02-29', 3), '2027-02-28');
assert.equal(addCalendarYears('2024-02-29', 4), '2028-02-29');
assert.equal(addCalendarYears('2024-02-29', 5), '2029-02-28');
assert.deepEqual(diffCalendar('2025-07-21', '2026-11-18'), { nam: 1, thang: 3, ngay: 28, mo_ta: '1 năm 3 tháng 28 ngày' });

{
  const fBien1 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2025-02-28' }), params);
  assert.equal(fBien1.trong_han_1_nam, true);
  assert.equal(fBien1.qua_1_nam_trong_3_nam, false);

  const fQua1 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2025-03-01' }), params);
  assert.equal(fQua1.trong_han_1_nam, false);
  assert.equal(fQua1.qua_1_nam_trong_3_nam, true);

  const fBien3 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2027-02-28' }), params);
  assert.equal(fBien3.qua_1_nam_trong_3_nam, true);
  assert.equal(fBien3.qua_3_nam, false);

  const fQua3 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2027-03-01' }), params);
  assert.equal(fQua3.qua_3_nam, true);
  assert.equal(fQua3.qua_5_nam, false);

  const fBien5 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2029-02-28' }), params);
  assert.equal(fBien5.qua_5_nam, false);

  const fQua5 = computeFacts(makeCa({ ngayBanAn: '2024-02-29', ngayBuuDien: '2029-03-01' }), params);
  assert.equal(fQua5.qua_5_nam, true);
}

// (2) So tên có đại diện ủy quyền (cả hai khóa)
{
  const ca = makeCa({
    nguoi: ['Trần Văn C'],
    lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A (đại diện theo ủy quyền của bà Trần Văn C)', soHieu: '09D00001' })],
  });
  const f = computeFacts(
    makeCa({ nguoi: ['Nguyễn Văn A (đại diện theo ủy quyền của bà Trần Thị B)'] }),
    params,
  );
  assert.deepEqual(f.nguoi, ['nguyễn văn a', 'trần thị b']);
  assert.equal(f.co_uy_quyen, true);

  const s = suggest(ca, rules, params);
  assert.equal(s.huong, 'trung');
  assert.deepEqual(s.luat_khop, ['R01']);
}

// (3) Trùng đầy đủ: đơn hiện tại 1 người, đơn thụ lý mới trước có 5 người gồm người đó -> R01
{
  const caChuaKq = makeCa({
    nguoi: ['Bà Trần Thị B'],
    lienQuanDon: [
      makeRelatedDon({
        soHieu: '09D00002',
        nguoi: 'Nguyễn Văn A, Trần Thị B, Lê Văn C, Phạm Thị D, Hoàng Văn E',
        ketQua: null,
      }),
    ],
  });
  const f = computeFacts(caChuaKq, params);
  assert.ok(f.canh_bao_du_lieu.includes('ten_lien_quan_nhieu_nguoi_chua_xac_minh'));
  const s1 = suggest(caChuaKq, rules, params);
  assert.equal(s1.huong, 'trung');
  assert.equal(s1.chi_tiet, 'chua_co_ket_qua');
  assert.deepEqual(s1.luat_khop, ['R01']);

  const caCoKq = makeCa({
    nguoi: ['Bà Trần Thị B'],
    lienQuanDon: [
      makeRelatedDon({
        soHieu: '09D00003',
        nguoi: 'Nguyễn Văn A; Trần Thị B; Lê Văn C; Phạm Thị D; Hoàng Văn E',
        ketQua: 'Đã giải quyết',
      }),
    ],
  });
  const s2 = suggest(caCoKq, rules, params);
  assert.equal(s2.huong, 'trung');
  assert.equal(s2.chi_tiet, 'co_ket_qua');
  assert.deepEqual(s2.luat_khop, ['R01']);

  // R01/R02 với thủ tục xác định khác ("khac") vẫn nhận diện trùng
  const caThuTucKhac = makeCa({
    thuTuc: 'Phúc thẩm đặc biệt',
    nguoi: ['Nguyễn Văn A'],
    lienQuanDon: [makeRelatedDon({ soHieu: '09D00099', nguoi: 'Nguyễn Văn A', thuTuc: 'Phúc thẩm đặc biệt' })],
  });
  assert.equal(suggest(caThuTucKhac, rules, params).huong, 'trung');
}

// (4) Đơn hiện tại 5 người, đơn trước 1 người trùng 1 -> R02 với nguoi_can_nhap = 4 người còn lại
{
  const ca = makeCa({
    nguoi: ['Nguyễn Văn A', 'Trần Thị B', 'Lê Văn C', 'Phạm Thị D', 'Hoàng Văn E'],
    lienQuanDon: [makeRelatedDon({ soHieu: '09D00004', nguoi: 'Nguyễn Văn A' })],
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'thu_ly_moi');
  assert.equal(s.chi_tiet, 'trung_tham_phan');
  assert.deepEqual(s.luat_khop, ['R02']);
  assert.deepEqual(s.nguoi_can_nhap, ['trần thị b', 'lê văn c', 'phạm thị d', 'hoàng văn e']);
}

// (5) (A,B) rồi (B,C) -> R02 chỉ C
{
  const ca = makeCa({
    nguoi: ['Trần Thị B', 'Lê Văn C'],
    lienQuanDon: [makeRelatedDon({ soHieu: '09D00005', nguoi: 'Nguyễn Văn A, Trần Thị B' })],
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'thu_ly_moi');
  assert.equal(s.chi_tiet, 'trung_tham_phan');
  assert.deepEqual(s.luat_khop, ['R02']);
  assert.deepEqual(s.nguoi_can_nhap, ['lê văn c']);
}

// (6) Cùng bản án khác hẳn người -> can_hoi (cung_ban_an_khac_nguoi) + nếu R05 khớp vẫn ghi rõ bị chặn
{
  const ca = makeCa({
    nguoi: ['Đỗ Văn F'],
    ngayBanAn: '2024-01-10',
    ngayBuuDien: '2026-01-10',
    lienQuanDon: [makeRelatedDon({ soHieu: '09D00006', nguoi: 'Nguyễn Văn A' })],
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi');
  assert.ok(s.canh_bao_hoi.includes('cung_ban_an_khac_nguoi'));
  assert.deepEqual(s.luat_khop, ['R05']);
  assert.ok(s.ly_do.some((l) => /bị chặn bởi cờ.*cung_ban_an_khac_nguoi/.test(l)));
}

// (7) Quá hạn 1 năm -> R05; quá 3 năm lần đầu -> R06; nộp năm đầu rồi nộp lại >3 năm & <5 năm -> can_hoi; quá 5 năm -> R06
{
  const caQua1 = makeCa({ ngayBanAn: '2025-01-10', ngayBuuDien: '2026-06-01' });
  const s1 = suggest(caQua1, rules, params, { baoGomLuatNhap: true });
  assert.equal(s1.huong, 'tra_lai');
  assert.equal(s1.chi_tiet, 'dieu_327_qua_1_nam');
  assert.deepEqual(s1.luat_khop, ['R05']);

  const caQua3LanDau = makeCa({ ngayBanAn: '2022-01-10', ngayBuuDien: '2025-06-01' });
  const s2 = suggest(caQua3LanDau, rules, params, { baoGomLuatNhap: true });
  assert.equal(s2.huong, 'tra_lai');
  assert.equal(s2.chi_tiet, 'dieu_334_het_thoi_han_khang_nghi');
  assert.deepEqual(s2.luat_khop, ['R06']);

  const caGiaHanConHan = makeCa({
    nguoi: ['Nguyễn Văn A'],
    ngayBanAn: '2022-01-10',
    ngayBuuDien: '2026-06-01',
    lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A', ngayNhan: '2022-09-01', tag: 'Đã trả lại' })],
  });
  const s3 = suggest(caGiaHanConHan, rules, params, { baoGomLuatNhap: true });
  assert.equal(s3.facts_tom_tat.da_tung_nop_trong_nam_dau, true);
  assert.equal(s3.huong, 'can_hoi');
  assert.deepEqual(s3.luat_khop, []);

  const caGiaHanQua5 = makeCa({
    nguoi: ['Nguyễn Văn A'],
    ngayBanAn: '2020-01-10',
    ngayBuuDien: '2026-06-01',
    lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A', ngayNhan: '2020-09-01', tag: 'Đã trả lại' })],
  });
  const s4 = suggest(caGiaHanQua5, rules, params, { baoGomLuatNhap: true });
  // T-14 (Phong chốt 28/11): đã nộp năm đầu, nay nộp lại sau 5 năm, đơn cũ KHÔNG phải thụ lý mới -> R06b trả lại (không bị cờ cùng người/cùng bản án chặn).
  assert.equal(s4.huong, 'tra_lai');
  assert.equal(s4.chi_tiet, 'dieu_334_het_thoi_han_khang_nghi');
  assert.deepEqual(s4.luat_khop, ['R06b']);
}

// (8) Trùng + quá hạn + thiếu CCCD cá nhân -> chỉ R01 (trùng đè thời hạn & CCCD)
{
  const ca = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    ngayBanAn: '2020-01-10',
    ngayBuuDien: '2026-06-01',
    lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A', soHieu: '09D00008' })],
  });
  const s = suggest(ca, rules, params);
  assert.equal(s.huong, 'trung');
  assert.deepEqual(s.luat_khop, ['R01']);
}

// (9) Tái thẩm quá 10 năm -> R03
{
  const ca = makeCa({
    thuTuc: 'Tái thẩm',
    ngayBanAn: '2015-01-10',
    ngayBuuDien: '2026-06-01',
  });
  const s = suggest(ca, rules, params);
  assert.equal(s.huong, 'thu_ly_moi');
  assert.deepEqual(s.luat_khop, ['R03']);
}

// (10) Thủ tục "Chưa xác định" / KNTC / BA sơ thẩm / người thiếu tên / Bưu điện thiếu dấu -> can_hoi
{
  assert.equal(suggest(makeCa({ thuTuc: 'Chưa xác định' }), rules, params).huong, 'can_hoi');
  assert.equal(suggest(makeCa({ thuTuc: 'Giám đốc thẩm - Tái thẩm' }), rules, params).huong, 'can_hoi');
  assert.equal(suggest(makeCa({ loaiForm: 'khieu_nai_to_cao' }), rules, params).huong, 'can_hoi');
  const sSoTham = suggest(makeCa({ capXetXu: 'Sơ thẩm' }), rules, params);
  assert.equal(sSoTham.huong, 'can_hoi');
  assert.ok(sSoTham.canh_bao_hoi.includes('ngay_hieu_luc_chua_ro'));
  const sThieuTen = suggest(makeCa({ nguoi: [''] }), rules, params);
  assert.equal(sThieuTen.huong, 'can_hoi');
  assert.ok(sThieuTen.canh_bao_hoi.includes('nguoi_thieu_ten'));
  const sThieuBa = suggest(makeCa({ noBanAn: true }), rules, params);
  assert.equal(sThieuBa.huong, 'can_hoi');
  assert.ok(sThieuBa.canh_bao_hoi.includes('thieu_ban_an'));
  const sBuuDienThieuDau = suggest(makeCa({ hinhThucNhan: 'Bưu điện', ngayBuuDien: null, ngayBanAn: '2025-10-01', ngayTiepNhan: '2026-01-10' }), rules, params);
  assert.equal(sBuuDienThieuDau.huong, 'can_hoi');
  assert.ok(sBuuDienThieuDau.canh_bao_hoi.includes('ngay_gui_khong_chac_chan'));
  const sTrungThieuDau = suggest(
    makeCa({
      hinhThucNhan: 'Bưu điện',
      ngayBuuDien: null,
      nguoi: ['Nguyễn Văn A'],
      lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A' })],
    }),
    rules,
    params,
  );
  assert.equal(sTrungThieuDau.huong, 'trung');
}

// (11) Hai luật cùng khớp -> can_hoi
{
  const extraRule: Rule = {
    id: 'R_TEST_CONFLICT',
    huong: 'tra_lai',
    mo_ta: 'Luật thử xung đột với R04',
    when: { path: 'trong_han_1_nam', op: 'eq', value: true },
    bangChung: [],
    trang_thai: 'da_duyet',
  };
  const s = suggest(makeCa({ ngayBanAn: '2025-07-21', ngayBuuDien: '2026-01-10' }), [...rules, extraRule], params);
  assert.equal(s.huong, 'can_hoi');
  assert.deepEqual(s.luat_khop, ['R04', 'R_TEST_CONFLICT']);
}

// (12) thucTe cho 7 nhãn (T-10b: thu_ly_moi = "Thụ lý mới"; "Đã thụ lý" không idDonTrung = "khac") + ghi đè nhan-xac-nhan
{
  assert.equal(thucTe(makeCa({ xuLy: null, daXuLy: false })).nhan, 'chua_xu_ly');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Lưu theo dõi' } })).nhan, 'luu_theo_doi');

  const tTraLai = thucTe(makeCa({ xuLy: { noiChuyenDen: 'Trả lại đơn', lyDoTraLaiDon: 'Hết thời hiệu' } }));
  assert.equal(tTraLai.nhan, 'tra_lai');
  assert.equal(tTraLai.chi_tiet, 'Hết thời hiệu');

  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Tòa khác' } })).chi_tiet, 'toa_khac');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Ngoài Tòa án' } })).chi_tiet, 'ngoai_toa_an');

  const tTrungCoKq = thucTe(makeCa({
    idDonTrung: 'row-trung-1',
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đã thụ lý' },
    lienQuanDon: [makeRelatedDon({ rowKey: 'row-trung-1', ketQua: 'QĐ kháng nghị' })],
  }));
  assert.equal(tTrungCoKq.nhan, 'trung');
  assert.equal(tTrungCoKq.chi_tiet, 'co_ket_qua');

  const tTrungChuaKq = thucTe(makeCa({
    idDonTrung: 'row-trung-2',
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đã thụ lý' },
    lienQuanDon: [makeRelatedDon({ rowKey: 'row-trung-2', ketQua: null })],
  }));
  assert.equal(tTrungChuaKq.nhan, 'trung');
  assert.equal(tTrungChuaKq.chi_tiet, 'chua_co_ket_qua');

  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn không đủ điều kiện' } })).nhan, 'chua_du_dieu_kien');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới' } })).nhan, 'thu_ly_moi');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Đã thụ lý' } })).nhan, 'khac');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Xếp đơn' } })).nhan, 'chua_phan_loai');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Đơn trùng - Lưu theo dõi' } })).nhan, 'di_san_he_cu');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Đơn đã yêu cầu bổ sung - Lưu theo dõi' } })).nhan, 'di_san_he_cu');
  const caTomTatDiSan = makeCa({ xuLy: null, daXuLy: true });
  caTomTatDiSan.don!.thanhTienTrinh!.tomTatKetQuaDaLuu = 'DON_TRUNG_LUU_THEO_DOI · 19/11/2026';
  assert.equal(thucTe(caTomTatDiSan).nhan, 'di_san_he_cu');
  const caTomTatYcbs = makeCa({ xuLy: null, daXuLy: true });
  caTomTatYcbs.don!.thanhTienTrinh!.tomTatKetQuaDaLuu = 'DA_YCBS_LUU_THEO_DOI';
  assert.equal(thucTe(caTomTatYcbs).nhan, 'di_san_he_cu');

  const tOverride = thucTe(
    makeCa({ maDon: '09D_OVERRIDE', xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đã thụ lý' }, idDonTrung: 'x' }),
    { '09D_OVERRIDE': { nhan: 'loai_tru', ly_do: 'Hệ thống đánh dấu trùng nhầm' } },
  );
  assert.equal(tOverride.nhan, 'loai_tru');
  assert.equal(tOverride.xac_nhan_boi_phong, true);
}

// (13) Validate luật/tham số/nhãn xác nhận + gộp file user override
{
  const errRules = validateRules([
    { id: 'R_BAD_OP', huong: 'trung', mo_ta: 'Lỗi toán tử', trang_thai: 'nhap', when: { path: 'co_ban_an', op: 'sai_op', value: true } },
    { id: 'R_BAD_OP', huong: 'sai_huong', mo_ta: 'Trùng id', trang_thai: 'nhap', when: { all: [] } },
  ]);
  assert.ok(errRules.some((e) => e.includes('R_BAD_OP') && e.includes('op')));
  assert.ok(errRules.some((e) => e.includes('R_BAD_OP') && e.includes('trùng')));
  assert.ok(errRules.some((e) => e.includes('R_BAD_OP') && e.includes('all')));

  const errParams = validateParams({ thoiHan: { namDeNghi: 5, namKhangNghi: 3, namKhangNghiGiaHan: 1 } });
  assert.ok(errParams.length >= 2);

  const errNhan = validateNhanXacNhan({ '09D001': { nhan: 'sai_nhan', ly_do: '' } });
  assert.ok(errNhan.some((e) => e.includes('09D001') && e.includes('không hợp lệ')));
  assert.ok(errNhan.some((e) => e.includes('09D001') && e.includes('ly_do')));

  const mauNhan = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'rules', 'nhan-xac-nhan.mau.json'), 'utf8'));
  assert.deepEqual(validateNhanXacNhan(mauNhan), []);

  assert.throws(() => evalWhen({ path: 'co_ban_an', op: 'bogus' as any, value: true }, {}, 'R99'), /R99/);

  const tmpMerge = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-rules-merge-'));
  try {
    const userParams = path.join(tmpMerge, 'params.user.json');
    const userRules = path.join(tmpMerge, 'rules.user.json');
    const nhanFile = path.join(tmpMerge, 'nhan-xac-nhan.json');
    fs.writeFileSync(userParams, JSON.stringify({ donViTheoLoaiAn: { muc: { 'Hành chính': 'Vụ Hành chính thử' } } }));
    fs.writeFileSync(userRules, JSON.stringify([
      {
        id: 'R03',
        huong: 'thu_ly_moi',
        mo_ta: 'R03 đã sửa bởi người dùng',
        when: { path: 'thu_tuc', op: 'eq', value: 'tai_tham' },
        bangChung: ['09D00001'],
        trang_thai: 'da_duyet',
      },
    ]));
    fs.writeFileSync(nhanFile, JSON.stringify({ '09D00001': { nhan: 'loai_tru', ly_do: 'Test' } }));

    const mergedParams = loadParams({ userParamsPath: userParams });
    assert.equal(mergedParams.donViTheoLoaiAn.muc['Hành chính'], 'Vụ Hành chính thử');
    assert.equal(mergedParams.donViTheoLoaiAn.muc['Hình sự'], 'Vụ Giám đốc kiểm tra về hình sự');

    const mergedRules = loadRules({ userRulesPath: userRules });
    const r03 = mergedRules.rules.find((r) => r.id === 'R03');
    assert.equal(r03?.trang_thai, 'da_duyet');
    assert.equal(r03?.mo_ta, 'R03 đã sửa bởi người dùng');
    assert.equal(mergedRules.phien_ban_luat, 'rules/3+user');

    assert.equal(loadNhanXacNhan(nhanFile)['09D00001'].nhan, 'loai_tru');
  } finally {
    fs.rmSync(tmpMerge, { recursive: true, force: true });
  }
}

// (T-10b 2.6) Các ca đặc trưng mới: CCCD cá nhân/tổ chức, R07, R08 VKS, ủy quyền, tổ chức trùng, khối trống
{
  // Tổ chức không cần CCCD; từ T-12 bổ sung cờ nguoi_gui_la_to_chuc không còn chặn luật (tổ chức = cá nhân về quyền)
  const caToChuc = makeCa({
    nguoi: [makeNguoi('Công ty TNHH Mẫu A', { loaiDoiTuong: 'Doanh nghiệp, tổ chức', coCccd: false })],
  });
  const fTc = computeFacts(caToChuc, params);
  assert.equal(fTc.thieu_cccd_ca_nhan, false);
  assert.equal(fTc.nguoi_gui_la_to_chuc, true);
  const sTc = suggest(caToChuc, rules, params);
  assert.equal(sTc.huong, 'thu_ly_moi');
  assert.ok(!sTc.canh_bao_hoi.includes('nguoi_gui_la_to_chuc'));

  // Tổ chức có đơn liên quan trùng -> R01 trùng bình thường (không bị chặn theo loại người gửi)
  const caToChucTrung = makeCa({
    nguoi: [makeNguoi('Báo Mẫu X', { loaiDoiTuong: 'Cơ quan nhà nước', coCccd: false, cacOCoGiaTri: ['phapNhan_tenFullVi'] })],
    lienQuanDon: [makeRelatedDon({ nguoi: 'Báo Mẫu X', soHieu: '09D00088' })],
  });
  const sTcTrung = suggest(caToChucTrung, rules, params);
  assert.equal(sTcTrung.huong, 'trung');
  assert.deepEqual(sTcTrung.luat_khop, ['R01']);

  // 4 cá nhân thiếu CCCD: R07 đã ngừng; R04 khớp nhưng phải dừng chờ xem bản scan.
  const ca4ThieuCccd = makeCa({
    nguoi: [
      makeNguoi('Nguyễn Văn A', { coCccd: false }),
      makeNguoi('Trần Thị B', { coCccd: false }),
      makeNguoi('Lê Văn C', { coCccd: false }),
      makeNguoi('Phạm Thị D', { coCccd: false }),
    ],
  });
  const sR07 = suggest(ca4ThieuCccd, rules, params, { baoGomLuatNhap: true });
  assert.equal(sR07.huong, 'can_hoi');
  assert.ok(!sR07.luat_khop.includes('R07'));
  assert.ok(sR07.luat_khop.includes('R04'));
  assert.ok(sR07.ly_do.some((x) => x.includes('Khung nhập không có CCCD — cần xem bản scan.')));

  // Nội dung "Kính gửi Viện kiểm sát nhân dân tối cao" -> R08, R04 không khớp
  const caVks = makeCa({
    noiDungText: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nKính gửi: Viện kiểm sát nhân dân tối cao\nĐề nghị xem xét...',
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  const sR08 = suggest(caVks, rules, params, { baoGomLuatNhap: true });
  assert.equal(sR08.huong, 'chuyen_ngoai');
  assert.equal(sR08.chi_tiet, 'ngoai_toa_an');
  assert.deepEqual(sR08.luat_khop, ['R08']);

  // Thiếu CCCD không chặn các luật trùng (R01) và chuyển ngoài (R08/R09/R10a).
  const caR01ThieuCccd = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    lienQuanDon: [makeRelatedDon({ nguoi: 'Nguyễn Văn A', soHieu: '09D00088' })],
  });
  const sR01ThieuCccd = suggest(caR01ThieuCccd, rules, params, { baoGomLuatNhap: true });
  assert.ok(sR01ThieuCccd.canh_bao_hoi.includes('thieu_cccd_ca_nhan'));
  assert.equal(sR01ThieuCccd.huong, 'trung');
  assert.deepEqual(sR01ThieuCccd.luat_khop, ['R01']);

  const caVksThieuCccd = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    noiDungText: 'Kính gửi: Viện kiểm sát nhân dân tối cao.',
  });
  assert.equal(suggest(caVksThieuCccd, rules, params, { baoGomLuatNhap: true }).huong, 'chuyen_ngoai');

  const caSoThamThieuCccd = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 3 - Hà Nội',
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
  });
  const sR09ThieuCccd = suggest(caSoThamThieuCccd, rules, params, { baoGomLuatNhap: true });
  assert.ok(sR09ThieuCccd.canh_bao_hoi.includes('thieu_cccd_ca_nhan'));
  assert.equal(sR09ThieuCccd.huong, 'chuyen_ngoai');
  assert.deepEqual(sR09ThieuCccd.luat_khop, ['R09']);

  const caR10aThieuCccd = makeCa({
    noBanAn: true,
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    noiDungText: 'Đơn tố cáo hành vi vi phạm pháp luật.',
  });
  const sR10aThieuCccd = suggest(caR10aThieuCccd, rules, params, { baoGomLuatNhap: true });
  assert.ok(sR10aThieuCccd.canh_bao_hoi.includes('thieu_cccd_ca_nhan'));
  assert.equal(sR10aThieuCccd.huong, 'chuyen_ngoai');
  assert.deepEqual(sR10aThieuCccd.luat_khop, ['R10a']);

  // Khi không có noiDung.text -> noi_dung_gui_vks = null + cờ noi_dung_chua_co_text KHÔNG chặn R04
  const caKhongText = makeCa({
    noiDungText: null,
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  const sKhongText = suggest(caKhongText, rules, params);
  assert.equal(sKhongText.facts_tom_tat.noi_dung_gui_vks, null);
  assert.ok(sKhongText.canh_bao_hoi.includes('noi_dung_chua_co_text'));
  assert.equal(sKhongText.huong, 'thu_ly_moi');
  assert.deepEqual(sKhongText.luat_khop, ['R04']);

  // Có ủy quyền (qua daiDienUyQuyenCho hoặc tuCach) -> can_hoi đối với R04/R07
  const caUyQuyen = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A (đại diện theo ủy quyền của bà Trần Thị B)', { coCccd: false })],
  });
  const sUq = suggest(caUyQuyen, rules, params);
  assert.equal(sUq.huong, 'can_hoi');
  assert.ok(sUq.canh_bao_hoi.includes('co_uy_quyen'));

  const caTuCachUq = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { tuCach: 'Người đại diện theo ủy quyền', coCccd: true })],
  });
  assert.equal(suggest(caTuCachUq, rules, params).huong, 'can_hoi');

  // Khối người đứng đơn không đọc được (nguon = 'nguoiGuiDon') -> không kết luận CCCD, trả can_hoi
  const caKhoiTrong = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { loaiDoiTuong: null, coCccd: false, nguon: 'nguoiGuiDon' })],
    canhBao: ['khối người đứng đơn trống/không đọc được'],
  });
  const fKt = computeFacts(caKhoiTrong, params);
  assert.equal(fKt.nguoi_dung_don_khong_doc_duoc, true);
  assert.equal(fKt.thieu_cccd_ca_nhan, false);
  const sKt = suggest(caKhoiTrong, rules, params);
  assert.equal(sKt.huong, 'can_hoi');
  assert.ok(sKt.canh_bao_hoi.includes('nguoi_dung_don_khong_doc_duoc'));
  assert.ok(sKt.ly_do.some((l) => /CCCD|trống\/không đọc được/i.test(l)));
}

// (T-10b 4b) Backtest gộp nhiều thư mục theo urlDonId + nhan-xac-nhan + độ chính xác theo luật + cảnh báo mẫu nhỏ + không lộ tên & nội dung đơn
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vision backtest t10b '));
  const dir1 = path.join(tmpRoot, 'ca moi');
  const dir2 = path.join(tmpRoot, 'ca dang xu ly');
  const outDir = path.join(tmpRoot, 'bao cao ra');
  const nhanPath = path.join(tmpRoot, 'nhan-xac-nhan.json');
  fs.mkdirSync(dir1, { recursive: true });
  fs.mkdirSync(dir2, { recursive: true });

  const sampleNames = ['Nguyễn Văn A', 'Trần Thị B', 'Lê Văn C', 'Phạm Thị D', 'Hoàng Văn E', 'Đỗ Văn F'];
  const secretContent = 'NOI-DUNG-DON-BI-MAT-KHONG-DUOC-IN-RA-BAO-CAO-999';

  const dir1Cases: Record<string, CaRecord | string> = {
    '01-thu-ly-moi.json': makeCa({
      maDon: '09D10000001',
      urlDonId: 'u-01',
      nguoi: ['Nguyễn Văn A'],
      ngayBanAn: '2025-10-01',
      ngayBuuDien: '2026-01-15',
      xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới' },
    }),
    '02-trung-co-kq.json': makeCa({
      maDon: '09D10000002',
      urlDonId: 'u-02',
      nguoi: ['Trần Thị B'],
      idDonTrung: 'row-kq-1',
      lienQuanDon: [makeRelatedDon({ rowKey: 'row-kq-1', nguoi: 'Trần Thị B', ketQua: 'Quyết định kháng nghị' })],
      xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đã thụ lý' },
    }),
    '03-tra-lai-qua-1-nam.json': makeCa({
      maDon: '09D10000003',
      urlDonId: 'u-03',
      nguoi: ['Phạm Thị D'],
      ngayBanAn: '2024-06-01',
      ngayBuuDien: '2026-01-10',
      xuLy: { noiChuyenDen: 'Trả lại đơn', lyDoTraLaiDon: 'Hết thời hạn đề nghị' },
    }),
    '04-chua-du-cccd.json': makeCa({
      maDon: '09D10000004',
      urlDonId: 'u-04',
      nguoi: [makeNguoi('Hoàng Văn E', { coCccd: false })],
      xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn không đủ điều kiện' },
    }),
    '05-chuyen-ngoai-vks.json': makeCa({
      maDon: '09D10000005',
      urlDonId: 'u-05',
      nguoi: ['Lê Văn C'],
      noiDungText: `Kính gửi Viện kiểm sát nhân dân tối cao\n${secretContent}`,
      xuLy: { noiChuyenDen: 'Ngoài Tòa án' },
    }),
    '06-loai-tru.json': makeCa({
      maDon: '09D10000006',
      urlDonId: 'u-06',
      nguoi: ['Đỗ Văn F'],
      idDonTrung: 'row-loi',
      xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đã thụ lý' },
    }),
    '07-hong.json': '{ json hong',
  };

  const dir2Cases: Record<string, CaRecord> = {
    // Trùng urlDonId u-01 với dir1 -> phải bỏ qua không đếm trùng
    'dup-01.json': makeCa({
      maDon: '09D10000001',
      urlDonId: 'u-01',
      nguoi: ['Nguyễn Văn A'],
      ngayBanAn: '2025-10-01',
      ngayBuuDien: '2026-01-15',
      xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới' },
    }),
    '08-dung-cho-can-hoi.json': makeCa({
      maDon: '09D10000008',
      urlDonId: 'u-08',
      nguoi: ['Nguyễn Văn A'],
      capXetXu: 'Sơ thẩm',
      xuLy: { noiChuyenDen: 'Lưu theo dõi' },
    }),
    '09-lech-r04.json': makeCa({
      maDon: '09D10000009',
      urlDonId: 'u-09',
      nguoi: ['Trần Thị B'],
      ngayBanAn: '2025-10-01',
      ngayBuuDien: '2026-01-15',
      xuLy: { noiChuyenDen: 'Lưu theo dõi' },
    }),
    '10-bo-sot-so-tham.json': makeCa({
      maDon: '09D10000010',
      urlDonId: 'u-10',
      nguoi: ['Lê Văn C'],
      capXetXu: 'Sơ thẩm',
      xuLy: { noiChuyenDen: 'Trả lại đơn', lyDoTraLaiDon: 'Hết thời hiệu' },
    }),
    '11-chua-xu-ly.json': makeCa({
      maDon: '09D10000011',
      urlDonId: 'u-11',
      nguoi: ['Đỗ Văn F'],
      xuLy: null,
      daXuLy: false,
    }),
  };

  for (const [name, content] of Object.entries(dir1Cases)) {
    fs.writeFileSync(path.join(dir1, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2), 'utf8');
  }
  for (const [name, content] of Object.entries(dir2Cases)) {
    fs.writeFileSync(path.join(dir2, name), JSON.stringify(content, null, 2), 'utf8');
  }
  fs.writeFileSync(nhanPath, JSON.stringify({
    '09D10000006': { nhan: 'loai_tru', ly_do: 'Hệ thống tự đánh dấu trùng nhầm' },
  }), 'utf8');

  try {
    // Kiểm tra CLI gộp 2 thư mục (có khoảng trắng)
    execFileSync(process.execPath, ['--import', 'tsx', 'src/rules/backtest-cli.ts', dir1, dir2, '--ra', outDir], {
      cwd: path.resolve(import.meta.dirname, '..'),
      env: { ...process.env, QLTA_DATA: tmpRoot },
      stdio: 'pipe',
    });

    const { report, reportText } = runBacktest({
      casesDirs: [dir1, dir2],
      outDir,
      rulesLoadOpts: { nhanXacNhanPath: nhanPath },
    });

    assert.equal(report.tom_tat.tong_file_json, 12);
    assert.equal(report.tom_tat.so_file_hong, 1);
    assert.equal(report.tom_tat.so_trung_lap_url_don_id, 1);
    assert.equal(report.tom_tat.so_chua_xu_ly, 1);
    assert.equal(report.tom_tat.so_loai_tru, 1);
    assert.equal(report.tom_tat.tong_ca_doi_chieu, 8);
    assert.equal(report.tom_tat.khop, 4); // thu_ly_moi, trung, tra_lai, chuyen_ngoai (T-20: thiếu CCCD ở khung nhập chỉ là thông tin → 04 thành bỏ sót, cần xem scan)
    assert.equal(report.tom_tat.dung_cho_can_hoi, 1); // 08-dung-cho-can-hoi
    assert.equal(report.tom_tat.lech, 1); // 09-lech-r04
    assert.equal(report.tom_tat.bo_sot, 2); // 04-chua-du-cccd (T-20) + 10-bo-sot-so-tham

    // Độ chính xác theo từng luật
    const r04Stat = report.do_chinh_xac_theo_luat.find((r) => r.id === 'R04')!;
    assert.equal(r04Stat.so_ca_khop, 2);
    assert.equal(r04Stat.so_dung_huong, 1);
    assert.equal(r04Stat.so_sai, 1);
    assert.deepEqual(r04Stat.ma_don_sai, ['09D10000009']);

    assert.ok(reportText.includes('ĐỘ CHÍNH XÁC THEO TỪNG LUẬT'));
    assert.ok(reportText.includes('mẫu quá nhỏ, chưa kết luận'));
    assert.ok(reportText.includes('nhãn do Phong xác nhận'));
    assert.ok(reportText.includes('7b. CA CHƯA ĐƯỢC PHÂN LOẠI'));
    assert.ok(reportText.includes('7c. CA CHƯA CÓ LUẬT'));

    const rawKq = fs.readFileSync(path.join(outDir, 'ketqua.json'), 'utf8');
    assert.equal(report.tom_tat.so_luat_da_duyet, 3);
    assert.equal(report.tom_tat.so_luat_nhap, rules.filter((r) => r.trang_thai !== 'da_duyet').length);
    assert.ok(reportText.includes(`3 đã duyệt, ${rules.filter((r) => r.trang_thai !== 'da_duyet').length} nháp`), 'báo cáo backtest phải ghi rõ số luật đã duyệt');
    assert.ok(reportText.includes('coBanScan='), 'báo cáo backtest phải ghi nhãn coBanScan của từng ca');
    assert.ok(!reportText.includes(secretContent) && !rawKq.includes(secretContent), 'báo cáo không được chứa nội dung đơn');
    for (const fullName of sampleNames) {
      assert.ok(!reportText.includes(fullName) && !reportText.includes(fullName.toLowerCase()), `bao-cao.txt bị lọt họ tên: ${fullName}`);
      assert.ok(!rawKq.includes(fullName) && !rawKq.includes(fullName.toLowerCase()), `ketqua.json bị lọt họ tên: ${fullName}`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// (T-11 3.1/3.5/3.6/3.7) Chế độ chỉ luật đã duyệt vs nháp, banScan, gộp lệnh Telegram, và so-sanh
{
  // (a) Nhánh luật đã duyệt (R01, R03, R04) vs nhánh luật nháp chưa được duyệt (R05, R02)
  assert.deepEqual(
    rules.filter((r) => r.trang_thai === 'da_duyet').map((r) => r.id),
    ['R01', 'R03', 'R04'],
  );
  for (const id of ['R01', 'R03', 'R04']) {
    const rule = rules.find((r) => r.id === id)!;
    assert.equal(rule.duyet_boi, 'Phong');
    assert.equal(rule.duyet_ngay, '2026-11-27');
  }

  const caApproved = makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15' });
  const bothApproved = suggestWithDrafts(caApproved, rules, params, { phien_ban_luat });
  assert.equal(bothApproved.goi_y.huong, 'thu_ly_moi');
  assert.deepEqual(bothApproved.goi_y.luat_khop, ['R04']);
  assert.equal(bothApproved.goi_y_ca_luat_nhap.huong, 'thu_ly_moi');

  const caDraftOnly = makeCa({ ngayBanAn: '2024-06-01', ngayBuuDien: '2026-01-15' }); // R05 (nhap) khớp, luật đã duyệt không khớp
  const bothDraft = suggestWithDrafts(caDraftOnly, rules, params, { phien_ban_luat });
  assert.equal(bothDraft.goi_y.huong, 'can_hoi');
  assert.deepEqual(bothDraft.goi_y.luat_khop, []);
  assert.ok(bothDraft.goi_y.ly_do.some((l) => /luật R05 chưa được duyệt/i.test(l)));
  assert.equal(bothDraft.goi_y_ca_luat_nhap.huong, 'tra_lai');
  assert.deepEqual(bothDraft.goi_y_ca_luat_nhap.luat_khop, ['R05']);

  // (b) Nhãn coBanScan
  assert.equal(getCoBanScan(makeCa()), null);
  assert.equal(formatCoBanScanLabel(null), 'chưa rõ');
  const caScanOk = makeCa();
  caScanOk.don!.banScan = { coKhungXem: true, soPhanTu: 2, coThongBaoKhongTaiDuoc: false };
  assert.equal(getCoBanScan(caScanOk), true);
  assert.equal(formatCoBanScanLabel(true), 'có');
  const caScanErr = makeCa();
  caScanErr.don!.banScan = { coKhungXem: true, soPhanTu: 1, coThongBaoKhongTaiDuoc: true };
  assert.equal(getCoBanScan(caScanErr), false);
  assert.equal(formatCoBanScanLabel(false), 'không');

  // (c) Gộp lệnh Telegram mặc định không ghi đè/xóa lệnh tùy chỉnh của người dùng
  const oldCustom = [
    { triggers: ['/rieng', 'lệnh riêng'], flowId: 'custom-flow', label: 'Lệnh riêng' },
    { triggers: ['/don', '/tonghop_don'], flowId: 'tg-kiem-tra-cho-xu-ly', label: 'Tùy chỉnh đơn' },
  ];
  const mergedCmds = mergeDefaultTelegramCommands(oldCustom);
  assert.ok(mergedCmds.some((c) => c.flowId === 'custom-flow' && c.triggers.includes('/rieng')));
  assert.equal(mergedCmds.find((c) => c.flowId === 'tg-kiem-tra-cho-xu-ly')?.label, 'Tùy chỉnh đơn');
  assert.ok(mergedCmds.some((c) => c.flowId === 'm2b-goi-y-cho-xu-ly' && c.triggers.includes('/goiy')));

  // (d) runSoSanh trên gợi ý + ca giả lập
  const tmpSs = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-sosanh-'));
  try {
    const sugDir = path.join(tmpSs, 'suggestions');
    const caseDir = path.join(tmpSs, 'cases');
    const outSs = path.join(tmpSs, 'out');
    fs.mkdirSync(sugDir, { recursive: true });
    fs.mkdirSync(caseDir, { recursive: true });

    const mkSug = (id: string, ma: string, entries: Array<{ huong: any; chi_tiet?: string | null; luat_khop?: string[] }>) => {
      const last = entries[entries.length - 1];
      const payload: SuggestionFile = {
        urlDonId: id,
        maDon: ma,
        tab: 'cho-xu-ly',
        goi_y: { huong: last.huong, ...(last.chi_tiet ? { chi_tiet: last.chi_tiet } : {}), ly_do: ['Lý do số liệu'], luat_khop: last.luat_khop ?? [], canh_bao_hoi: [] },
        goi_y_ca_luat_nhap: { huong: last.huong, ly_do: ['Lý do số liệu'], luat_khop: last.luat_khop ?? [], canh_bao_hoi: [] },
        facts_tom_tat: suggest(makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15' }), rules, params).facts_tom_tat,
        phien_ban_luat,
        lich_su: entries.map((e, i) => ({
          luc: `2026-11-27T0${i}:00:00.000Z`,
          runId: `r-${i + 1}`,
          huong: e.huong,
          chi_tiet: e.chi_tiet ?? null,
          luat_khop: e.luat_khop ?? [],
        })),
      };
      fs.writeFileSync(path.join(sugDir, `${id}.json`), JSON.stringify(payload, null, 2));
    };

    const caSs1 = makeCa({ urlDonId: 's-1', maDon: '99001', nguoi: ['Nguyễn Bí Mật'], noiDungText: 'NỘI DUNG BÍ MẬT', xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới' } });
    caSs1.don!.banScan = { coKhungXem: true, soPhanTu: 1, coThongBaoKhongTaiDuoc: false };
    const caSs2 = makeCa({ urlDonId: 's-2', maDon: '99002', nguoi: ['Trần Bí Mật'], xuLy: { noiChuyenDen: 'Lưu theo dõi' } }); // lệch
    const caSs3 = makeCa({ urlDonId: 's-3', maDon: '99003', nguoi: ['Lê Bí Mật'], xuLy: { noiChuyenDen: 'Lưu theo dõi' } }); // đúng chỗ cần hỏi
    const caSs4 = makeCa({ urlDonId: 's-4', maDon: '99004', nguoi: ['Phạm Bí Mật'], xuLy: null, daXuLy: false }); // chờ Phong xử lý

    for (const [id, rec] of [['s-1', caSs1], ['s-2', caSs2], ['s-3', caSs3], ['s-4', caSs4]] as const) {
      fs.writeFileSync(path.join(caseDir, `${id}.json`), JSON.stringify(rec, null, 2));
    }
    mkSug('s-1', '99001', [{ huong: 'can_hoi' }, { huong: 'thu_ly_moi', luat_khop: ['R04'] }]); // lấy gợi ý CUỐI CÙNG -> khớp
    mkSug('s-2', '99002', [{ huong: 'thu_ly_moi', luat_khop: ['R04'] }]); // lệch
    mkSug('s-3', '99003', [{ huong: 'can_hoi' }]); // dung_cho_can_hoi
    mkSug('s-4', '99004', [{ huong: 'thu_ly_moi', luat_khop: ['R04'] }]); // chua_xu_ly

    const nhanSsPath = path.join(tmpSs, 'nhan-xac-nhan.json');
    fs.writeFileSync(nhanSsPath, '{}', 'utf8');
    const { report, reportText } = runSoSanh({ suggestionsDir: sugDir, casesDir: caseDir, outDir: outSs, rulesLoadOpts: { nhanXacNhanPath: nhanSsPath } });
    assert.equal(report.tom_tat.tong_file_goi_y, 4);
    assert.equal(report.tom_tat.so_cho_phong_xu_ly, 1);
    assert.equal(report.tom_tat.tong_ca_doi_chieu, 3);
    assert.equal(report.tom_tat.khop, 1);
    assert.equal(report.tom_tat.lech, 1);
    assert.equal(report.tom_tat.dung_cho_can_hoi, 1);
    assert.equal(report.tom_tat.bo_sot, 0);
    assert.equal(report.tom_tat.co_ban_scan.co, 1);
    assert.ok(reportText.includes('Làm mới ca đã lưu'));
    assert.ok(reportText.includes('npm run so-sanh'));
    assert.ok(reportText.includes('coBanScan=có'));
    for (const pii of ['Nguyễn Bí Mật', 'Trần Bí Mật', 'Lê Bí Mật', 'Phạm Bí Mật', 'NỘI DUNG BÍ MẬT']) {
      assert.ok(!reportText.includes(pii), `so-sanh bao-cao.txt lộ dữ liệu: ${pii}`);
    }
  } finally {
    fs.rmSync(tmpSs, { recursive: true, force: true });
  }
}

// ==================== T-12: Cổng đơn hệ cũ ====================
// (T-12.1) banScan.coKhungXem=false → co_ban_scan=false → don_he_cu, engine trả can_hoi bất kể luật khác
{
  const ca = makeCa({
    banScan: { coKhungXem: false, soPhanTu: 0 },
    // đủ điều kiện R04 nếu không bị chặn hệ cũ
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  const f = computeFacts(ca, params);
  assert.equal(f.co_ban_scan, false);
  assert.ok(f.canh_bao_hoi.includes('don_he_cu'), 'banScan false → cờ don_he_cu');
  assert.ok(!f.canh_bao_hoi.includes('chua_ro_ban_scan'), 'banScan false không sinh chua_ro_ban_scan');

  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi', 'banScan false → engine trả can_hoi');
  assert.ok(s.ly_do.some((l) => /don_he_cu/i.test(l)), 'lý do phải đề cập don_he_cu');
  assert.ok(s.canh_bao_hoi.includes('don_he_cu'), 'canh_bao_hoi phải có don_he_cu');
  assert.deepEqual(s.luat_khop, [], 'không có luật nào khớp khi hệ cũ');
}

// (T-12.2) banScan null → co_ban_scan=null → cờ chua_ro_ban_scan, vẫn chạy luật bình thường
{
  const ca = makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15' }); // không set banScan
  const f = computeFacts(ca, params);
  assert.equal(f.co_ban_scan, null, 'không có banScan → null');
  assert.ok(f.canh_bao_hoi.includes('chua_ro_ban_scan'), 'null → cờ chua_ro_ban_scan');
  assert.ok(!f.canh_bao_hoi.includes('don_he_cu'), 'null không sinh don_he_cu');
  // Vẫn chạy luật đã duyệt (R04)
  const s = suggest(ca, rules, params);
  assert.equal(s.huong, 'thu_ly_moi', 'null banScan vẫn chạy luật → thu_ly_moi');
  assert.deepEqual(s.luat_khop, ['R04']);
}

// (T-12.3) banScan.coKhungXem=true → co_ban_scan=true, không sinh cờ hệ cũ
{
  const ca = makeCa({ banScan: { coKhungXem: true, soPhanTu: 2, coThongBaoKhongTaiDuoc: false } });
  const f = computeFacts(ca, params);
  assert.equal(f.co_ban_scan, true);
  assert.ok(!f.canh_bao_hoi.includes('don_he_cu'));
  assert.ok(!f.canh_bao_hoi.includes('chua_ro_ban_scan'));
}

// ==================== T-12: Bảng tòa cấp trên (toa.ts) ====================
// (T-12.4) traCuuToaCapTren: mẫu khu vực → thành phố (Hà Nội, Cần Thơ thuộc thành phố TW)
{
  const toaCfg = loadToaCapTren();
  assert.equal(
    traCuuToaCapTren('Tòa án nhân dân khu vực 1 - Hà Nội', toaCfg),
    'Tòa án nhân dân thành phố Hà Nội',
    'khu vực Hà Nội → thành phố',
  );
  assert.equal(
    traCuuToaCapTren('Tòa án nhân dân khu vực 1 - Cần Thơ', toaCfg),
    'Tòa án nhân dân thành phố Cần Thơ',
    'khu vực Cần Thơ → thành phố',
  );
}

// (T-12.5) traCuuToaCapTren: tra bảng (huyện Chư Sê → Gia Lai; quận 11 → HCM)
{
  const toaCfg = loadToaCapTren();
  assert.equal(
    traCuuToaCapTren('huyện Chư Sê', toaCfg),
    'Tòa án nhân dân tỉnh Gia Lai',
    'huyện Chư Sê → Gia Lai theo bảng',
  );
  assert.equal(
    traCuuToaCapTren('quận 11', toaCfg),
    'Tòa án nhân dân thành phố Hồ Chí Minh',
    'quận 11 → HCM theo bảng',
  );
  // Tòa không trong bảng và không phải mẫu khu vực → null
  assert.equal(
    traCuuToaCapTren('huyện Không Tên Trong Bảng', toaCfg),
    null,
    'không tra được → null',
  );
}

// (T-12.6) lamSachTenToa: bỏ hậu tố "Trước 01/7/2025", chuẩn hóa gạch ngang
{
  assert.equal(
    lamSachTenToa('Tòa án nhân dân khu vực 2 – Đà Nẵng Trước 01/7/2025'),
    'Tòa án nhân dân khu vực 2 - Đà Nẵng',
    'bỏ hậu tố và chuẩn hóa gạch ngang',
  );
  assert.equal(
    lamSachTenToa('Tòa án nhân dân quận Hai Bà Trưng  (Trước 01/7/2025)'),
    'Tòa án nhân dân quận Hai Bà Trưng',
    'bỏ hậu tố có ngoặc đơn',
  );
}

// (T-12.7) laToaTinhThanhPhoTw: phân biệt tòa tỉnh vs tòa cấp dưới
{
  const toaCfg = loadToaCapTren();
  assert.equal(laToaTinhThanhPhoTw('Tòa án nhân dân thành phố Hà Nội', toaCfg), true, 'tòa TP HN → tỉnh TW');
  assert.equal(laToaTinhThanhPhoTw('Tòa án nhân dân tỉnh Gia Lai', toaCfg), true, 'tòa tỉnh → true');
  assert.equal(laToaTinhThanhPhoTw('Tòa án nhân dân khu vực 1 - Hà Nội', toaCfg), false, 'khu vực → false');
  assert.equal(laToaTinhThanhPhoTw('Tòa án nhân dân quận 11', toaCfg), false, 'quận → false');
}

// ==================== T-12: R09 — sơ thẩm cấp dưới → Tòa khác ====================
// (T-12.8) R09 khớp: bản án sơ thẩm của khu vực Hà Nội → gợi ý chuyen_ngoai toa_khac + noi_nhan đúng
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 1 - Hà Nội',
  });
  const f = computeFacts(ca, params);
  assert.equal(f.cap_xet_xu, 'so_tham');
  assert.equal(f.la_toa_cap_duoi, true, 'khu vực → cấp dưới');
  assert.equal(f.toa_cap_tren, 'Tòa án nhân dân thành phố Hà Nội');
  assert.ok(!f.canh_bao_hoi.includes('khong_suy_ra_toa_tinh'), 'có thể suy ra → không sinh cờ');

  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', 'R09 → chuyen_ngoai');
  assert.equal(s.chi_tiet, 'toa_khac');
  assert.deepEqual(s.luat_khop, ['R09']);
  assert.equal((s as any).noi_nhan, 'Tòa án nhân dân thành phố Hà Nội');
}

// (T-12.9) R09: bản án sơ thẩm của chính tòa tỉnh → R09 KHÔNG khớp + cờ so_tham_toa_tinh (thông tin)
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân tỉnh Gia Lai',
  });
  const f = computeFacts(ca, params);
  assert.equal(f.la_toa_cap_duoi, false, 'tòa tỉnh → không phải cấp dưới');
  assert.ok(f.canh_bao_hoi.includes('so_tham_toa_tinh'), 'tòa tỉnh sơ thẩm → cờ thông tin so_tham_toa_tinh');
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.ok(!s.luat_khop.includes('R09'), 'R09 không khớp khi tòa tỉnh sơ thẩm');
}

// (T-12.10) R09: nhiều tòa sơ thẩm khác nhau → cờ nhieu_toa_so_tham → can_hoi
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 1 - Hà Nội',
  });
  (ca as any).lienQuan.banAn = [
    { deNghiXemXet: true, toaRaBanAn: 'Tòa án nhân dân khu vực 1 - Cần Thơ' },
  ];
  const f = computeFacts(ca, params);
  assert.ok(f.canh_bao_hoi.includes('nhieu_toa_so_tham'), 'nhiều tòa → nhieu_toa_so_tham');
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi', 'nhiều tòa sơ thẩm → can_hoi');
}

// (T-12.11) R09: tòa cấp dưới không có trong bảng và không phải mẫu khu vực → cờ khong_suy_ra_toa_tinh → can_hoi
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân huyện Không Tên Trong Bảng',
  });
  const f = computeFacts(ca, params);
  assert.equal(f.la_toa_cap_duoi, true);
  assert.equal(f.toa_cap_tren, null, 'không tra được → null');
  assert.ok(f.canh_bao_hoi.includes('khong_suy_ra_toa_tinh'), 'không tra được → cờ chặn');
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi');
}

// (T-12.12) R09: hậu tố "Trước 01/7/2025" và "–" được chuẩn hóa, khu vực Cần Thơ tra được
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 1 – Cần Thơ Trước 01/7/2025',
  });
  const f = computeFacts(ca, params);
  assert.equal(f.toa_cap_tren, 'Tòa án nhân dân thành phố Cần Thơ');
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai');
  assert.equal((s as any).noi_nhan, 'Tòa án nhân dân thành phố Cần Thơ');
}

// (T-12.13) R09: ngay_hieu_luc_chua_ro KHÔNG chặn R09 (khai báo bo_qua_co)
{
  const ca = makeCa({
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 1 - Hà Nội',
    ngayBanAn: null, // thiếu ngày bản án
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', 'ngay_hieu_luc_chua_ro không chặn R09');
  assert.deepEqual(s.luat_khop, ['R09']);
}

// ==================== T-13: R09 bỏ qua cờ thủ tục ====================
for (const thuTuc of ['Chưa xác định', 'Giám đốc thẩm - Tái thẩm']) {
  const ca = makeCa({
    thuTuc,
    capXetXu: 'Sơ thẩm',
    toaXetXu: 'Tòa án nhân dân khu vực 1 - Hà Nội',
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', `R09 không bị chặn bởi thủ tục ${thuTuc}`);
  assert.equal(s.chi_tiet, 'toa_khac');
  assert.equal(s.noi_nhan, 'Tòa án nhân dân thành phố Hà Nội');
  assert.deepEqual(s.luat_khop, ['R09']);
}
{
  const ca = makeCa({ thuTuc: 'Chưa xác định' });
  assert.equal(suggest(ca, rules, params).huong, 'can_hoi', 'R04 vẫn bị chặn bởi thủ tục chưa xác định');
}

// ==================== T-13: truth "Đơn khiếu nại khi có TLĐ" ====================
{
  const t = thucTe(makeCa({
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đơn khiếu nại khi có TLĐ' },
  }));
  assert.equal(t.nhan, 'trung');
  assert.equal(t.chi_tiet, 'co_ket_qua');
  assert.equal(thucTe(makeCa({ xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Không' } })).nhan, 'chua_phan_loai');
  const s = suggest(makeCa({
    lienQuanDon: [makeRelatedDon({ rowKey: 't13-trung', ketQua: 'Quyết định kháng nghị' })],
  }), rules, params);
  assert.equal(s.huong, t.nhan, 'hướng R01 khớp truth mới');
  assert.equal(s.chi_tiet, t.chi_tiet, 'chi tiết R01 khớp truth mới');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vision truth t13 '));
  const casesDir = path.join(tmpRoot, 'cases');
  const outDir = path.join(tmpRoot, 'backtest');
  fs.mkdirSync(casesDir, { recursive: true });
  const caBacktest = makeCa({
    maDon: 'T13_TRUNG_CO_TLD',
    urlDonId: 't13-trung-co-tld',
    lienQuanDon: [makeRelatedDon({ rowKey: 't13-trung', ketQua: 'Quyết định kháng nghị' })],
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiThuLyDon: 'Đơn khiếu nại khi có TLĐ' },
  });
  fs.writeFileSync(path.join(casesDir, 'trung-co-tld.json'), JSON.stringify(caBacktest), 'utf8');
  try {
    const { report } = runBacktest({ casesDir, outDir });
    assert.equal(report.tom_tat.khop, 1, 'backtest tính khớp R01/trung(co_ket_qua)');
    assert.equal(report.ca[0]?.chi_tiet_khop, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// ==================== T-12: R10 — theo nội dung đơn ====================
// (T-12.14) R10a: tố cáo, không có bản án → ngoai_toa_an
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: 'Tố cáo hành vi vi phạm pháp luật của thẩm phán',
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const f = computeFacts(ca, params);
  assert.ok(f.noi_dung_loai?.includes('to_cao'), 'khớp từ khóa tố cáo');
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', 'R10a → chuyen_ngoai');
  assert.equal(s.chi_tiet, 'ngoai_toa_an');
  assert.deepEqual(s.luat_khop, ['R10a']);
}

// (T-12.15) R10b: kháng cáo, không có bản án → toa_khac, noi_nhan=null
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: 'Đơn kháng cáo bản án của Tòa cấp dưới',
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', 'R10b → chuyen_ngoai');
  assert.equal(s.chi_tiet, 'toa_khac');
  assert.deepEqual(s.luat_khop, ['R10b']);
  assert.equal((s as any).noi_nhan, null, 'R10b noi_nhan = null');
}

// (T-12.16) R10: bổ sung hồ sơ → can_hoi + cờ bo_sung_ho_so_can_xem
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: 'Gửi bổ sung hồ sơ theo yêu cầu của Tòa',
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const f = computeFacts(ca, params);
  assert.ok(f.noi_dung_loai?.includes('bo_sung_ho_so'));
  assert.ok(f.canh_bao_hoi.includes('bo_sung_ho_so_can_xem'));
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi');
  assert.ok(s.canh_bao_hoi.includes('bo_sung_ho_so_can_xem'));
}

// (T-12.17) R10: tố cáo + kháng cáo cùng lúc → conflict → can_hoi
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: 'Tố cáo thẩm phán và đồng thời kháng cáo bản án',
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const f = computeFacts(ca, params);
  assert.ok(f.noi_dung_loai?.includes('to_cao'));
  assert.ok(f.noi_dung_loai?.includes('khang_cao'));
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi', 'conflict to_cao + khang_cao → can_hoi');
}

// (T-12.18) R10: không có text nội dung → null, cờ noi_dung_chua_co_text
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: null,
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const f = computeFacts(ca, params);
  assert.equal(f.noi_dung_loai, null);
  assert.ok(f.canh_bao_hoi.includes('noi_dung_chua_co_text'));
}

// (T-12.19) R10a bỏ qua cờ thu_tuc_chua_xac_dinh và thieu_ban_an (bo_qua_co)
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null, // → thu_tuc_chua_xac_dinh và thieu_ban_an
    noiDungText: 'Tố cáo hành vi của thẩm phán',
    banScan: { coKhungXem: true, soPhanTu: 1 },
  });
  const f = computeFacts(ca, params);
  assert.ok(f.canh_bao_hoi.includes('thieu_ban_an'), 'thieu_ban_an sinh ra');
  // R10a vẫn khớp dù có thieu_ban_an (bo_qua_co)
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'chuyen_ngoai', 'R10a bỏ qua thieu_ban_an & thu_tuc_chua_xac_dinh');
  assert.deepEqual(s.luat_khop, ['R10a']);
}

// (T-12.20) R10: hệ cũ (banScan=false) → không chạy R10
{
  const ca = makeCa({
    noBanAn: true,
    thuTuc: null,
    noiDungText: 'Tố cáo hành vi vi phạm pháp luật',
    banScan: { coKhungXem: false, soPhanTu: 0 },
  });
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'can_hoi', 'hệ cũ → không chạy R10, trả can_hoi');
  assert.deepEqual(s.luat_khop, []);
}

// ==================== T-12/T-13: cờ co_don_lien_quan_cung_nguoi_cung_ban_an ====================
// (T-12.21) R06 bị chặn riêng khi có đơn liên quan cùng người + cùng bản án (dù tag "Lưu theo dõi")
{
  const ca = makeCa({
    soBanAn: '20/2011/DS-PT',
    ngayBanAn: '2011-06-01',
    ngayBuuDien: '2026-01-05', // quá 3 năm → R06 muốn trả lại nếu không bị chặn
  });
  (ca as any).lienQuan.don = [{
    rowKey: 'rel-cung-ban-an',
    soHieu: '09D00099',
    nguoiDungDon: { goc: 'Nguyễn Văn A', hoTenChuanHoa: 'nguyễn văn a', khoaSoSanh: 'nguyễn văn a' },
    ngayNhan: { iso: '2024-01-01', raw: '' },
    thuTucGiaiQuyet: 'Giám đốc thẩm',
    tag: 'Lưu theo dõi',
    ketQuaGiaiQuyetTomTat: null,
    baQd: { so: '20/2011/DS-PT', ngay: { iso: '2011-06-01', raw: '' } },
  }];
  const f = computeFacts(ca, params);
  assert.ok(f.co_don_lien_quan_cung_nguoi_cung_ban_an, 'có đơn liên quan cùng người cùng bản án');
  assert.ok(f.canh_bao_hoi.includes('co_don_lien_quan_cung_nguoi_cung_ban_an'));
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.ok(s.luat_khop.includes('R06'), 'R06 vẫn khớp điều kiện để báo rõ cờ chan_boi');
  assert.equal(s.huong, 'can_hoi');
  assert.ok(s.ly_do.join(' ').includes('co_don_lien_quan_cung_nguoi_cung_ban_an'));
}

// (T-13) Cờ cùng người/cùng bản án không chặn R01; cờ vẫn xuất hiện để người đọc kiểm tra.
{
  const related = makeRelatedDon({ rowKey: 'rel-r01-cung-ban-an', ketQua: null });
  (related as any).baQd = { so: '10/2025/DS-PT', ngay: { iso: '2025-07-21', raw: '' } };
  const ca = makeCa({ lienQuanDon: [related] });
  const f = computeFacts(ca, params);
  // facts.ts chỉ bật cờ khi KHÔNG trùng (day_du/mot_phan = false); trùng đầy đủ thì cờ tắt nên R01 không bao giờ bị cờ này chặn.
  assert.equal(f.co_don_lien_quan_cung_nguoi_cung_ban_an, true);
  assert.ok(!f.canh_bao_hoi.includes('co_don_lien_quan_cung_nguoi_cung_ban_an'));
  const s = suggest(ca, rules, params);
  assert.equal(s.huong, 'trung');
  assert.deepEqual(s.luat_khop, ['R01']);
}

// ==================== T-13: soi-ca offline, chỉ xuất dữ liệu đã ẩn danh ====================
{
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vision soi-ca t13 '));
  const casesDir = path.join(tmpRoot, 'cases');
  const outDir = path.join(tmpRoot, 'backtest');
  fs.mkdirSync(casesDir, { recursive: true });
  const secretName = 'Nguyễn Tên Giả Không Được In';
  const secretContent = 'NOI-DUNG-GIA-KHONG-DUOC-IN-RA-SOI-CA';
  fs.writeFileSync(path.join(casesDir, 'ca-soi.json'), JSON.stringify(makeCa({
    maDon: '118215',
    urlDonId: 'abcdef12-3456-7890',
    nguoi: [secretName],
    noiDungText: secretContent,
  })), 'utf8');
  try {
    const result = runSoiCa({ terms: ['118215'], casesDir, outDir, now: new Date('2026-11-28T01:02:03Z') });
    assert.ok(fs.existsSync(result.outputPath));
    assert.ok(result.text.includes('Nhãn thật:'));
    assert.ok(result.text.includes('Facts tóm tắt:'));
    assert.ok(result.text.includes('Toàn bộ cờ:'));
    assert.ok(result.text.includes('Kết quả từng luật:'));
    assert.ok(result.text.includes('Gợi ý cuối'));
    assert.ok(!result.text.includes(secretName));
    assert.ok(!result.text.includes(secretContent));
    const missing = runSoiCa({ terms: ['999999'], casesDir, outDir, now: new Date('2026-11-28T01:02:04Z') });
    assert.ok(missing.text.includes('Không tìm thấy ca: 999999.'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// ==================== T-12 Bổ Sung: tổ chức không còn bị chặn ====================
// (T-12.22) Tổ chức gửi đơn, đủ điều kiện R04 → R04 vẫn khớp (không còn bị chặn)
{
  const caToChuc = makeCa({
    nguoi: [makeNguoi('Công ty TNHH ABC', { loaiDoiTuong: 'Tổ chức', coCccd: false } as any)],
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  const f = computeFacts(caToChuc, params);
  assert.equal(f.nguoi_gui_la_to_chuc, true, 'tổ chức → nguoi_gui_la_to_chuc=true');
  // nguoi_gui_la_to_chuc không còn trong RULE_BLOCKING_FLAGS nên R04 vẫn chạy
  const s = suggest(caToChuc, rules, params);
  assert.equal(s.huong, 'thu_ly_moi', 'tổ chức + điều kiện R04 → thu_ly_moi');
  assert.deepEqual(s.luat_khop, ['R04']);
}

// (T-12.23) Tổ chức trùng đầy đủ → R01 khớp bình thường
{
  const caToChucTrung = makeCa({
    nguoi: [makeNguoi('Công ty TNHH XYZ', { loaiDoiTuong: 'Tổ chức', coCccd: false } as any)],
    lienQuanDon: [makeRelatedDon({ nguoi: 'Công ty TNHH XYZ', ketQua: null })],
  });
  const s = suggest(caToChucTrung, rules, params);
  assert.equal(s.huong, 'trung', 'tổ chức trùng đầy đủ → R01');
  assert.deepEqual(s.luat_khop, ['R01']);
}


// ==================== T-15: VKS đang giải quyết -> R11 trả lại ====================
{
  const lq = makeRelatedDon({ rowKey: 'vks-1', tag: 'Thụ lý mới', ketQua: 'Viện kiểm sát đang giải quyết số: 2612 - Ngày: 04/08/2026' });
  (lq as any).baQd = { so: '10/2025/DS-PT', ngay: { iso: '2025-07-21', raw: '' } };
  const ca = makeCa({ lienQuanDon: [lq] });
  const f = computeFacts(ca, params);
  assert.equal(f.ket_qua_vks_dang_giai_quyet, true);
  const s = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s.huong, 'tra_lai');
  assert.equal(s.chi_tiet, 'vks_dang_giai_quyet');
  assert.ok(s.luat_khop.includes('R11'));
  assert.ok(!s.luat_khop.includes('R01'), 'R01 không khớp khi VKS đang giải quyết');
  // đơn liên quan thụ lý nhưng KQ là kết quả khác -> không bật
  const lq2 = makeRelatedDon({ rowKey: 'kq-2', tag: 'Thụ lý mới', ketQua: 'Quyết định kháng nghị' });
  (lq2 as any).baQd = { so: '10/2025/DS-PT', ngay: { iso: '2025-07-21', raw: '' } };
  assert.equal(computeFacts(makeCa({ lienQuanDon: [lq2] }), params).ket_qua_vks_dang_giai_quyet, false);
}
// T-16: tag "Đã thụ lý" mang chữ VKS không bật cờ VKS (chỉ tag Thụ lý mới)
{
  const lq = makeRelatedDon({ rowKey: 'vks-3', tag: 'Đã thụ lý', ketQua: 'Viện kiểm sát đang giải quyết số: 1 - Ngày: 01/01/2026' });
  (lq as any).baQd = { so: '10/2025/DS-PT', ngay: { iso: '2025-07-21', raw: '' } };
  assert.equal(computeFacts(makeCa({ lienQuanDon: [lq] }), params).ket_qua_vks_dang_giai_quyet, false);
}
// ==================== T-17: ngày thông báo VKS & đơn thụ lý mới nộp lại sau đó ====================
{
  const bq = { so: '10/2025/DS-PT', ngay: { iso: '2025-07-21', raw: '' } };
  const vks = 'Viện kiểm sát đang giải quyết số: 524 - Ngày: 23/06/2026 - Ngày phát hành: 22/06/2026';
  // 111688: có đơn thụ lý mới nhận SAU ngày VKS (chưa có KQ) -> không trả lại, trùng chưa có kết quả
  const a = makeRelatedDon({ rowKey: 'v-a', tag: 'Thụ lý mới', ngayNhan: '2025-06-17', ketQua: vks });
  const b = makeRelatedDon({ rowKey: 'v-b', tag: 'Thụ lý mới', ngayNhan: '2026-08-07', ketQua: null });
  (a as any).baQd = bq; (b as any).baQd = bq;
  const ca = makeCa({ lienQuanDon: [a, b] });
  assert.equal(computeFacts(ca, params).ket_qua_vks_dang_giai_quyet, false);
  const s1 = suggest(ca, rules, params, { baoGomLuatNhap: true });
  assert.equal(s1.huong, 'trung');
  assert.equal(s1.chi_tiet, 'chua_co_ket_qua');
  assert.ok(!s1.luat_khop.includes('R11'));
  // 118215: mọi đơn thụ lý mới đều nhận TRƯỚC ngày VKS -> trả lại
  const c = makeRelatedDon({ rowKey: 'v-c', tag: 'Thụ lý mới', ngayNhan: '2025-11-24', ketQua: 'Viện kiểm sát đang giải quyết số: 2612 - Ngày: 04/08/2026 - Ngày phát hành: 04/08/2026' });
  (c as any).baQd = bq;
  const s2 = suggest(makeCa({ lienQuanDon: [c] }), rules, params, { baoGomLuatNhap: true });
  assert.equal(s2.huong, 'tra_lai');
  assert.deepEqual(s2.luat_khop, ['R11']);
  // Không đọc được ngày VKS -> vẫn coi là VKS đang giải quyết (thận trọng)
  const d = makeRelatedDon({ rowKey: 'v-d', tag: 'Thụ lý mới', ngayNhan: '2026-09-01', ketQua: 'Viện kiểm sát đang giải quyết' });
  (d as any).baQd = bq;
  assert.equal(computeFacts(makeCa({ lienQuanDon: [d] }), params).ket_qua_vks_dang_giai_quyet, true);
}
// T-18: khopTrangThai (hoa/thường, khoảng trắng, dấu tiếng Việt, rỗng)
{
  assert.equal(khopTrangThai('Chờ xử lý', ['Chờ xử lý']), true);
  assert.equal(khopTrangThai('  chờ   xử  lý ', ['Chờ xử lý']), true);
  assert.equal(khopTrangThai('CHỜ XỬ LÝ', ['chờ xử lý']), true);
  assert.equal(khopTrangThai('Cho xu ly', ['Chờ xử lý']), false);
  assert.equal(khopTrangThai('Chờ duyệt thụ lý', ['Chờ xử lý']), false);
  assert.equal(khopTrangThai('', ['Chờ xử lý'], false), false);
  assert.equal(khopTrangThai('   ', ['Chờ xử lý'], true), true);
}

// T-19: Siết R07 (cần scan + nội dung có chữ + không có từ khóa CCCD/căn cước), cờ cùng người/bản án + R04, Chờ duyệt thụ lý, và báo cáo backtest
{
  // (a) Ca thụ lý mới có coCccd=false nhưng nội dung rỗng -> KHÔNG khớp R07, bật cờ can_xem_scan và hỏi
  const caNoiDungRong = makeCa({
    banScan: { coKhungXem: true, soPhanTu: 1 },
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    noiDungText: '',
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  const fRong = computeFacts(caNoiDungRong, params);
  assert.equal(fRong.thieu_cccd_ca_nhan, true);
  assert.equal(fRong.thieu_cccd_xac_nhan, false);
  assert.ok(fRong.canh_bao_hoi.includes('can_xem_scan'));
  const sRong = suggest(caNoiDungRong, rules, params, { baoGomLuatNhap: true });
  assert.ok(!sRong.luat_khop.includes('R07'));
  assert.equal(sRong.huong, 'can_hoi');

  // (b) Ca có coCccd=false nhưng nội dung có nhắc CCCD / căn cước -> KHÔNG khớp R07
  const caCoTuKhoaCccd = makeCa({
    banScan: { coKhungXem: true, soPhanTu: 1 },
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    noiDungText: 'Đơn đề nghị kèm bản sao căn cước công dân.',
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
  });
  assert.equal(computeFacts(caCoTuKhoaCccd, params).thieu_cccd_ca_nhan, true);
  assert.ok(!suggest(caCoTuKhoaCccd, rules, params, { baoGomLuatNhap: true }).luat_khop.includes('R07'));

  // (b2) Khung nhập thiếu CCCD nhưng nội dung có chữ: không còn gợi ý R07; cờ chỉ là thông tin trong lý do hỏi.
  const caThieuCccdCoNoiDung = makeCa({
    nguoi: [makeNguoi('Nguyễn Văn A', { coCccd: false })],
    noiDungText: 'Đề nghị xem xét bản án phúc thẩm.',
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
    lienQuanDon: [makeRelatedDon({ nguoi: 'Người Khác', thuTuc: 'Giám đốc thẩm' })],
  });
  const sThieuCccd = suggest(caThieuCccdCoNoiDung, rules, params, { baoGomLuatNhap: true });
  assert.equal(sThieuCccd.huong, 'can_hoi');
  assert.ok(!sThieuCccd.luat_khop.includes('R07'));
  assert.ok(sThieuCccd.ly_do.some((x) => x.includes('Khung nhập không có CCCD — cần xem bản scan.')));

  // (c) Ca có cờ co_don_lien_quan_cung_nguoi_cung_ban_an + đủ điều kiện R04 -> vẫn khớp R04
  const caCungBanAnR04 = makeCa({
    banScan: { coKhungXem: true, soPhanTu: 1 },
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
    lienQuanDon: [{
      rowKey: 'rel-luu-td',
      soHieu: '09D00088',
      nguoiDungDon: { goc: 'Nguyễn Văn A', hoTenChuanHoa: 'nguyễn văn a', khoaSoSanh: 'nguyễn văn a' },
      ngayNhan: { iso: '2025-11-01', raw: '' },
      thuTucGiaiQuyet: 'Giám đốc thẩm',
      tag: 'Lưu theo dõi',
      ketQuaGiaiQuyetTomTat: null,
      baQd: { so: '10/2025/DS-PT', ngay: { iso: '2025-10-01', raw: '' } },
    }],
  });
  const sCungR04 = suggest(caCungBanAnR04, rules, params);
  assert.ok(sCungR04.canh_bao_hoi.includes('co_don_lien_quan_cung_nguoi_cung_ban_an'));
  assert.equal(sCungR04.huong, 'thu_ly_moi');
  assert.deepEqual(sCungR04.luat_khop, ['R04']);

  // (d) Truth-map "Chờ duyệt thụ lý" -> chua_xu_ly
  const tChoDuyet = thucTe(makeCa({
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Chờ duyệt thụ lý' },
  }));
  assert.equal(tChoDuyet.nhan, 'chua_xu_ly');

  // (e) Báo cáo backtest: không đưa đơn hệ cũ không scan vào ma trận/mẫu số, dòng đầu ghi Mẫu số X / tổng Y ca
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vision backtest t19 '));
  const casesDir = path.join(tmpRoot, 'cases');
  const outDir = path.join(tmpRoot, 'out');
  fs.mkdirSync(casesDir, { recursive: true });
  fs.writeFileSync(path.join(casesDir, '01-co-scan.json'), JSON.stringify(makeCa({
    maDon: '100001',
    urlDonId: 'u-t19-1',
    banScan: { coKhungXem: true, soPhanTu: 1 },
    ngayBanAn: '2025-10-01',
    ngayBuuDien: '2026-01-15',
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới' },
  })), 'utf8');
  fs.writeFileSync(path.join(casesDir, '02-he-cu-khong-scan.json'), JSON.stringify(makeCa({
    maDon: '12',
    urlDonId: 'u-t19-2',
    banScan: { coKhungXem: false, soPhanTu: 0 },
    xuLy: { noiChuyenDen: 'Trả lại đơn', lyDoTraLaiDon: 'Quá hạn' },
  })), 'utf8');
  fs.writeFileSync(path.join(casesDir, '03-cho-duyet.json'), JSON.stringify(makeCa({
    maDon: '100003',
    urlDonId: 'u-t19-3',
    banScan: { coKhungXem: true, soPhanTu: 1 },
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Chờ duyệt thụ lý' },
  })), 'utf8');
  try {
    const { report, reportText } = runBacktest({ casesDir, outDir });
    assert.equal(report.tom_tat.tong_file_json, 3);
    assert.equal(report.tom_tat.tong_ca_doi_chieu, 1);
    assert.equal(report.tom_tat.khop, 1);
    assert.equal(report.tom_tat.so_he_cu_khong_scan, 1);
    assert.equal(report.tom_tat.so_chua_xu_ly, 1);
    assert.ok(reportText.startsWith('Mẫu số 1 / tổng 3 ca'));
    assert.ok(reportText.includes('Đơn hệ cũ / di sản (không đưa vào độ chính xác)'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

// T-20: R03b/R03c — Tái thẩm sau Giám đốc thẩm cùng người/cùng bản án.
{
  const base = { thuTuc: 'Tái thẩm', ngayBanAn: '2015-01-10', ngayBuuDien: '2026-06-01', nguoi: ['Nguyễn Văn A'] };
  const caGdtCoKq = makeCa({ ...base, lienQuanDon: [makeRelatedDon({ thuTuc: 'Giám đốc thẩm', ketQua: 'Quyết định kháng nghị' })] });
  const fCoKq = computeFacts(caGdtCoKq, params);
  assert.equal(fCoKq.don_lien_quan_thu_ly_moi_gdt_co_ket_qua, 1);
  const sCoKq = suggest(caGdtCoKq, rules, params, { baoGomLuatNhap: true });
  assert.equal(sCoKq.huong, 'thu_ly_moi');
  assert.deepEqual(sCoKq.luat_khop, ['R03b']);

  const caGdtChuaKq = makeCa({ ...base, lienQuanDon: [makeRelatedDon({ thuTuc: 'Giám đốc thẩm', ketQua: null })] });
  const sChuaKq = suggest(caGdtChuaKq, rules, params, { baoGomLuatNhap: true });
  assert.equal(sChuaKq.huong, 'thu_ly_moi');
  assert.equal(sChuaKq.chi_tiet, 'trung_tham_phan');
  assert.deepEqual(sChuaKq.luat_khop, ['R03c']);

  const caLanLon = makeCa({ ...base, lienQuanDon: [
    makeRelatedDon({ rowKey: 'gdt-co-kq', thuTuc: 'Giám đốc thẩm', ketQua: 'Quyết định kháng nghị' }),
    makeRelatedDon({ rowKey: 'gdt-chua-kq', thuTuc: 'Giám đốc thẩm', ketQua: null }),
  ] });
  assert.equal(suggest(caLanLon, rules, params, { baoGomLuatNhap: true }).huong, 'can_hoi');

  const caDaCoTaiTham = makeCa({ ...base, lienQuanDon: [makeRelatedDon({ thuTuc: 'Tái thẩm', ketQua: null })] });
  const sDaCoTaiTham = suggest(caDaCoTaiTham, rules, params, { baoGomLuatNhap: true });
  assert.deepEqual(sDaCoTaiTham.luat_khop, ['R01']);
  assert.ok(!sDaCoTaiTham.luat_khop.includes('R03b'));

  const caThuTucChuaXacDinh = makeCa({ ...base, lienQuanDon: [makeRelatedDon({ thuTuc: 'Chưa xác định', ketQua: null })] });
  assert.equal(suggest(caThuTucChuaXacDinh, rules, params, { baoGomLuatNhap: true }).huong, 'can_hoi');

  const tThuLyMoiTrung = thucTe(makeCa({
    xuLy: { noiChuyenDen: 'Nội bộ', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Thụ lý mới trùng thẩm phán' },
  }));
  assert.equal(tThuLyMoiTrung.nhan, 'thu_ly_moi');
}

// (02/12) Ô Thủ tục trống ở đơn CHỜ XỬ LÝ → Vision tạm coi là Giám đốc thẩm (cờ thông tin thu_tuc_vision_doan), có điều kiện chặt.
{
  const choXuLy = (opts: Parameters<typeof makeCa>[0] = {}) => { const ca = makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15', thuTuc: null, ...opts }); (ca.don!.thanhTienTrinh as any).buocXong = false; return ca; };
  const f = computeFacts(choXuLy(), params);
  assert.equal(f.thu_tuc, 'giam_doc_tham');
  assert.equal(f.thu_tuc_vision_doan, true);
  assert.ok(f.canh_bao_hoi.includes('thu_tuc_vision_doan') && !f.canh_bao_hoi.includes('thu_tuc_chua_xac_dinh'));
  const s = suggest(choXuLy(), rules, params);
  assert.equal(s.huong, 'thu_ly_moi', 'đơn chờ xử lý rõ ràng (kiểu 5710) phải ra thụ lý mới');
  assert.deepEqual(s.luat_khop, ['R04']);
  assert.ok(s.ly_do.some((l) => /Vision tạm coi là Giám đốc thẩm/.test(l)), 'lý do phải nói rõ thủ tục là do Vision đoán');
  // "tình tiết mới" KHÔNG phải dấu hiệu tái thẩm (đơn 5710 có cụm này nhưng là GĐT)
  assert.equal(computeFacts(choXuLy({ noiDungText: 'Sau khi bản án có hiệu lực, phát sinh tình tiết mới. Đề nghị xem xét lại.' }), params).thu_tuc_vision_doan, true);
  // Các trường hợp KHÔNG đoán
  const khong = (ca: CaRecord, why: string) => { const x = computeFacts(ca, params); assert.equal(x.thu_tuc_vision_doan, false, why); assert.ok(x.canh_bao_hoi.includes('thu_tuc_chua_xac_dinh'), why); };
  khong(choXuLy({ thuTuc: 'Chưa xác định' }), 'ô ghi rõ "Chưa xác định" → vẫn hỏi (quy tắc đã chốt)');
  khong(choXuLy({ noiDungText: 'Đề nghị xem xét bản án theo thủ tục tái thẩm' }), 'đơn ghi rõ tái thẩm');
  khong(choXuLy({ noiDungText: 'Kính gửi Viện kiểm sát nhân dân tối cao, đề nghị kháng nghị' }), 'nội dung gửi VKS');
  khong(choXuLy({ noiDungText: null }), 'không có nội dung đơn để kiểm tra');
  khong(makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15', thuTuc: null }), 'không biết bước đã xong hay chưa (hồ sơ cũ) → không đoán');
  const caDaLuu = choXuLy(); (caDaLuu.don!.thanhTienTrinh as any).buocXong = true; caDaLuu.don!.thanhTienTrinh!.daXuLy = true;
  khong(caDaLuu, 'đơn đã lưu mà ô trống là Phong cố ý để trống');
  const fTat = computeFacts(choXuLy(), { ...params, thuTucDoanKhiTrong: { ...params.thuTucDoanKhiTrong!, bat: false } });
  assert.equal(fTat.thu_tuc_vision_doan, false, 'tắt bằng tham số bat=false');
}

// (02/12) Đơn kèm công văn chuyển (trang "CV chuyển đơn"): chỉ hỏi mốc ngày khi ngày công văn và ngày bưu điện cho kết luận thời hạn khác nhau.
{
  const caCv = (ngayCongVan: string) => {
    const ca = makeCa({ ngayBanAn: '2025-01-10', ngayBuuDien: '2026-02-20' }); // theo bưu điện: quá 1 năm
    (ca.don as any).congVanChuyen = { loaiDonChuyen: 'Đơn đề nghị GĐT/TT', danhSach: [{ soCongVan: '1/CV-GIA', ngayCongVan: { iso: ngayCongVan, raw: '' }, donViGui: 'Cơ quan giả' }], soDonThuLyKem: 0 };
    return ca;
  };
  const lech = computeFacts(caCv('2025-12-20'), params); // theo công văn: còn trong 1 năm
  assert.equal(lech.la_cong_van_chuyen, true);
  assert.equal(lech.co_quan_chuyen, 'Cơ quan giả');
  assert.equal(lech.ngay_cong_van, '2025-12-20');
  assert.ok(lech.canh_bao_hoi.includes('cong_van_chuyen_moc_ngay'));
  assert.equal(suggest(caCv('2025-12-20'), rules, params, { baoGomLuatNhap: true }).huong, 'can_hoi', 'không tự trả lại khi mốc ngày công văn cho kết luận khác');
  const cungNhom = computeFacts(caCv('2026-01-20'), params); // cả hai mốc đều quá 1 năm
  assert.ok(!cungNhom.canh_bao_hoi.includes('cong_van_chuyen_moc_ngay'));
  const thuong = computeFacts(makeCa(), params);
  assert.equal(thuong.la_cong_van_chuyen, false);
  assert.equal(thuong.co_quan_chuyen, null);
}

// (02/12) LLM cục bộ chỉ làm luật THẬN TRỌNG hơn: thấy tái thẩm → không đoán GĐT; bản án đề nghị khác form → cờ chặn luật thời hạn.
{
  const choXuLy = (llm: any) => { const ca = makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15', thuTuc: null }); (ca.don!.thanhTienTrinh as any).buocXong = false; (ca.don as any).llm = llm; return ca; };
  assert.equal(computeFacts(choXuLy({ thu_tuc: 'giam_doc_tham' }), params).thu_tuc_vision_doan, true);
  for (const tt of ['tai_tham', 'ca_hai']) {
    const f = computeFacts(choXuLy({ thu_tuc: tt }), params);
    assert.equal(f.thu_tuc_vision_doan, false, `LLM thấy ${tt} → không đoán`); assert.ok(f.canh_bao_hoi.includes('thu_tuc_chua_xac_dinh'));
    assert.equal(f.llm_thu_tuc, tt);
  }
  assert.equal(computeFacts(choXuLy({ thu_tuc: 'giam_doc_tham', gui_vien_kiem_sat: true }), params).thu_tuc_vision_doan, true, 'ý kiến gửi VKS của LLM không tin (sai cả 3 đơn kèm CV thật 02/12)');

  const caBa = (so: string | null) => { const ca = makeCa({ ngayBanAn: '2025-10-01', ngayBuuDien: '2026-01-15', soBanAn: '10/2025/DS-ST', capXetXu: 'Sơ thẩm' }); (ca.don as any).llm = { thu_tuc: 'giam_doc_tham', ban_an_de_nghi: { so, cap: 'phuc_tham' } }; return ca; };
  const khac = computeFacts(caBa('22/2025/DS-PT'), params);
  assert.ok(khac.canh_bao_hoi.includes('llm_ban_an_khac_form')); assert.equal(khac.llm_ban_an_so, '22/2025/DS-PT');
  assert.ok(!computeFacts(caBa('10 / 2025 / DS-ST'), params).canh_bao_hoi.includes('llm_ban_an_khac_form'), 'cùng số (khác khoảng trắng) → không cờ');
  assert.ok(!computeFacts(caBa('10/2025/DS/ST'), params).canh_bao_hoi.includes('llm_ban_an_khac_form'), 'cùng số, khác dấu gạch (DS/ST = DS-ST = DSST) → không cờ');
  assert.ok(!computeFacts(caBa(null), params).canh_bao_hoi.includes('llm_ban_an_khac_form'));
  const caPt = makeCa({ ngayBanAn: '2024-06-01', ngayBuuDien: '2026-01-10', soBanAn: '10/2025/DS-PT' }); // quá 1 năm → R05 trả lại (nháp)
  assert.equal(suggest(caPt, rules, params, { baoGomLuatNhap: true }).huong, 'tra_lai');
  (caPt.don as any).llm = { thu_tuc: 'giam_doc_tham', ban_an_de_nghi: { so: '77/2025/DS-PT', cap: 'phuc_tham' } };
  assert.equal(suggest(caPt, rules, params, { baoGomLuatNhap: true }).huong, 'can_hoi', 'bản án LLM đọc khác form → không tự trả lại theo thời hạn');
  const fKhong = computeFacts(makeCa(), params);
  assert.equal(fKhong.llm_thu_tuc, null); assert.equal(fKhong.llm_ban_an_khac_form, false);
}

// Điền sẵn form (Phong cho phép 03/12): bảng kế hoạch theo hướng — chỉ điền ô có căn cứ
{
  const params = loadParams();
  assert.equal(donViTheoLoaiAn(params, 'Dân sự'), 'Vụ Giám đốc, kiểm tra về dân sự');
  assert.equal(donViTheoLoaiAn(params, 'HÔN NHÂN GIA ĐÌNH'), donViTheoLoaiAn(params, 'Kinh doanh thương mại'), 'so khớp bỏ dấu/hoa thường');
  assert.equal(donViTheoLoaiAn(params, 'Lao động'), null, 'chuỗi rỗng = chưa có ca thật → không điền');
  assert.equal(donViTheoLoaiAn(params, null), null);
  const tlm = keHoachDien('thu_ly_moi', { thuTucDoan: true, thuTucHienTai: '', loaiAn: 'Hình sự', params });
  assert.deepEqual(tlm.muc.map((m) => [m.id, m.giaTri]), [
    ['thongTinBanAn_thuTucGiaiQuyet', 'Giám đốc thẩm'], ['thongTinChuyenDonVO_noiChuyenDen', 'Nội bộ'], ['thongTinChuyenDonVO_trangThaiDon', 'Đơn đủ điều kiện'],
    ['thongTinChuyenDonVO_trangThaiThuLyDon', 'Thụ lý mới'], ['thongTinChuyenDonVO_maDonViChuyenDenNoiBo', 'Vụ Giám đốc kiểm tra về hình sự']], 'đơn vị xét SAU Thụ lý mới (hệ thống tự điền theo loại án)');
  assert.ok(tlm.muc[0].chiKhiTrong, 'thủ tục chỉ điền khi trống');
  // Thủ tục đã có / chưa đoán được → không điền thủ tục; chưa đoán thì nhắc anh chọn
  assert.ok(!keHoachDien('thu_ly_moi', { thuTucDoan: true, thuTucHienTai: 'Tái thẩm', loaiAn: 'Dân sự', params }).muc.some((m) => m.id === 'thongTinBanAn_thuTucGiaiQuyet'));
  const khongDoan = keHoachDien('thu_ly_moi', { thuTucDoan: false, thuTucHienTai: '', loaiAn: 'Lao động', params });
  assert.ok(!khongDoan.muc.some((m) => m.id === 'thongTinBanAn_thuTucGiaiQuyet' || m.id === 'thongTinChuyenDonVO_maDonViChuyenDenNoiBo'));
  assert.ok(khongDoan.ghiChu.some((g) => /Thủ tục giải quyết/.test(g)) && khongDoan.ghiChu.some((g) => /Lao động/.test(g)));
  // Hướng chưa có công thức đã kiểm chứng: chỉ thủ tục; chuyển ngoài / lưu theo dõi: không điền gì
  assert.deepEqual(keHoachDien('tra_lai', { thuTucDoan: true, thuTucHienTai: '', loaiAn: 'Dân sự', params }).muc.map((m) => m.id), ['thongTinBanAn_thuTucGiaiQuyet']);
  assert.deepEqual(keHoachDien('chuyen_ngoai', { thuTucDoan: true, thuTucHienTai: '', loaiAn: 'Dân sự', params }).muc, []);
  assert.deepEqual(keHoachDien('luu_theo_doi', { thuTucDoan: true, thuTucHienTai: '', loaiAn: 'Dân sự', params }).muc, []);
}

console.log(`[UNIT] rules (${phien_ban_luat}): tất cả ca kiểm thử bộ luật & backtest đạt.`);
