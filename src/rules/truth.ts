import { loadTruthMap } from './loader';
import type { CaRecord, NhanXacNhanEntry, ThucTeKetQua, TruthMapConfig } from './types';

const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

const clean = (s: string | null | undefined): string => (s ?? '').trim();

let cachedDefaultTruthMap: TruthMapConfig | null = null;
const getDefaultTruthMap = (): TruthMapConfig => (cachedDefaultTruthMap ??= loadTruthMap());

/** Suy ra nhãn "đáp án thật" từ dữ liệu đã lưu trên e-QLTA dựa vào bảng ánh xạ trong `rules/truth-map.default.json` (và ưu tiên `nhan-xac-nhan.json`). */
export function thucTe(
  record: CaRecord,
  nhanXacNhanMap: Record<string, NhanXacNhanEntry> = {},
  truthMap: TruthMapConfig = getDefaultTruthMap(),
): ThucTeKetQua {
  const don = record?.don;
  const maDon = clean(don?.tieuDe?.maDon);
  const urlDonId = clean(don?.urlDonId);
  const override = (maDon && nhanXacNhanMap[maDon]) || (urlDonId && nhanXacNhanMap[urlDonId]) || undefined;
  if (override) {
    return {
      nhan: override.nhan,
      chi_tiet: override.chi_tiet ?? null,
      ly_do: override.ly_do,
      xac_nhan_boi_phong: true,
    };
  }

  const xuLy = don?.xuLy;
  const noiChuyenDen = clean(xuLy?.noiChuyenDen);
  const tomTat = clean(don?.thanhTienTrinh?.tomTatKetQuaDaLuu);
  const tomTatFold = tomTat ? fold(tomTat) : '';
  const tomTatMatch = tomTatFold
    ? truthMap.theoTomTatKetQua.find((r) => tomTatFold.startsWith(r.prefixFold))
    : undefined;

  if (tomTatMatch && tomTatMatch.nhan === 'di_san_he_cu') {
    return {
      nhan: 'di_san_he_cu',
      chi_tiet: tomTatMatch.chiTiet ?? null,
      ...(tomTatMatch.lyDo ? { ly_do: tomTatMatch.lyDo } : {}),
    };
  }

  if (noiChuyenDen) {
    const noiFold = fold(noiChuyenDen);
    const direct = truthMap.theoNoiChuyenDen.find((r) => r.valuesFold.includes(noiFold));
    if (direct) {
      const chi_tiet = direct.chiTietTu === 'lyDoTraLaiDon'
        ? (clean(xuLy?.lyDoTraLaiDon) || null)
        : (direct.chiTiet ?? null);
      return {
        nhan: direct.nhan,
        chi_tiet,
        ...(direct.lyDo ? { ly_do: direct.lyDo } : {}),
      };
    }

    if (truthMap.noiBo.valuesFold.includes(noiFold)) {
      const trangThaiDon = clean(xuLy?.trangThaiDon);
      const trangThaiFold = fold(trangThaiDon);
      const trangThaiThuLy = clean(xuLy?.trangThaiThuLyDon);
      const thuLyFold = fold(trangThaiThuLy);
      const chuaChot = truthMap.noiBo.trangThaiChuaChotFold ?? ['cho duyet thu ly'];
      if (chuaChot.includes(thuLyFold) || chuaChot.includes(trangThaiFold)) {
        return {
          nhan: 'chua_xu_ly',
          chi_tiet: trangThaiThuLy || trangThaiDon || 'Chờ duyệt thụ lý',
          ly_do: 'Chờ duyệt thụ lý (chưa cấp số, chờ Trưởng/Phó phòng duyệt; loại trừ tạm vì kết quả chưa chốt).',
        };
      }

      const idDonTrung = clean(don?.banAn?.idDonTrung ?? don?.khieuNai?.idDonTrung);
      if (idDonTrung) {
        const row = (record?.lienQuan?.don ?? []).find((d) => clean(d?.rowKey) === idDonTrung);
        const chi_tiet = row
          ? (clean(row.ketQuaGiaiQuyetTomTat) ? 'co_ket_qua' : 'chua_co_ket_qua')
          : 'khong_ro_ket_qua';
        return { nhan: 'trung', chi_tiet };
      }

      if (truthMap.noiBo.trangThaiKhongDuDieuKienFold.includes(trangThaiFold)) {
        return { nhan: 'chua_du_dieu_kien', chi_tiet: trangThaiDon || null };
      }

      if (truthMap.noiBo.trangThaiThuLyDonTrungCoKetQuaFold.includes(thuLyFold)) {
        return { nhan: 'trung', chi_tiet: 'co_ket_qua' };
      }
      if (
        truthMap.noiBo.trangThaiDuDieuKienFold.includes(trangThaiFold) &&
        truthMap.noiBo.trangThaiThuLyMoiFold.includes(thuLyFold)
      ) {
        return { nhan: 'thu_ly_moi', chi_tiet: null };
      }

      if (truthMap.noiBo.trangThaiDaThuLyFold.includes(thuLyFold)) {
        return {
          nhan: 'khac',
          chi_tiet: null,
          ly_do: 'Nội bộ trạng thái "Đã thụ lý" nhưng không có idDonTrung (không phải thụ lý mới ban đầu).',
        };
      }

      return {
        nhan: 'chua_phan_loai',
        chi_tiet: noiChuyenDen,
        ly_do: `Nội bộ nhưng trạng thái chưa có trong bảng ánh xạ: trangThaiDon="${trangThaiDon || 'rỗng'}", trangThaiThuLyDon="${trangThaiThuLy || 'rỗng'}".`,
      };
    }

    if (tomTatMatch) {
      return {
        nhan: tomTatMatch.nhan,
        chi_tiet: tomTatMatch.chiTiet ?? null,
        ...(tomTatMatch.lyDo ? { ly_do: tomTatMatch.lyDo } : {}),
      };
    }

    return {
      nhan: 'chua_phan_loai',
      chi_tiet: noiChuyenDen,
      ly_do: `Nơi chuyển đến chưa có trong bảng ánh xạ: ${noiChuyenDen}`,
    };
  }

  if (tomTatMatch) {
    return {
      nhan: tomTatMatch.nhan,
      chi_tiet: tomTatMatch.chiTiet ?? null,
      ...(tomTatMatch.lyDo ? { ly_do: tomTatMatch.lyDo } : {}),
    };
  }

  if (don?.thanhTienTrinh?.daXuLy) {
    return {
      nhan: 'chua_phan_loai',
      chi_tiet: tomTat || null,
      ly_do: 'Thanh tiến trình báo đã xử lý nhưng thiếu nơi chuyển đến.',
    };
  }
  return { nhan: 'chua_xu_ly', chi_tiet: null };
}
