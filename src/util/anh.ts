/**
 * Tiện ích ảnh PNG cho Telegram (không phụ thuộc thư viện ngoài).
 * Telegram từ chối sendPhoto khi: rộng + cao > 10000, tỉ lệ cạnh dài/cạnh ngắn > 20, hoặc tệp > 10 MB
 * (lỗi "PHOTO_INVALID_DIMENSIONS" đã gặp trên hệ thật 01/12 với ảnh bảng đơn liên quan rộng 2400px nhưng rất thấp).
 */
export function pngSize(buf: Buffer): { width: number; height: number } | null {
  // Chữ ký PNG 8 byte, rồi chunk IHDR: độ dài(4) "IHDR"(4) width(4) height(4)
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

export const TG_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

/** true nếu Telegram nhận ảnh này qua sendPhoto; false thì phải gửi dạng tệp (sendDocument). */
export function guiDuocDangPhoto(buf: Buffer): boolean {
  const s = pngSize(buf);
  if (!s || s.width < 1 || s.height < 1) return false;
  if (s.width + s.height > 10000) return false;
  if (Math.max(s.width, s.height) / Math.min(s.width, s.height) > 20) return false;
  return buf.length <= TG_PHOTO_MAX_BYTES;
}
