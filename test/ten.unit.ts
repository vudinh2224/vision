import assert from 'node:assert/strict';
import { chuanHoaTen } from '../src/util/ten';
const c = (raw: string) => chuanHoaTen(raw);
const eq = (raw: string, name: string, key?: string) => { const r = c(raw); assert.equal(r.hoTenChuanHoa, name, raw); if (key !== undefined) assert.equal(r.khoaSoSanh, key, raw); };
eq('Ông Nguyễn Văn An', 'Nguyễn Văn An', 'nguyễn văn an');
eq('BÀ Trần Thị Bình', 'Trần Thị Bình', 'trần thị bình');
eq('bà Lê Thị C', 'Lê Thị C');
eq('ông Phạm Văn D', 'Phạm Văn D');
eq('Anh Hoàng Văn E', 'Hoàng Văn E');
eq('Ông/Bà Nguyễn Văn A', 'Nguyễn Văn A');
eq('Các ông Đỗ Văn F', 'Đỗ Văn F');
eq('ÔNG: Vũ Văn G', 'Vũ Văn G');
eq('Bà. Mai Thị H', 'Mai Thị H');
eq('LÊ VĂN MẪU A', 'LÊ VĂN MẪU A', 'lê văn mẫu a');
eq('  Nguyễn   Văn Khoa  ', 'Nguyễn Văn Khoa');
eq('Nguyễn Bà Hà', 'Nguyễn Bà Hà');
eq('Bành Văn Mẫu', 'Bành Văn Mẫu'); // "bà" không phải danh xưng riêng khi dính liền chữ
eq('Ông Ba', 'Ba');
eq('Công ty TNHH Mộc Lan', 'Công ty TNHH Mộc Lan');
eq('Thi hành án dân sự tỉnh Tỉnh Mẫu', 'Thi hành án dân sự tỉnh Tỉnh Mẫu');
{
  const r = c('Trần Văn Giả Hai (đại diện theo ủy quyền của bà Nguyễn Thị Giả Một)');
  assert.equal(r.hoTenChuanHoa, 'Trần Văn Giả Hai'); assert.equal(r.daiDienUyQuyenCho, 'Nguyễn Thị Giả Một'); assert.ok(r.canhBao.length >= 1);
}
{ const r = c('Ông Lê Văn K (ủy quyền cho ông Vũ Văn L)'); assert.equal(r.hoTenChuanHoa, 'Lê Văn K'); assert.equal(r.daiDienUyQuyenCho, 'Vũ Văn L'); }
{ const r = c('Bà'); assert.equal(r.hoTenChuanHoa, ''); assert.ok(r.canhBao.length); }
{ const r = c(''); assert.equal(r.hoTenChuanHoa, ''); assert.ok(r.canhBao.length); }
{ const r = chuanHoaTen(null); assert.equal(r.hoTenGoc, ''); }
assert.equal(c('Nguyễn Văn Á').khoaSoSanh, 'nguyễn văn á'); // giữ dấu
assert.notEqual(c('Nguyễn Văn Ba').khoaSoSanh, c('Nguyễn Văn Bá').khoaSoSanh);
{ const r = c('Trần Tông (Bố đẻ của bị cáo Trần Minh Bảo)'); assert.equal(r.hoTenChuanHoa, 'Trần Tông'); assert.equal(r.khoaSoSanh, 'trần tông'); assert.match(r.chuThich ?? '', /Bố đẻ/); }
{ const r = c('Nguyễn Thị Huệ (1960) - chị gái của phạm nhân Nguyễn Quang Mạnh'); assert.equal(r.hoTenChuanHoa, 'Nguyễn Thị Huệ'); assert.equal(r.namSinh, '1960'); assert.match(r.chuThich ?? '', /chị gái/); }
{ const r = c('Nguyễn Quang Viên - cha của phạm nhân Nguyễn Quang Mạnh (đơn do bà Nguyễn Thị Hảo chuyển)'); assert.equal(r.hoTenChuanHoa, 'Nguyễn Quang Viên'); }
console.log('[UNIT] chuanHoaTen: 26 ca đạt.');
