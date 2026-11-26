import type { CaRecord, NhanXacNhanEntry, ThucTeKetQua } from './types';

const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

const clean = (s: string | null | undefined): string => (s ?? '').trim();

/** Suy ra nhãn "đáp án thật" từ dữ liệu đã lưu trên e-QLTA (có ưu tiên bảng ghi đè do Phong xác nhận). */
export function thucTe(
  record: CaRecord,
  nhanXacNhanMap: Record<string, NhanXacNhanEntry> = {},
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

  if (!noiChuyenDen) {
    if (don?.thanhTienTrinh?.daXuLy) {
      return { nhan: 'khac', chi_tiet: null, ly_do: 'Thanh tiến trình báo đã xử lý nhưng thiếu nơi chuyển đến.' };
    }
    return { nhan: 'chua_xu_ly', chi_tiet: null };
  }

  const noiFold = fold(noiChuyenDen);

  if (noiFold === 'luu theo doi') {
    return { nhan: 'luu_theo_doi', chi_tiet: null };
  }

  if (noiFold === 'tra lai don') {
    return { nhan: 'tra_lai', chi_tiet: clean(xuLy?.lyDoTraLaiDon) || null };
  }

  if (noiFold === 'toa khac') {
    return { nhan: 'chuyen_ngoai', chi_tiet: 'toa_khac' };
  }

  if (noiFold === 'ngoai toa an') {
    return { nhan: 'chuyen_ngoai', chi_tiet: 'ngoai_toa_an' };
  }

  if (noiFold === 'noi bo') {
    const idDonTrung = clean(don?.banAn?.idDonTrung ?? don?.khieuNai?.idDonTrung);
    if (idDonTrung) {
      const row = (record?.lienQuan?.don ?? []).find((d) => clean(d?.rowKey) === idDonTrung);
      const chi_tiet = row
        ? (clean(row.ketQuaGiaiQuyetTomTat) ? 'co_ket_qua' : 'chua_co_ket_qua')
        : 'khong_ro_ket_qua';
      return { nhan: 'trung', chi_tiet };
    }

    const trangThaiDon = clean(xuLy?.trangThaiDon);
    const trangThaiFold = fold(trangThaiDon);
    if (trangThaiFold === 'don khong du dieu kien' || trangThaiFold === 'don chua du dieu kien') {
      return { nhan: 'chua_du_dieu_kien', chi_tiet: trangThaiDon || null };
    }

    const trangThaiThuLy = clean(xuLy?.trangThaiThuLyDon);
    const thuLyFold = fold(trangThaiThuLy);
    if (trangThaiFold === 'don du dieu kien' && thuLyFold === 'thu ly moi') {
      return { nhan: 'thu_ly_moi', chi_tiet: null };
    }

    if (thuLyFold === 'da thu ly') {
      return {
        nhan: 'khac',
        chi_tiet: null,
        ly_do: 'Nội bộ trạng thái "Đã thụ lý" nhưng không có idDonTrung (không phải thụ lý mới ban đầu).',
      };
    }

    return {
      nhan: 'khac',
      chi_tiet: null,
      ly_do: `Nội bộ nhưng trạng thái chưa thuộc nhóm chuẩn: trangThaiDon="${trangThaiDon || 'rỗng'}", trangThaiThuLyDon="${trangThaiThuLy || 'rỗng'}".`,
    };
  }

  return { nhan: 'khac', chi_tiet: noiChuyenDen, ly_do: `Nơi chuyển đến: ${noiChuyenDen}` };
}
