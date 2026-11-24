/** Chuẩn hóa họ tên người đứng đơn (hàm thuần). Giữ dấu tiếng Việt; KHÔNG đoán tên khi có "đại diện theo ủy quyền". */
export interface TenChuanHoa {
  hoTenGoc: string;
  hoTenChuanHoa: string;
  khoaSoSanh: string;
  daiDienUyQuyenCho: string | null;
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
  if (!work) canhBao.push('Họ tên rỗng hoặc chỉ có danh xưng.');
  if (daiDien) canhBao.push('Có "đại diện theo ủy quyền": chưa chốt so tên theo người đại diện hay người được đại diện (AGENTS.md 6g).');
  return { hoTenGoc, hoTenChuanHoa: work, khoaSoSanh: work.toLowerCase().normalize('NFC').replace(/[.,;:]+/g, ' ').replace(/\s+/g, ' ').trim(), daiDienUyQuyenCho: daiDien, canhBao };
}
