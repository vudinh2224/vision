import fs from 'node:fs';
import path from 'node:path';
import { dirs, files } from '../paths';
import type { NhanXacNhanEntry, Params, Rule, ToaCapTrenConfig, TruthMapConfig, TuKhoaNoiDungConfig } from './types';
import { validateWhen } from './when';

export interface RulesLoadOptions {
  defaultParamsPath?: string;
  userParamsPath?: string;
  defaultRulesPath?: string;
  userRulesPath?: string;
  defaultTruthMapPath?: string;
  userTruthMapPath?: string;
  nhanXacNhanPath?: string;
  defaultToaCapTrenPath?: string;
  userToaCapTrenPath?: string;
  defaultTuKhoaNoiDungPath?: string;
  userTuKhoaNoiDungPath?: string;
}

const VALID_HUONG = new Set(['trung', 'thu_ly_moi', 'tra_lai', 'chua_du_dieu_kien', 'chuyen_ngoai', 'can_hoi']);
const VALID_TRANG_THAI = new Set(['nhap', 'da_duyet']);
const VALID_NHAN_XAC_NHAN = new Set([
  'loai_tru',
  'di_san_he_cu',
  'trung',
  'thu_ly_moi',
  'tra_lai',
  'chua_du_dieu_kien',
  'chuyen_ngoai',
  'luu_theo_doi',
]);
const VALID_TRUTH_NHAN = new Set([
  ...VALID_NHAN_XAC_NHAN,
  'khac',
  'chua_phan_loai',
  'chua_xu_ly',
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
  checkStringListGroup('thuTucDoanKhiTrong', false, true);
  if (obj.thuTucDoanKhiTrong && typeof obj.thuTucDoanKhiTrong === 'object' && 'bat' in (obj.thuTucDoanKhiTrong as object) && typeof (obj.thuTucDoanKhiTrong as any).bat !== 'boolean') errors.push('Tham số "thuTucDoanKhiTrong.bat": phải là true/false.');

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
    if ('noi_nhan' in r && r.noi_nhan !== undefined && r.noi_nhan !== null) {
      if (typeof r.noi_nhan !== 'string' && !isPathRef(r.noi_nhan)) {
        errors.push(`Luật "${label}": "noi_nhan" phải là chuỗi, null hoặc { "path": "..." }.`);
      }
    }
    if ('bo_qua_co' in r && r.bo_qua_co !== undefined) {
      if (!Array.isArray(r.bo_qua_co) || !r.bo_qua_co.every((x) => typeof x === 'string')) {
        errors.push(`Luật "${label}": "bo_qua_co" phải là mảng chuỗi mã cờ.`);
      }
    }
    if ('chan_boi' in r && r.chan_boi !== undefined) {
      if (!Array.isArray(r.chan_boi) || !r.chan_boi.every((x) => typeof x === 'string')) {
        errors.push(`Luật "${label}": "chan_boi" phải là mảng chuỗi mã cờ.`);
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
    thuTucDoanKhiTrong: u.thuTucDoanKhiTrong && typeof u.thuTucDoanKhiTrong === 'object' && !Array.isArray(u.thuTucDoanKhiTrong)
      ? { giaTri: [], ...(base.thuTucDoanKhiTrong ?? {}), ...u.thuTucDoanKhiTrong }
      : base.thuTucDoanKhiTrong,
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

/** Kiểm tra cấu trúc bảng ánh xạ nhãn kết quả đã lưu (`truth-map`). */
export function validateTruthMap(input: unknown, opts: { partial?: boolean } = {}): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Bảng ánh xạ truth phải là một đối tượng JSON.'];
  }
  const obj = input as Record<string, unknown>;
  const errors: string[] = [];
  const partial = opts.partial === true;

  if (!partial && !Array.isArray(obj.theoTomTatKetQua)) {
    errors.push('Bảng ánh xạ truth: thiếu mảng "theoTomTatKetQua".');
  } else if (Array.isArray(obj.theoTomTatKetQua)) {
    for (const [i, item] of obj.theoTomTatKetQua.entries()) {
      const r = item as any;
      if (!r || typeof r.id !== 'string' || !r.id.trim()) errors.push(`theoTomTatKetQua[${i}]: thiếu "id".`);
      if (!r || typeof r.prefixFold !== 'string' || !r.prefixFold.trim()) errors.push(`theoTomTatKetQua[${i}]: thiếu "prefixFold".`);
      if (!r || !VALID_TRUTH_NHAN.has(String(r.nhan))) errors.push(`theoTomTatKetQua[${i}]: "nhan" không hợp lệ.`);
    }
  }

  if (!partial && !Array.isArray(obj.theoNoiChuyenDen)) {
    errors.push('Bảng ánh xạ truth: thiếu mảng "theoNoiChuyenDen".');
  } else if (Array.isArray(obj.theoNoiChuyenDen)) {
    for (const [i, item] of obj.theoNoiChuyenDen.entries()) {
      const r = item as any;
      if (!r || typeof r.id !== 'string' || !r.id.trim()) errors.push(`theoNoiChuyenDen[${i}]: thiếu "id".`);
      if (!r || !Array.isArray(r.valuesFold) || r.valuesFold.length === 0) errors.push(`theoNoiChuyenDen[${i}]: thiếu "valuesFold".`);
      if (!r || !VALID_TRUTH_NHAN.has(String(r.nhan))) errors.push(`theoNoiChuyenDen[${i}]: "nhan" không hợp lệ.`);
    }
  }

  if (!partial && (!obj.noiBo || typeof obj.noiBo !== 'object' || Array.isArray(obj.noiBo))) {
    errors.push('Bảng ánh xạ truth: thiếu mục "noiBo".');
  } else if (obj.noiBo && typeof obj.noiBo === 'object' && !Array.isArray(obj.noiBo)) {
    const noiBo = obj.noiBo as Record<string, unknown>;
    const keys = ['valuesFold', 'trangThaiKhongDuDieuKienFold', 'trangThaiDuDieuKienFold', 'trangThaiThuLyMoiFold', 'trangThaiDaThuLyFold', 'trangThaiThuLyDonTrungCoKetQuaFold'];
    for (const key of keys) {
      if (!partial && !Array.isArray(noiBo[key])) {
        errors.push(`Bảng ánh xạ truth: "noiBo.${key}" phải là mảng chuỗi.`);
      } else if (key in noiBo && (!Array.isArray(noiBo[key]) || !(noiBo[key] as unknown[]).every((x) => typeof x === 'string'))) {
        errors.push(`Bảng ánh xạ truth: "noiBo.${key}" phải là mảng chuỗi.`);
      }
    }
  }
  return errors;
}

/** Nạp bảng ánh xạ truth mặc định và gộp theo `id` với bản ghi đè người dùng (nếu có). */
export function loadTruthMap(opts: RulesLoadOptions = {}): TruthMapConfig {
  const defPath = opts.defaultTruthMapPath ?? path.join(dirs.defaultRules, 'truth-map.default.json');
  const userPath = opts.userTruthMapPath ?? files.truthMapUser;

  const baseRaw = readJsonStrict(defPath, 'bảng ánh xạ truth mặc định');
  const baseErrs = validateTruthMap(baseRaw);
  if (baseErrs.length) throw new Error(`Bảng ánh xạ truth mặc định không hợp lệ: ${baseErrs.join(' ')}`);
  const base = baseRaw as TruthMapConfig;

  if (!fs.existsSync(userPath)) return base;

  const userRaw = readJsonStrict(userPath, 'bảng ánh xạ truth người dùng');
  const userErrs = validateTruthMap(userRaw, { partial: true });
  if (userErrs.length) throw new Error(`Bảng ánh xạ truth (${userPath}) không hợp lệ: ${userErrs.join(' ')}`);
  const u = userRaw as Partial<TruthMapConfig>;

  const mergeById = <T extends { id: string }>(defList: T[], usrList?: T[]): T[] => {
    if (!usrList?.length) return defList;
    const map = new Map(defList.map((x) => [x.id, x]));
    for (const x of usrList) map.set(x.id, x);
    return [...map.values()];
  };

  return {
    phienBan: typeof u.phienBan === 'string' && u.phienBan.trim() ? `${base.phienBan}+${u.phienBan.trim()}` : `${base.phienBan}+user`,
    ghiChu: u.ghiChu ?? base.ghiChu,
    theoTomTatKetQua: mergeById(base.theoTomTatKetQua, u.theoTomTatKetQua),
    theoNoiChuyenDen: mergeById(base.theoNoiChuyenDen, u.theoNoiChuyenDen),
    noiBo: {
      valuesFold: u.noiBo?.valuesFold ?? base.noiBo.valuesFold,
      trangThaiKhongDuDieuKienFold: u.noiBo?.trangThaiKhongDuDieuKienFold ?? base.noiBo.trangThaiKhongDuDieuKienFold,
      trangThaiDuDieuKienFold: u.noiBo?.trangThaiDuDieuKienFold ?? base.noiBo.trangThaiDuDieuKienFold,
      trangThaiThuLyMoiFold: u.noiBo?.trangThaiThuLyMoiFold ?? base.noiBo.trangThaiThuLyMoiFold,
      trangThaiDaThuLyFold: u.noiBo?.trangThaiDaThuLyFold ?? base.noiBo.trangThaiDaThuLyFold,
      trangThaiThuLyDonTrungCoKetQuaFold: u.noiBo?.trangThaiThuLyDonTrungCoKetQuaFold ?? base.noiBo.trangThaiThuLyDonTrungCoKetQuaFold,
      trangThaiChuaChotFold: u.noiBo?.trangThaiChuaChotFold ?? base.noiBo.trangThaiChuaChotFold,
    },
  };
}

/** Kiểm tra cấu trúc bảng tòa cấp trên (`toa-cap-tren`). */
export function validateToaCapTren(input: unknown, opts: { partial?: boolean } = {}): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Bảng tòa cấp trên phải là một đối tượng JSON.'];
  }
  const obj = input as Record<string, unknown>;
  const errors: string[] = [];
  const partial = opts.partial === true;

  if (!partial && !('thanh_pho_truc_thuoc_tw' in obj)) {
    errors.push('Bảng tòa cấp trên: thiếu mục "thanh_pho_truc_thuoc_tw".');
  } else if ('thanh_pho_truc_thuoc_tw' in obj) {
    const raw = obj.thanh_pho_truc_thuoc_tw as any;
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? raw.giaTri : undefined);
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'string' && x.trim().length > 0)) {
      errors.push('Bảng tòa cấp trên "thanh_pho_truc_thuoc_tw": phải là mảng chuỗi (hoặc { giaTri: string[] }).');
    }
  }

  if (!partial && !('bang' in obj)) {
    errors.push('Bảng tòa cấp trên: thiếu mục "bang".');
  } else if ('bang' in obj) {
    const bang = obj.bang;
    if (!bang || typeof bang !== 'object' || Array.isArray(bang)) {
      errors.push('Bảng tòa cấp trên "bang": phải là đối tượng ánh xạ tên tòa cấp dưới -> tên tòa nhận.');
    } else {
      for (const [k, v] of Object.entries(bang)) {
        if (typeof v !== 'string' || !v.trim()) {
          errors.push(`Bảng tòa cấp trên "bang.${k}": giá trị phải là chuỗi không rỗng.`);
        }
      }
    }
  }
  return errors;
}

/** Nạp bảng tòa cấp trên mặc định và gộp bản ghi đè người dùng (nếu có). */
export function loadToaCapTren(opts: RulesLoadOptions = {}): ToaCapTrenConfig {
  const defPath = opts.defaultToaCapTrenPath ?? path.join(dirs.defaultRules, 'toa-cap-tren.default.json');
  const userPath = opts.userToaCapTrenPath ?? files.toaCapTrenUser;

  const baseRaw = readJsonStrict(defPath, 'bảng tòa cấp trên mặc định');
  const baseErrs = validateToaCapTren(baseRaw);
  if (baseErrs.length) throw new Error(`Bảng tòa cấp trên mặc định không hợp lệ: ${baseErrs.join(' ')}`);
  const base = baseRaw as ToaCapTrenConfig;

  if (!fs.existsSync(userPath)) return base;

  const userRaw = readJsonStrict(userPath, 'bảng tòa cấp trên người dùng');
  const userErrs = validateToaCapTren(userRaw, { partial: true });
  if (userErrs.length) throw new Error(`Bảng tòa cấp trên (${userPath}) không hợp lệ: ${userErrs.join(' ')}`);
  const u = userRaw as Record<string, any>;

  const rawTp = u.thanh_pho_truc_thuoc_tw;
  let tp = base.thanh_pho_truc_thuoc_tw;
  if (Array.isArray(rawTp)) {
    tp = { ...base.thanh_pho_truc_thuoc_tw, giaTri: rawTp };
  } else if (rawTp && typeof rawTp === 'object' && Array.isArray(rawTp.giaTri)) {
    tp = { ...base.thanh_pho_truc_thuoc_tw, ...rawTp };
  }

  return {
    phienBan: typeof u.phienBan === 'string' && u.phienBan.trim() ? `${base.phienBan}+${u.phienBan.trim()}` : `${base.phienBan}+user`,
    ghiChu: u.ghiChu ?? base.ghiChu,
    thanh_pho_truc_thuoc_tw: tp,
    bang: { ...base.bang, ...(u.bang ?? {}) },
  };
}

/** Kiểm tra cấu trúc tệp từ khóa nội dung (`tu-khoa-noi-dung`). */
export function validateTuKhoaNoiDung(input: unknown, opts: { partial?: boolean } = {}): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['Tệp từ khóa nội dung phải là một đối tượng JSON.'];
  }
  const obj = input as Record<string, unknown>;
  const errors: string[] = [];
  const partial = opts.partial === true;

  if (!partial && !('loai' in obj)) {
    errors.push('Từ khóa nội dung: thiếu mục "loai".');
  } else if ('loai' in obj) {
    const loai = obj.loai;
    if (!loai || typeof loai !== 'object' || Array.isArray(loai)) {
      errors.push('Từ khóa nội dung "loai": phải là đối tượng ánh xạ tên loại -> mảng cụm từ.');
    } else {
      for (const [k, v] of Object.entries(loai)) {
        if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.trim().length > 0)) {
          errors.push(`Từ khóa nội dung "loai.${k}": phải là mảng chuỗi không rỗng.`);
        }
      }
    }
  }
  return errors;
}

/** Nạp tệp từ khóa nội dung mặc định và gộp theo từng loại với bản ghi đè người dùng (nếu có). */
export function loadTuKhoaNoiDung(opts: RulesLoadOptions = {}): TuKhoaNoiDungConfig {
  const defPath = opts.defaultTuKhoaNoiDungPath ?? path.join(dirs.defaultRules, 'tu-khoa-noi-dung.default.json');
  const userPath = opts.userTuKhoaNoiDungPath ?? files.tuKhoaNoiDungUser;

  const baseRaw = readJsonStrict(defPath, 'từ khóa nội dung mặc định');
  const baseErrs = validateTuKhoaNoiDung(baseRaw);
  if (baseErrs.length) throw new Error(`Từ khóa nội dung mặc định không hợp lệ: ${baseErrs.join(' ')}`);
  const base = baseRaw as TuKhoaNoiDungConfig;

  if (!fs.existsSync(userPath)) return base;

  const userRaw = readJsonStrict(userPath, 'từ khóa nội dung người dùng');
  const userErrs = validateTuKhoaNoiDung(userRaw, { partial: true });
  if (userErrs.length) throw new Error(`Từ khóa nội dung (${userPath}) không hợp lệ: ${userErrs.join(' ')}`);
  const u = userRaw as Partial<TuKhoaNoiDungConfig>;

  return {
    phienBan: typeof u.phienBan === 'string' && u.phienBan.trim() ? `${base.phienBan}+${u.phienBan.trim()}` : `${base.phienBan}+user`,
    ghiChu: u.ghiChu ?? base.ghiChu,
    loai: { ...base.loai, ...(u.loai ?? {}) },
  };
}
