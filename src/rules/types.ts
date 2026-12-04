export interface NgayInfo {
  iso?: string | null;
  raw?: string | null;
}

export interface NguoiDungDonRecord {
  coQuan?: string | null;
  cacOCoGiaTri?: string[] | null;
  tuCach?: string | null;
  loaiDoiTuong?: string | null;
  hoTenGoc?: string | null;
  hoTenChuanHoa?: string | null;
  khoaSoSanh?: string | null;
  daiDienUyQuyenCho?: string | null;
  chuThich?: string | null;
  namSinhTrongTen?: string | null;
  gioiTinh?: string | null;
  coNamSinh?: boolean;
  coCccd?: boolean;
  coSoDienThoai?: boolean;
  nguon?: string | null;
}

export interface LienQuanDonRecord {
  rowKey?: string | null;
  urlChiTiet?: string | null;
  nguoiDungDon?: {
    goc?: string | null;
    hoTenChuanHoa?: string | null;
    khoaSoSanh?: string | null;
    daiDienUyQuyenCho?: string | null;
  } | null;
  diaChi?: string | null;
  soHieu?: string | null;
  ngayNhan?: NgayInfo | null;
  ngayTrenDon?: NgayInfo | null;
  baQd?: { so?: string | null; ngay?: NgayInfo | null; toaAn?: string | null } | null;
  thuTucGiaiQuyet?: string | null;
  thamPhan?: string | null;
  chuyenDen?: { trangThai?: string | null; nguyenVan?: string | null } | null;
  ngayChuyen?: NgayInfo | null;
  ghiChu?: string | null;
  ketQuaGiaiQuyetTomTat?: string | null;
  daTraLai?: boolean;
  lyDoTraLai?: string | null;
  chuaPhanTich?: string[];
  nguoiNhap?: string | null;
  tag?: string | null;
  soThuLy?: string | null;
  ngayThuLy?: NgayInfo | null;
  soVanBanDon?: number;
  thaoTac?: {
    nutHienCo?: string[];
    dangDuocChonLamTrung?: boolean;
    maDonTrung?: string | null;
  } | null;
}

export interface LienQuanKetQuaRecord {
  rowKey?: string | null;
  deNghiXemXet?: boolean;
  loaiKetQua?: string | null;
  nguoiDungDon?: {
    goc?: string | null;
    hoTenChuanHoa?: string | null;
    khoaSoSanh?: string | null;
    daiDienUyQuyenCho?: string | null;
  } | null;
  soVanBan?: string | null;
  ngayKetQua?: NgayInfo | null;
  toaAn?: string | null;
}

export interface LienQuanBanAnRecord {
  stt?: string | null;
  deNghiXemXet?: boolean;
  vuAn?: string | null;
  loaiBaQd?: string | null;
  giaiDoan?: string | null;
  soBanAn?: string | null;
  ngayBanAn?: NgayInfo | null;
  toaRaBanAn?: string | null;
  trangThaiBanAn?: string | null;
}

export interface BanScanInfo {
  coKhungXem: boolean;
  soPhanTu: number;
  coThongBaoKhongTaiDuoc: boolean;
}

export interface CaRecord {
  meta?: {
    docLuc?: string | null;
    runId?: string | null;
    flowId?: string | null;
    url?: string | null;
    phienBanBoDoc?: string | null;
  } | null;
  don?: {
    loaiForm?: 'gdt_tt' | 'khieu_nai_to_cao' | string | null;
    urlDonId?: string | null;
    tieuDe?: {
      loaiHinhDon?: string | null;
      maDon?: string | null;
      nguoiDungDonTieuDe?: string | null;
    } | null;
    thanhTienTrinh?: {
      tomTatKetQuaDaLuu?: string | null;
      daXuLy?: boolean;
      buocXong?: boolean | null;
    } | null;
    /** Trang "CV chuyển đơn": loại đơn được chuyển + bảng "Danh sách công văn". */
    /** Kết quả LLM cục bộ đã kiểm chứng (bước llm_doc_don). */
    llm?: {
      thu_tuc?: 'giam_doc_tham' | 'tai_tham' | 'ca_hai' | 'khong_ro';
      gui_vien_kiem_sat?: boolean | null;
      ban_an_de_nghi?: { so?: string | null; ngay_iso?: string | null; cap?: string } | null;
    } | null;
    congVanChuyen?: {
      loaiDonChuyen?: string | null;
      danhSach?: Array<{ soCongVan?: string | null; ngayCongVan?: NgayInfo | null; donViGui?: string | null; trichYeu?: string | null }>;
      soDonThuLyKem?: number;
    } | null;
    thongTinChung?: {
      hinhThucNhan?: string | null;
      soHieuDon?: string | null;
      ngayTiepNhan?: NgayInfo | null;
      ngayLamDon?: NgayInfo | null;
      maBiThu?: string | null;
      ngayTheoDauBuuDien?: NgayInfo | null;
      nguoiGuiDon?: string | null;
      hinhThucDon?: string | null;
      thuTucGiaiQuyet?: string | null;
    } | null;
    noiDung?: {
      doDai?: number;
      co?: boolean;
      hashSha256?: string | null;
      text?: string | null;
    } | null;
    nguoiDungDon?: NguoiDungDonRecord[] | null;
    nguoiLienQuanIds?: string[] | null;
    xuLy?: {
      noiChuyenDen?: string | null;
      donViChuyenDenToaKhac?: string | null;
      donViChuyenDenNoiBo?: string | null;
      trangThaiDon?: string | null;
      trangThaiThuLyDon?: string | null;
      lyDoTraLaiDon?: string | null;
      isXinHoanThiHanhAn?: boolean | null;
      coNoiDungToCao?: boolean | null;
      yKienChiDao?: string | null;
    } | null;
    banAn?: {
      loaiQdBa?: string | null;
      loaiAn?: string | null;
      soBanAnQd?: string | null;
      ngayBanAnQd?: NgayInfo | null;
      toaXetXu?: string | null;
      capXetXu?: string | null;
      coThoiHanKN?: { value?: string | null; label?: string | null; heThongGoiYRaw?: string | null } | null;
      hanKhangNghiHienThi?: string | null;
      idDonTrung?: string | null;
      thongTinDonTrung?: string | null;
    } | null;
    khieuNai?: {
      loaiBaQd?: string | null;
      loaiAn?: string | null;
      loaiDonKNTC?: { value?: string | null; label?: string | null } | null;
      lanGiaiQuyetKhieuNai?: { value?: string | null; label?: string | null } | null;
      soQuyetDinh?: string | null;
      ngayQuyetDinh?: NgayInfo | null;
      toaRaQuyetDinh?: string | null;
      idDonTrung?: string | null;
      thongTinDonTrung?: string | null;
    } | null;
    banScan?: BanScanInfo | null;
    canhBao?: string[] | null;
  } | null;
  lienQuan?: {
    banAn?: LienQuanBanAnRecord[] | null;
    ketQuaGiaiQuyet?: LienQuanKetQuaRecord[] | null;
    don?: LienQuanDonRecord[] | null;
  } | null;
  canhBao?: string[] | null;
}

export type ThuTucChuan = 'giam_doc_tham' | 'tai_tham' | 'chua_xac_dinh' | 'ket_hop' | 'khac';
export type CapXetXuChuan = 'phuc_tham' | 'so_tham' | 'giam_doc_tham' | 'khac';

export interface DonLienQuanThuLyMoiFact {
  row_key: string | null;
  ma_don: string | null;
  tag: string;
  thu_tuc: ThuTucChuan | null;
  khoa_nguoi: string[];
  co_ket_qua: boolean;
  nguoi_nhap: string | null;
  ngay_nhan: string | null;
}

export interface DonLienQuanDaTraLaiFact {
  row_key: string | null;
  ma_don: string | null;
  tag: string | null;
  da_tra_lai: boolean;
  ly_do_tra_lai: string | null;
  thu_tuc: ThuTucChuan | null;
  khoa_nguoi: string[];
  nguoi_nhap: string | null;
  ngay_nhan: string | null;
}

export interface TrungFact {
  day_du: boolean;
  mot_phan: boolean;
  nguoi_chua_phu: string[];
  don_trung_ma: string | null;
  loai: 'co_ket_qua' | 'chua_co_ket_qua' | null;
}

export interface KhoangThoiGianFact {
  nam: number;
  thang: number;
  ngay: number;
  mo_ta: string;
}

export type CanhBaoHoiCode =
  | 'loai_don_chua_ho_tro'
  | 'thu_tuc_chua_xac_dinh'
  | 'thu_tuc_ket_hop'
  | 'thieu_ban_an'
  | 'ngay_hieu_luc_chua_ro'
  | 'nguoi_thieu_ten'
  | 'cung_ban_an_khac_nguoi'
  | 'ngay_gui_khong_chac_chan'
  | 'don_co_canh_bao_doc'
  | 'co_uy_quyen'
  | 'nguoi_gui_la_to_chuc'
  | 'nguoi_dung_don_khong_doc_duoc'
  | 'noi_dung_chua_co_text'
  | 'don_he_cu'
  | 'chua_ro_ban_scan'
  | 'nhieu_toa_so_tham'
  | 'khong_suy_ra_toa_tinh'
  | 'so_tham_toa_tinh'
  | 'bo_sung_ho_so_can_xem'
  | 'chua_biet_toa_nhan'
  | 'can_xem_scan'
  | 'thieu_cccd_ca_nhan'
  | 'co_don_lien_quan_cung_nguoi_cung_ban_an'
  | 'thu_tuc_vision_doan'
  | 'llm_ban_an_khac_form'
  | 'cong_van_chuyen_moc_ngay';

export interface Facts {
  loai_form: 'gdt_tt' | 'khieu_nai_to_cao' | null;
  co_ban_scan: boolean | null;
  thu_tuc: ThuTucChuan | null;
  /** true: ô Thủ tục trống, Vision tạm coi là Giám đốc thẩm (tham số thuTucDoanKhiTrong) – cần Phong xác nhận khi duyệt. */
  thu_tuc_vision_doan: boolean;
  /** Kết quả LLM cục bộ đã kiểm chứng (null = không chạy LLM). Chỉ là dữ kiện tham khảo. */
  llm_thu_tuc: 'giam_doc_tham' | 'tai_tham' | 'ca_hai' | 'khong_ro' | null;
  llm_ban_an_so: string | null;
  /** LLM thấy đơn đề nghị xem xét bản án khác bản án đang điền ở form. */
  llm_ban_an_khac_form: boolean;
  /** Đơn kèm công văn chuyển (trang "CV chuyển đơn"). */
  la_cong_van_chuyen: boolean;
  co_quan_chuyen: string | null;
  ngay_cong_van: string | null;
  cap_xet_xu: CapXetXuChuan | null;
  co_ban_an: boolean;
  toa_so_tham: string | null;
  la_toa_cap_duoi: boolean | null;
  toa_cap_tren: string | null;
  nguoi: string[];
  nguoi_thieu_ten: boolean;
  /** Khung nhập thiếu CCCD; chỉ là thông tin, chưa xác nhận từ bản scan. */
  thieu_cccd_ca_nhan: boolean;
  /** Chỉ true khi bước đọc scan/LLM xác nhận thiếu CCCD (T sau). */
  thieu_cccd_xac_nhan: boolean;
  nguoi_dung_don_khong_doc_duoc: boolean;
  co_uy_quyen: boolean;
  nguoi_gui_la_to_chuc: boolean;
  noi_dung_loai: string[] | null;
  noi_dung_gui_vks: boolean | null;
  ngay_hieu_luc: string | null;
  ngay_gui: string | null;
  co_ngay_gui_chac_chan: boolean;
  so_nam_tu_hieu_luc_den_gui: KhoangThoiGianFact | null;
  trong_han_1_nam: boolean | null;
  qua_1_nam_trong_3_nam: boolean | null;
  qua_3_nam: boolean | null;
  qua_5_nam: boolean | null;
  don_lien_quan_thu_ly_moi: DonLienQuanThuLyMoiFact[];
  /** Các đếm chỉ trong tập đơn thụ lý mới cùng người và cùng bản án với đơn hiện tại. */
  don_lien_quan_thu_ly_moi_cung_nguoi_cung_ban_an: number;
  don_lien_quan_thu_ly_moi_cung_tai_tham: number;
  don_lien_quan_thu_ly_moi_gdt_co_ket_qua: number;
  don_lien_quan_thu_ly_moi_gdt_chua_ket_qua: number;
  don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_gdt: boolean;
  don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_co_ket_qua: boolean;
  don_lien_quan_thu_ly_moi_cung_nguoi_ban_an_toan_chua_ket_qua: boolean;
  don_lien_quan_da_tra_lai: DonLienQuanDaTraLaiFact[];
  co_don_lien_quan_da_tra_lai: boolean;
  trung_don_da_tra_lai: boolean;
  co_don_lien_quan_cung_nguoi_cung_ban_an: boolean;
  trung: TrungFact;
  cung_ban_an_khac_nguoi: boolean;
  da_tung_nop_trong_nam_dau: boolean;
  ket_qua_vks_dang_giai_quyet: boolean;
  canh_bao_hoi: CanhBaoHoiCode[];
  canh_bao_du_lieu: string[];
}

export type RuleOp = 'eq' | 'ne' | 'in' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists';

export type WhenCondition =
  | { path: string; op: RuleOp; value?: unknown }
  | { all: WhenCondition[] }
  | { any: WhenCondition[] }
  | { not: WhenCondition };

export type HuongXuLy = 'trung' | 'thu_ly_moi' | 'tra_lai' | 'chua_du_dieu_kien' | 'chuyen_ngoai' | 'can_hoi';

export interface Rule {
  id: string;
  huong: HuongXuLy;
  chi_tiet?: string | { path: string };
  noi_nhan?: string | null | { path: string };
  bo_qua_co?: CanhBaoHoiCode[];
  /** Các cờ cần hỏi chỉ chặn riêng luật này, dù điều kiện `when` đã khớp. */
  chan_boi?: CanhBaoHoiCode[];
  mo_ta: string;
  when: WhenCondition;
  nguoi_can_nhap?: string[] | { path: string };
  bangChung: string[];
  trang_thai: 'nhap' | 'da_duyet';
  duyet_boi?: string;
  duyet_ngay?: string;
}

export interface Params {
  phienBan: string;
  thoiHan: {
    namDeNghi: number;
    namKhangNghi: number;
    namKhangNghiGiaHan: number;
    xacNhanBoi?: string;
    ghiChu?: string;
  };
  thuTucKhongThoiHan: {
    giaTri: string[];
    xacNhanBoi?: string;
    ghiChu?: string;
  };
  /** Ô Thủ tục trống → tạm coi là Giám đốc thẩm, trừ khi nội dung đơn chứa một trong các dấu hiệu tái thẩm (giaTri). bat=false để tắt. */
  thuTucDoanKhiTrong?: {
    giaTri: string[];
    bat?: boolean;
    xacNhanBoi?: string;
    ghiChu?: string;
  };
  donViTheoLoaiAn: {
    xacNhanBoi?: string;
    ghiChu?: string;
    muc: Record<string, string>;
  };
  tagThuLyMoi: {
    giaTri: string[];
    xacNhanBoi?: string;
    ghiChu?: string;
  };
  bieuThucNoiDungGuiVks?: {
    giaTri: string[];
    xacNhanBoi?: string;
    ghiChu?: string;
  };
}

export interface FactsTomTat {
  loai_form: Facts['loai_form'];
  co_ban_scan: boolean | null;
  thu_tuc: Facts['thu_tuc'];
  thu_tuc_vision_doan: boolean;
  la_cong_van_chuyen: boolean;
  co_quan_chuyen: string | null;
  llm_thu_tuc: Facts['llm_thu_tuc'];
  llm_ban_an_so: string | null;
  cap_xet_xu: Facts['cap_xet_xu'];
  co_ban_an: boolean;
  toa_so_tham: string | null;
  la_toa_cap_duoi: boolean | null;
  toa_cap_tren: string | null;
  so_nguoi: number;
  nguoi_nhan_dang: string[];
  nguoi_thieu_ten: boolean;
  thieu_cccd_ca_nhan: boolean;
  thieu_cccd_xac_nhan: boolean;
  nguoi_dung_don_khong_doc_duoc: boolean;
  co_uy_quyen: boolean;
  nguoi_gui_la_to_chuc: boolean;
  noi_dung_loai: string[] | null;
  noi_dung_gui_vks: boolean | null;
  ngay_hieu_luc: string | null;
  ngay_gui: string | null;
  co_ngay_gui_chac_chan: boolean;
  so_nam_tu_hieu_luc_den_gui: KhoangThoiGianFact | null;
  trong_han_1_nam: boolean | null;
  qua_1_nam_trong_3_nam: boolean | null;
  qua_3_nam: boolean | null;
  qua_5_nam: boolean | null;
  so_don_lien_quan_thu_ly_moi: number;
  so_don_lien_quan_thu_ly_moi_cung_nguoi_cung_ban_an: number;
  so_don_lien_quan_thu_ly_moi_cung_tai_tham: number;
  so_don_lien_quan_thu_ly_moi_gdt_co_ket_qua: number;
  so_don_lien_quan_thu_ly_moi_gdt_chua_ket_qua: number;
  so_don_lien_quan_da_tra_lai?: number;
  trung_don_da_tra_lai?: boolean;
  co_don_lien_quan_cung_nguoi_cung_ban_an: boolean;
  trung: {
    day_du: boolean;
    mot_phan: boolean;
    so_nguoi_chua_phu: number;
    don_trung_ma: string | null;
    loai: TrungFact['loai'];
  };
  cung_ban_an_khac_nguoi: boolean;
  da_tung_nop_trong_nam_dau: boolean;
  ket_qua_vks_dang_giai_quyet: boolean;
}

export interface Suggestion {
  huong: HuongXuLy;
  chi_tiet?: string;
  noi_nhan?: string | null;
  nguoi_can_nhap?: string[];
  ly_do: string[];
  luat_khop: string[];
  canh_bao_hoi: CanhBaoHoiCode[];
  facts_tom_tat: FactsTomTat;
  phien_ban_luat: string;
}

export interface SuggestionSummaryItem {
  huong: HuongXuLy;
  chi_tiet?: string;
  noi_nhan?: string | null;
  nguoi_can_nhap?: string[];
  ly_do: string[];
  luat_khop: string[];
  canh_bao_hoi: CanhBaoHoiCode[];
}

export interface ToaCapTrenConfig {
  phienBan: string;
  ghiChu?: string;
  thanh_pho_truc_thuoc_tw: {
    xacNhanBoi?: string;
    ghiChu?: string;
    giaTri: string[];
  };
  bang: Record<string, string>;
}

export interface TuKhoaNoiDungConfig {
  phienBan: string;
  ghiChu?: string;
  loai: Record<string, string[]>;
}

export interface SuggestionHistoryEntry {
  luc: string;
  runId: string;
  huong: HuongXuLy;
  chi_tiet: string | null;
  luat_khop: string[];
}

export interface SuggestionFile {
  urlDonId: string;
  maDon: string | null;
  tab: string | null;
  goi_y: SuggestionSummaryItem;
  goi_y_ca_luat_nhap: SuggestionSummaryItem;
  facts_tom_tat: FactsTomTat;
  phien_ban_luat: string;
  lich_su: SuggestionHistoryEntry[];
}

export type ThucTeNhan =
  | 'luu_theo_doi'
  | 'tra_lai'
  | 'chuyen_ngoai'
  | 'trung'
  | 'chua_du_dieu_kien'
  | 'thu_ly_moi'
  | 'khac'
  | 'chua_phan_loai'
  | 'chua_xu_ly'
  | 'loai_tru'
  | 'di_san_he_cu';

export interface NhanXacNhanEntry {
  nhan: Exclude<ThucTeNhan, 'khac' | 'chua_phan_loai' | 'chua_xu_ly'>;
  ly_do: string;
  chi_tiet?: string | null;
}

export interface TruthTomTatRule {
  id: string;
  prefixFold: string;
  nhan: ThucTeNhan;
  chiTiet?: string;
  lyDo?: string;
}

export interface TruthNoiChuyenRule {
  id: string;
  valuesFold: string[];
  nhan: ThucTeNhan;
  chiTiet?: string;
  chiTietTu?: 'lyDoTraLaiDon';
  lyDo?: string;
}

export interface TruthMapConfig {
  phienBan: string;
  ghiChu?: string;
  theoTomTatKetQua: TruthTomTatRule[];
  theoNoiChuyenDen: TruthNoiChuyenRule[];
  noiBo: {
    valuesFold: string[];
    trangThaiKhongDuDieuKienFold: string[];
    trangThaiDuDieuKienFold: string[];
    trangThaiThuLyMoiFold: string[];
    trangThaiDaThuLyFold: string[];
    trangThaiThuLyDonTrungCoKetQuaFold: string[];
    trangThaiChuaChotFold?: string[];
  };
}

export interface ThucTeKetQua {
  nhan: ThucTeNhan;
  chi_tiet: string | null;
  ly_do?: string;
  xac_nhan_boi_phong?: boolean;
}
