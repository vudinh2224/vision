import assert from 'node:assert/strict';
import { banGhiCuaLuot, chiDoiDinhDang, moTaLuuTam, tomTatLuotLuuTam, chuanHoaSdt, gioiTinhTuCccd, gioiTinhTuDanhXung, gioiTinhTuDong, khopDiaDanh, kiemTraXuLyAnToan, laDiaChiCu, laTenCoQuanNhanDon, timDiaDanhTrongChuoi } from '../src/util/nhap-lieu';
import { taoPromptSuaLoi } from '../src/llm/sua-loi';


// Dữ liệu GIẢ.
let n = 0; const ok = (c: () => void) => { c(); n++; };

// Số điện thoại
ok(() => assert.equal(chuanHoaSdt('0912.345.678'), '0912345678'));
ok(() => assert.equal(chuanHoaSdt('0912 345 678'), '0912345678'));
ok(() => assert.equal(chuanHoaSdt('+84 912 345 678'), '0912345678'));
ok(() => assert.equal(chuanHoaSdt('0912345678'), null, 'đã đúng thì không sửa'));
ok(() => assert.equal(chuanHoaSdt('0912.345.678 - 0987.654.321'), null, 'hai số: không tự sửa'));
ok(() => assert.equal(chuanHoaSdt('ĐT: 0912345678'), null, 'có chữ: không tự sửa'));
ok(() => assert.equal(chuanHoaSdt(''), null));

// CCCD → giới tính (chữ số thứ 4)
ok(() => assert.equal(gioiTinhTuCccd('001085012345'), 'Nam'));
ok(() => assert.equal(gioiTinhTuCccd('001185012345'), 'Nữ'));
ok(() => assert.equal(gioiTinhTuCccd('079203012345'), 'Nam'));
ok(() => assert.equal(gioiTinhTuCccd('079303012345'), 'Nữ'));
ok(() => assert.equal(gioiTinhTuCccd('001185012345', 1985), 'Nữ'));
ok(() => assert.equal(gioiTinhTuCccd('001185012345', 1990), null, 'năm sinh lệch: không tin'));
ok(() => assert.equal(gioiTinhTuCccd('123456789'), null, 'CMND 9 số: không suy'));
ok(() => assert.equal(gioiTinhTuCccd('099085012345'), null, 'mã tỉnh không có'));
ok(() => assert.equal(gioiTinhTuCccd('001585012345'), null, 'mã thế kỷ ngoài 0–3'));

// Danh xưng
ok(() => assert.equal(gioiTinhTuDanhXung('Trần Thị Mẫu', 'Tôi là bà Trần Thị Mẫu, trú tại…'), 'Nữ'));
ok(() => assert.equal(gioiTinhTuDanhXung('Nguyễn Văn Thử', 'Kính gửi… Người đề nghị: Ông Nguyễn Văn Thử'), 'Nam'));
ok(() => assert.equal(gioiTinhTuDanhXung('Nguyễn Văn Thử', 'Họ tên ông/bà Nguyễn Văn Thử'), null, 'mẫu ông/bà: không kết luận'));
ok(() => assert.equal(gioiTinhTuDanhXung('Lê Thị Thử', 'Tôi là Lê Thị Thử'), null, 'không đoán theo tên đệm "Thị"'));
ok(() => assert.equal(gioiTinhTuDanhXung('Lê Văn Thử', 'ông Lê Văn Thử … bà Lê Văn Thử'), null, 'mâu thuẫn: không kết luận'));
ok(() => assert.equal(gioiTinhTuDanhXung('Bà Phạm Thị Mẫu', null), 'Nữ', 'danh xưng ngay trong ô họ tên'));
ok(() => assert.equal(gioiTinhTuDanhXung('Nguyễn Văn Thử', 'ông Nguyễn Văn Thửa'), null, 'tên khác (dài hơn) không khớp'));
ok(() => assert.equal(gioiTinhTuDong('Họ tên: A. Giới tính: Nữ. Năm sinh 1970'), 'Nữ'));

// Địa danh
const TINH = ['Thành phố Hà Nội', 'Tỉnh Mẫu Sơn', 'Tỉnh Thử Nghiệm', 'Thành phố Mẫu'];
const XA = ['Phường Bến Mẫu', 'Xã Bến Mẫu', 'Xã Thử Một', 'Phường Thử Hai'];
ok(() => assert.equal(khopDiaDanh('Tỉnh Mẫu Sơn', TINH, 'tinh'), 'Tỉnh Mẫu Sơn'));
ok(() => assert.equal(khopDiaDanh('Hà Nội', TINH, 'tinh'), 'Thành phố Hà Nội'));
ok(() => assert.equal(khopDiaDanh('tp Hà Nội,', TINH, 'tinh'), 'Thành phố Hà Nội'));
ok(() => assert.equal(khopDiaDanh('Xã Thử Một', XA, 'xa'), 'Xã Thử Một'));
ok(() => assert.equal(khopDiaDanh('Bến Mẫu', XA, 'xa'), null, 'phường và xã cùng tên: không chọn'));
ok(() => assert.equal(khopDiaDanh('Xã Bến Mẫu', XA, 'xa'), 'Xã Bến Mẫu', 'tiền tố khớp thì chọn đúng'));
ok(() => assert.equal(khopDiaDanh('Thử', XA, 'xa'), null));
ok(() => assert.equal(timDiaDanhTrongChuoi('Thôn 3, xã Thử Một, tỉnh Mẫu Sơn', XA, 'xa'), 'Xã Thử Một'));
ok(() => assert.equal(timDiaDanhTrongChuoi('Thôn 3, xã Thử Một, tỉnh Mẫu Sơn', TINH, 'tinh'), 'Tỉnh Mẫu Sơn'));
ok(() => assert.equal(timDiaDanhTrongChuoi('Số 5 đường Mẫu Sơn', TINH, 'tinh'), null, 'tên đường trùng tên tỉnh: không có tiền tố "tỉnh"'));
ok(() => assert.equal(laDiaChiCu('xã A, huyện B, tỉnh C'), true));
ok(() => assert.equal(laDiaChiCu('phường A, Thành phố Mẫu'), false));

// Bộ an toàn của khối Xử lý đơn
const dung = { noiChuyenDen: 'Nội bộ', donVi: 'Phòng Tiếp công dân và Xử lý đơn tư pháp', trangThaiDon: 'Đơn đủ điều kiện', trangThaiThuLyDon: 'Không' };
ok(() => assert.deepEqual(kiemTraXuLyAnToan(dung), []));
ok(() => assert.equal(kiemTraXuLyAnToan({ ...dung, trangThaiThuLyDon: 'Thụ lý mới' }).length, 1));
ok(() => assert.equal(kiemTraXuLyAnToan({ ...dung, donVi: 'Vụ Giám đốc kiểm tra về hình sự' }).length, 1));
ok(() => assert.equal(kiemTraXuLyAnToan({ ...dung, trangThaiDon: 'Đơn không đủ điều kiện' }).length, 1));
ok(() => assert.equal(kiemTraXuLyAnToan({ noiChuyenDen: null, donVi: null, trangThaiDon: null, trangThaiThuLyDon: null }).length, 4));

// LLM chỉ được đổi định dạng
ok(() => assert.equal(chiDoiDinhDang('0912.345.678', '0912345678'), true));
ok(() => assert.equal(chiDoiDinhDang('0912.345.678', '0912345679'), false, 'đổi chữ số = thêm thông tin'));
ok(() => assert.equal(chiDoiDinhDang('abc', 'abc'), false, 'không đổi gì'));
ok(() => assert.equal(chiDoiDinhDang('12/5/2026', ''), false));
ok(() => assert.ok(taoPromptSuaLoi({ nhan: 'Số điện thoại', giaTri: '0912.345.678', loi: 'Sai định dạng' }).includes('KHÔNG được thêm')));

// Tin Telegram
ok(() => assert.ok(moTaLuuTam('9001', 'da_luu', '', { daDien: [{ id: 'x', nhan: 'Giới tính', giaTri: 'Nữ', nguon: 'theo số CCCD' }], conTrong: [] }, []).startsWith('✅ Đơn 9001')));
ok(() => assert.ok(moTaLuuTam('9001', 'loi_nhap', 'e-QLTA báo lỗi', { daDien: [], conTrong: [{ nhan: 'Phường/Xã', lyDo: 'địa danh cũ' }] }, []).includes('Còn thiếu: Phường/Xã')));

// Ô tên người đứng đơn bị OCR ghi nhầm phần "Kính gửi" (dữ liệu giả)
ok(() => assert.equal(laTenCoQuanNhanDon('Tòa án nhân dân Tối cao; Cơ quan Điều tra Viện kiểm sát nhân dân Tối cao (Cục 1)'), 'toa an nhan dan'));
ok(() => assert.equal(laTenCoQuanNhanDon('TANDTC'), 'tandtc'));
ok(() => assert.equal(laTenCoQuanNhanDon('Cơ quan cảnh sát điều tra Công an tỉnh Mẫu'), 'co quan canh sat dieu tra'));
ok(() => assert.equal(laTenCoQuanNhanDon('Nguyễn Văn Mẫu'), null));
ok(() => assert.equal(laTenCoQuanNhanDon('Công ty TNHH Mẫu Thử'), null, 'tổ chức khác vẫn là người đứng đơn hợp lệ'));
ok(() => assert.equal(laTenCoQuanNhanDon('Trần Thị Tandem'), null, 'không khớp nửa chữ'));

// Danh sách cuối lượt "Xử lý các đơn đang chờ" (Phong 04/12; dữ liệu giả)
ok(() => {
  const jsonl = [
    { runId: 'r1', maDon: '9001', ketQua: 'loi_nhap', chiTiet: 'lần đầu lỗi' },
    { runId: 'r1', maDon: '9001', ketQua: 'da_luu' },
    { runId: 'r1', maDon: '9002', ketQua: 'khong_tra_loi', chiTiet: 'anh chưa trả lời' },
    { runId: 'r1', maDon: '9003', ketQua: 'loi_nhap', chiTiet: 'e-QLTA báo: Vui lòng thêm ít nhất một công văn trước khi lưu' },
    { runId: 'r2', maDon: '9999', ketQua: 'da_luu' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n{hỏng';
  const b = banGhiCuaLuot(jsonl, 'r1');
  assert.equal(b.length, 4, 'chỉ lấy bản ghi của lượt r1, bỏ dòng hỏng');
  const t = tomTatLuotLuuTam(b, [{ maDon: '9004', lyDo: 'mo_don: lỗi mở đơn' }], 2);
  assert.match(t, /đã làm 4 đơn/);
  assert.match(t, /✅ Đã lưu \(1\): 9001/, 'đơn lưu lại lần sau tính là đã lưu');
  assert.match(t, /⏭ Bỏ qua vì anh chưa trả lời \(1\): 9002/);
  assert.match(t, /• 9003 — e-QLTA báo: Vui lòng thêm/);
  assert.match(t, /❌ Không làm được \(1\):\n• 9004/);
  assert.match(t, /Còn 2 đơn chưa làm/);
});
ok(() => assert.match(tomTatLuotLuuTam([], [], 0), /Không có đơn chờ xử lý nào mới/));
ok(() => assert.match(tomTatLuotLuuTam([{ maDon: '9001', ketQua: 'da_luu' }], [], 0, 'đã dừng'), /DỪNG SỚM[\s\S]*Lý do dừng: đã dừng[\s\S]*✅ Đã lưu \(1\)/));
ok(() => assert.ok(moTaLuuTam('9002', 'khong_tra_loi', 'anh chưa trả lời sau 5 phút', { daDien: [], conTrong: [{ nhan: 'Giới tính', lyDo: 'x' }] }, []).startsWith('⏭ Đơn 9002: bỏ qua')));

console.log(`[UNIT] nhập liệu bù + lưu tạm (${n} ca) đạt.`);
