import type { ToaCapTrenConfig } from './types';

/**
 * Làm sạch tên tòa: gộp dấu gạch ngang (`–`, `—` -> `-`), gộp khoảng trắng,
 * bỏ hậu tố `Trước 01/7/2025` (có hoặc không có dấu ngoặc / gạch ngang), giữ nguyên hoa/thường và dấu tiếng Việt.
 */
export function lamSachTenToa(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  return s
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:-\s*)?(?:\(\s*)?trước\s+0?1\/0?7\/2025(?:\s*\))?\s*$/iu, '')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Chuẩn hóa tên tòa về chữ thường (giữ dấu tiếng Việt). */
export function chuanHoaTenToa(raw: string | null | undefined): string {
  return lamSachTenToa(raw).toLowerCase();
}

function normalizeCityName(raw: string): string {
  return chuanHoaTenToa(raw)
    .replace(/^(?:thành phố|tp\.?)\s+/iu, '')
    .trim();
}

function buildCitySet(config: ToaCapTrenConfig): Set<string> {
  return new Set((config.thanh_pho_truc_thuoc_tw?.giaTri ?? []).map((c) => normalizeCityName(c)).filter(Boolean));
}

/** Kiểm tra tên tòa đã chuẩn hóa có phải chính tòa tỉnh / thành phố trực thuộc TW hay không. */
export function laToaTinhThanhPhoTw(tenToaRaw: string | null | undefined, config: ToaCapTrenConfig): boolean {
  const norm = chuanHoaTenToa(tenToaRaw);
  if (!norm) return false;
  if (/^tòa án nhân dân khu vực\b/iu.test(norm) || /^khu vực\b/iu.test(norm)) return false;

  if (norm.startsWith('tòa án nhân dân tỉnh ')) {
    const rest = norm.slice('tòa án nhân dân tỉnh '.length).trim();
    if (!rest || /\b(khu vực|quận|huyện|thị xã|thành phố)\b/iu.test(rest)) return false;
    return true;
  }

  const tpMatch = /^tòa án nhân dân (?:thành phố|tp\.?)\s+(.+)$/iu.exec(norm);
  if (tpMatch) {
    const citySet = buildCitySet(config);
    return citySet.has(normalizeCityName(tpMatch[1]));
  }
  return false;
}

/** Kiểm tra tên tòa có phải tòa cấp cao hoặc TANDTC (không phải tòa cấp dưới). */
export function laToaCapCaoHoacToaiCao(tenToaRaw: string | null | undefined): boolean {
  const norm = chuanHoaTenToa(tenToaRaw);
  return norm.startsWith('tòa án nhân dân cấp cao') || norm.startsWith('tòa án nhân dân tối cao');
}

/**
 * Tra cứu tên tòa tỉnh/thành phố cấp trên đầy đủ từ tên tòa cấp dưới.
 * Ưu tiên bảng ánh xạ tĩnh (`bang`, kiểm tra cả dạng có và không có tiền tố `Tòa án nhân dân `),
 * sau đó suy diễn mẫu `Tòa án nhân dân khu vực <N> - <Tên>` theo danh sách `thanh_pho_truc_thuoc_tw`.
 */
export function traCuuToaCapTren(tenToaRaw: string | null | undefined, config: ToaCapTrenConfig): string | null {
  const cleaned = lamSachTenToa(tenToaRaw);
  const norm = cleaned.toLowerCase();
  if (!norm) return null;

  // Xây dựng map chuẩn hóa từ config.bang
  const normalizedBang = new Map<string, string>();
  for (const [k, v] of Object.entries(config.bang ?? {})) {
    const nk = chuanHoaTenToa(k);
    if (nk && typeof v === 'string' && v.trim()) {
      normalizedBang.set(nk, v.trim());
    }
  }

  const candidates = [norm];
  if (norm.startsWith('tòa án nhân dân ')) {
    candidates.push(norm.slice('tòa án nhân dân '.length).trim());
  } else {
    candidates.push(`tòa án nhân dân ${norm}`);
  }
  for (const c of candidates) {
    const hit = normalizedBang.get(c);
    if (hit) return hit;
  }

  // Mẫu mới: "(Tòa án nhân dân) khu vực <N> - <Tên>"
  const kvMatch = /^(?:tòa án nhân dân\s+)?khu vực\s+\d+\s*-\s*(.+)$/iu.exec(cleaned);
  if (kvMatch) {
    const rawPlace = kvMatch[1].trim();
    const citySet = buildCitySet(config);
    const placeNoPrefix = rawPlace.replace(/^(?:tỉnh|thành phố|tp\.?)\s+/iu, '').trim();
    if (citySet.has(placeNoPrefix.toLowerCase())) {
      return `Tòa án nhân dân thành phố ${placeNoPrefix}`;
    }
    return `Tòa án nhân dân tỉnh ${placeNoPrefix}`;
  }

  return null;
}
