import fs from 'node:fs';
import path from 'node:path';
import { dirs, files } from '../paths';
import type { NhanXacNhanEntry, Params, Rule } from './types';
import { validateWhen } from './when';

export interface RulesLoadOptions {
  defaultParamsPath?: string;
  userParamsPath?: string;
  defaultRulesPath?: string;
  userRulesPath?: string;
  nhanXacNhanPath?: string;
}

const VALID_HUONG = new Set(['trung', 'thu_ly_moi', 'tra_lai', 'chua_du_dieu_kien', 'chuyen_ngoai', 'can_hoi']);
const VALID_TRANG_THAI = new Set(['nhap', 'da_duyet']);
const VALID_NHAN_XAC_NHAN = new Set([
  'loai_tru',
  'trung',
  'thu_ly_moi',
  'tra_lai',
  'chua_du_dieu_kien',
  'chuyen_ngoai',
  'luu_theo_doi',
]);

function readJsonStrict(filePath: string, label: string): unknown {
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Không đọc được JSON ${label} (${filePath}): ${(err as Error).message}`);
  }
}

/** Kiểm tra cấu trúc tệp tham số (mặc định hoặc ghi đè); trả về danh sách lỗi tiếng Việt. */
export function validateParams(input: unknown, opts: { partial?: boolean } = {}): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Tệp tham số phải là một đối tượng JSON.'];
  }
  const obj = input as Record<string, unknown>;
  const errors: string[] = [];
  const partial = opts.partial === true;

  if (!partial && !('thoiHan' in obj)) errors.push('Tham số: thiếu mục "thoiHan".');
  if ('thoiHan' in obj) {
    const th = obj.thoiHan as Record<string, unknown> | undefined;
    if (!th || typeof th !== 'object' || Array.isArray(th)) {
      errors.push('Tham số "thoiHan": phải là đối tượng JSON.');
    } else {
      for (const k of ['namDeNghi', 'namKhangNghi', 'namKhangNghiGiaHan'] as const) {
        if (!partial && typeof th[k] !== 'number') {
          errors.push(`Tham số "thoiHan.${k}": phải là số.`);
        } else if (k in th && (typeof th[k] !== 'number' || !Number.isFinite(th[k] as number) || (th[k] as number) <= 0)) {
          errors.push(`Tham số "thoiHan.${k}": phải là số dương.`);
        }
      }
      if (
        typeof th.namDeNghi === 'number' &&
        typeof th.namKhangNghi === 'number' &&
        typeof th.namKhangNghiGiaHan === 'number' &&
        (th.namDeNghi > th.namKhangNghi || th.namKhangNghi > th.namKhangNghiGiaHan)
      ) {
        errors.push('Tham số "thoiHan": phải thỏa namDeNghi <= namKhangNghi <= namKhangNghiGiaHan.');
      }
    }
  }

  const checkStringListGroup = (key: string, allowEmpty: boolean, required: boolean) => {
    if (!partial && required && !(key in obj)) {
      errors.push(`Tham số: thiếu mục "${key}".`);
      return;
    }
    if (!(key in obj)) return;
    const raw = obj[key];
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? (raw as any).giaTri : undefined);
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.trim().length > 0)) {
      errors.push(`Tham số "${key}": phải là mảng chuỗi (hoặc { giaTri: string[] }).`);
    } else if (!allowEmpty && list.length === 0) {
      errors.push(`Tham số "${key}": không được để rỗng.`);
    }
  };

  checkStringListGroup('thuTucKhongThoiHan', true, true);
  checkStringListGroup('tagThuLyMoi', false, true);
  checkStringListGroup('bieuThucNoiDungGuiVks', false, false);

  if (!partial && !('donViTheoLoaiAn' in obj)) {
    errors.push('Tham số: thiếu mục "donViTheoLoaiAn".');
  } else if ('donViTheoLoaiAn' in obj) {
    const dv = obj.donViTheoLoaiAn as any;
    const muc = dv && typeof dv === 'object' && !Array.isArray(dv) ? (dv.muc && typeof dv.muc === 'object' ? dv.muc : dv) : null;
    if (!muc || Array.isArray(muc)) {
      errors.push('Tham số "donViTheoLoaiAn": phải là đối tượng ánh xạ loại án → tên đơn vị.');
    } else {
      for (const [k, v] of Object.entries(muc)) {
        if ((k === 'xacNhanBoi' || k === 'ghiChu') && dv.muc === undefined) continue;
        if (typeof v !== 'string') {
          errors.push(`Tham số "donViTheoLoaiAn.${k}": giá trị phải là chuỗi.`);
        }
      }
    }
  }

  return errors;
}

function isPathRef(v: unknown): v is { path: string } {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as any).path === 'string' && !!(v as any).path.trim();
}

/** Kiểm tra cấu trúc danh sách luật (mẫu validateCatalog); lỗi tiếng Việt chỉ rõ id luật. */
export function validateRules(input: unknown): string[] {
  if (!Array.isArray(input)) return ['Danh sách luật phải là một mảng JSON.'];
  const errors: string[] = [];
  const ids = new Set<string>();

  for (const [idx, item] of input.entries()) {
    const r = item as Partial<Rule> | null;
    const label = r && typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `#${idx + 1}`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      errors.push(`Luật ${label}: mỗi phần tử phải là một đối tượng JSON.`);
      continue;
    }
    if (typeof r.id !== 'string' || !r.id.trim()) {
      errors.push(`Luật #${idx + 1}: thiếu "id" hợp lệ.`);
    } else if (ids.has(r.id)) {
      errors.push(`Luật "${r.id}": id bị trùng.`);
    } else {
      ids.add(r.id);
    }

    if (!VALID_HUONG.has(String(r.huong))) {
      errors.push(`Luật "${label}": "huong" không hợp lệ ("${String(r.huong ?? '')}").`);
    }
    if (typeof r.mo_ta !== 'string' || !r.mo_ta.trim()) {
      errors.push(`Luật "${label}": thiếu mô tả ("mo_ta").`);
    }
    if (!VALID_TRANG_THAI.has(String(r.trang_thai))) {
      errors.push(`Luật "${label}": "trang_thai" phải là "nhap" hoặc "da_duyet".`);
    }
    if ('duyet_boi' in r && r.duyet_boi !== undefined && typeof r.duyet_boi !== 'string') {
      errors.push(`Luật "${label}": "duyet_boi" phải là chuỗi.`);
    }
    if ('duyet_ngay' in r && r.duyet_ngay !== undefined && typeof r.duyet_ngay !== 'string') {
      errors.push(`Luật "${label}": "duyet_ngay" phải là chuỗi.`);
    }
    if ('bangChung' in r && r.bangChung !== undefined) {
      if (!Array.isArray(r.bangChung) || !r.bangChung.every((x) => typeof x === 'string')) {
        errors.push(`Luật "${label}": "bangChung" phải là mảng chuỗi mã đơn.`);
      }
    }
    if ('chi_tiet' in r && r.chi_tiet !== undefined) {
      if (typeof r.chi_tiet !== 'string' && !isPathRef(r.chi_tiet)) {
        errors.push(`Luật "${label}": "chi_tiet" phải là chuỗi hoặc { "path": "..." }.`);
      }
    }
    if ('nguoi_can_nhap' in r && r.nguoi_can_nhap !== undefined) {
      const okArr = Array.isArray(r.nguoi_can_nhap) && r.nguoi_can_nhap.every((x) => typeof x === 'string');
      if (!okArr && !isPathRef(r.nguoi_can_nhap)) {
        errors.push(`Luật "${label}": "nguoi_can_nhap" phải là mảng chuỗi hoặc { "path": "..." }.`);
      }
    }
    errors.push(...validateWhen(r.when, label));
  }
  return errors;
}

/** Kiểm tra tệp ghi đè nhãn thật do Phong xác nhận (`nhan-xac-nhan.json`). */
export function validateNhanXacNhan(input: unknown): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Tệp nhãn xác nhận phải là một đối tượng JSON ánh xạ mã đơn → { nhan, ly_do }.'];
  }
  const errors: string[] = [];
  for (const [maDon, val] of Object.entries(input as Record<string, unknown>)) {
    if (!maDon.trim()) {
      errors.push('Nhãn xác nhận: khóa mã đơn không được rỗng.');
      continue;
    }
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      errors.push(`Mã đơn "${maDon}": giá trị phải là đối tượng { nhan, ly_do }.`);
      continue;
    }
    const entry = val as Partial<NhanXacNhanEntry>;
    if (!VALID_NHAN_XAC_NHAN.has(String(entry.nhan))) {
      errors.push(`Mã đơn "${maDon}": nhãn "${String(entry.nhan ?? '')}" không hợp lệ.`);
    }
    if (typeof entry.ly_do !== 'string' || !entry.ly_do.trim()) {
      errors.push(`Mã đơn "${maDon}": thiếu "ly_do" giải thích.`);
    }
    if ('chi_tiet' in entry && entry.chi_tiet !== undefined && entry.chi_tiet !== null && typeof entry.chi_tiet !== 'string') {
      errors.push(`Mã đơn "${maDon}": "chi_tiet" phải là chuỗi hoặc null.`);
    }
  }
  return errors;
}

/** Nạp bảng nhãn ghi đè do Phong xác nhận (nếu chưa có tệp thì trả rỗng). */
export function loadNhanXacNhan(filePath?: string): Record<string, NhanXacNhanEntry> {
  const target = filePath ?? files.nhanXacNhan;
  if (!fs.existsSync(target)) return {};
  const raw = readJsonStrict(target, 'nhãn xác nhận');
  const errs = validateNhanXacNhan(raw);
  if (errs.length) throw new Error(`Tệp nhãn xác nhận (${target}) không hợp lệ: ${errs.join(' ')}`);
  return raw as Record<string, NhanXacNhanEntry>;
}

/** Nạp tham số mặc định và gộp bản ghi đè của người dùng (nếu có). */
export function loadParams(opts: RulesLoadOptions = {}): Params {
  const defPath = opts.defaultParamsPath ?? path.join(dirs.defaultRules, 'params.default.json');
  const userPath = opts.userParamsPath ?? files.paramsUser;

  const baseRaw = readJsonStrict(defPath, 'tham số mặc định');
  const baseErrs = validateParams(baseRaw);
  if (baseErrs.length) throw new Error(`Tham số mặc định không hợp lệ: ${baseErrs.join(' ')}`);
  const base = baseRaw as Params;

  if (!fs.existsSync(userPath)) return base;

  const userRaw = readJsonStrict(userPath, 'tham số người dùng');
  const userErrs = validateParams(userRaw, { partial: true });
  if (userErrs.length) throw new Error(`Tham số người dùng (${userPath}) không hợp lệ: ${userErrs.join(' ')}`);
  const u = userRaw as Record<string, any>;

  const pickList = (val: any, fallback: { giaTri: string[]; xacNhanBoi?: string; ghiChu?: string } | undefined) => {
    if (!fallback && !val) return undefined;
    const fb = fallback ?? { giaTri: [] };
    if (Array.isArray(val)) return { ...fb, giaTri: val };
    if (val && typeof val === 'object' && Array.isArray(val.giaTri)) return { ...fb, ...val };
    return fallback;
  };

  const userMuc = u.donViTheoLoaiAn
    ? (u.donViTheoLoaiAn.muc && typeof u.donViTheoLoaiAn.muc === 'object' ? u.donViTheoLoaiAn.muc : u.donViTheoLoaiAn)
    : {};
  const cleanUserMuc: Record<string, string> = {};
  for (const [k, v] of Object.entries(userMuc)) {
    if (k !== 'xacNhanBoi' && k !== 'ghiChu' && typeof v === 'string') cleanUserMuc[k] = v;
  }

  return {
    phienBan: typeof u.phienBan === 'string' && u.phienBan.trim() ? `${base.phienBan}+${u.phienBan.trim()}` : `${base.phienBan}+user`,
    thoiHan: { ...base.thoiHan, ...(u.thoiHan ?? {}) },
    thuTucKhongThoiHan: pickList(u.thuTucKhongThoiHan, base.thuTucKhongThoiHan)!,
    donViTheoLoaiAn: {
      ...base.donViTheoLoaiAn,
      ...(typeof u.donViTheoLoaiAn?.xacNhanBoi === 'string' ? { xacNhanBoi: u.donViTheoLoaiAn.xacNhanBoi } : {}),
      ...(typeof u.donViTheoLoaiAn?.ghiChu === 'string' ? { ghiChu: u.donViTheoLoaiAn.ghiChu } : {}),
      muc: { ...base.donViTheoLoaiAn.muc, ...cleanUserMuc },
    },
    tagThuLyMoi: pickList(u.tagThuLyMoi, base.tagThuLyMoi)!,
    bieuThucNoiDungGuiVks: pickList(u.bieuThucNoiDungGuiVks, base.bieuThucNoiDungGuiVks),
  };
}

/** Nạp danh sách luật mặc định và gộp theo `id` với bản ghi đè của người dùng (nếu có). */
export function loadRules(opts: RulesLoadOptions = {}): { rules: Rule[]; phien_ban_luat: string } {
  const defPath = opts.defaultRulesPath ?? path.join(dirs.defaultRules, 'rules.default.json');
  const userPath = opts.userRulesPath ?? files.rulesUser;

  const baseRaw = readJsonStrict(defPath, 'luật mặc định');
  const baseErrs = validateRules(baseRaw);
  if (baseErrs.length) throw new Error(`Luật mặc định không hợp lệ: ${baseErrs.join(' ')}`);

  const byId = new Map<string, Rule>((baseRaw as Rule[]).map((r) => [r.id, { ...r, bangChung: [...(r.bangChung ?? [])] }]));
  let hasUser = false;

  if (fs.existsSync(userPath)) {
    const userRaw = readJsonStrict(userPath, 'luật người dùng');
    const userErrs = validateRules(userRaw);
    if (userErrs.length) throw new Error(`Luật người dùng (${userPath}) không hợp lệ: ${userErrs.join(' ')}`);
    for (const r of userRaw as Rule[]) {
      byId.set(r.id, { ...r, bangChung: [...(r.bangChung ?? [])] });
    }
    hasUser = (userRaw as Rule[]).length > 0;
  }

  return {
    rules: [...byId.values()],
    phien_ban_luat: hasUser ? 'rules/3+user' : 'rules/3',
  };
}
