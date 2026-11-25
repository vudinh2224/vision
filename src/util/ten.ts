/** Chuẩn hóa họ tên người đứng đơn (hàm thuần). Giữ dấu tiếng Việt; KHÔNG đoán tên khi có "đại diện theo ủy quyền". */
export interface TenChuanHoa {
  hoTenGoc: string;
  hoTenChuanHoa: string;
  khoaSoSanh: string;
  daiDienUyQuyenCho: string | null;
  /** Phần chú thích đi kèm tên, vd "(Bố đẻ của bị cáo …)" hoặc " - chị gái của …"; KHÔNG dùng để so tên. */
  chuThich: string | null;
  namSinh: string | null;
  canhBao: string[];
}

const DANH_XUNG = ['các ông', 'các bà', 'ông/bà', 'bà/ông', 'anh/chị', 'chị/anh', 'ông', 'bà', 'anh', 'chị', 'cụ', 'em', 'cháu', 'ngài'];

const gon = (s: string) => s.normalize('NFC').replace(/[   ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Bỏ danh xưng ở ĐẦU chuỗi (có thể kèm dấu chấm/hai chấm). Chỉ bỏ khi theo sau là khoảng trắng/dấu câu, không cắt chữ "bà" nằm trong tên. */
export function boDanhXung(s: string): string {
  let cur = gon(s);
  for (let guard = 0; guard < 3; guard++) {
    const lower = cur.toLowerCase();
    const hit = DANH_XUNG.find((d) => lower.startsWith(d) && (lower.length === d.length || /[\s.:,]/.test(lower[d.length])));
    if (!hit) break;
    cur = cur.slice(hit.length).replace(/^[\s.:,]+/, '');
  }
  return cur;
}

export function chuanHoaTen(raw: string | null | undefined): TenChuanHoa {
  const hoTenGoc = gon(raw ?? '');
  const canhBao: string[] = [];
  let work = hoTenGoc;
  let daiDien: string | null = null;
  // "(đại diện theo ủy quyền của ...)", "(ủy quyền ...)", "(ủy quyền cho ...)"
  const m = /\(\s*((?:đại diện theo\s+)?ủy quyền[^)]*)\)?\s*$/i.exec(work) ?? /\(\s*(đại diện[^)]*)\)?\s*$/i.exec(work);
  if (m) {
    daiDien = boDanhXung(m[1].replace(/^(?:đại diện theo\s+)?ủy quyền(?:\s+của|\s+cho)?\s*/i, '').trim());
    work = gon(work.slice(0, m.index));
    if (!daiDien) daiDien = gon(m[1]);
  }
  work = boDanhXung(work);
  // Chú thích kèm tên (không phải ủy quyền): "Tên (1960) - chị gái của …", "Tên (Bố đẻ của bị cáo …)". Chỉ giữ phần tên để so sánh.
  let chuThich: string | null = null; let namSinh: string | null = null;
  const notes: string[] = [];
  const dash = /\s+[-–]\s+/.exec(work);
  if (dash && dash.index > 0) { notes.push(work.slice(dash.index + dash[0].length)); work = work.slice(0, dash.index); }
  for (let g = 0; g < 3; g++) {
    const par = /\s*\(([^()]*)\)\s*$/.exec(work);
    if (!par || par.index === 0) break;
    const inner = par[1].trim();
    if (/^\d{4}$/.test(inner)) namSinh = inner; else notes.push(inner);
    work = work.slice(0, par.index);
  }
  work = gon(work);
  if (notes.length) chuThich = notes.join(' | ');
  if (!work) canhBao.push('Họ tên rỗng hoặc chỉ có danh xưng.');
  if (daiDien) canhBao.push('Có "đại diện theo ủy quyền": chưa chốt so tên theo người đại diện hay người được đại diện (AGENTS.md 6g).');
  return { hoTenGoc, hoTenChuanHoa: work, khoaSoSanh: work.toLowerCase().normalize('NFC').replace(/[.,;:]+/g, ' ').replace(/\s+/g, ' ').trim(), daiDienUyQuyenCho: daiDien, chuThich, namSinh, canhBao };
}
