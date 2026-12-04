import assert from 'node:assert/strict';
import { guiDuocDangPhoto, pngSize } from '../src/util/anh';

/** Dựng phần đầu PNG giả (chữ ký + IHDR) với kích thước cho trước — đủ để kiểm tra đọc kích thước. */
function pngGia(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
assert.deepEqual(pngSize(pngGia(2400, 90)), { width: 2400, height: 90 });
assert.equal(pngSize(Buffer.from('không phải png')), null);
assert.equal(guiDuocDangPhoto(pngGia(1440, 900)), true);
assert.equal(guiDuocDangPhoto(pngGia(2400, 1800)), true);
assert.equal(guiDuocDangPhoto(pngGia(2400, 90)), false, 'bảng rỗng rộng 2400 cao 90 (tỉ lệ > 20) phải gửi dạng tệp');
assert.equal(guiDuocDangPhoto(pngGia(2400, 8000)), false, 'rộng + cao > 10000 phải gửi dạng tệp');
assert.equal(guiDuocDangPhoto(Buffer.from('abc')), false);
console.log('[UNIT] kích thước ảnh Telegram (7 ca) đạt.');
