import type { StepFn } from '../engine/types';
import { collect_rows } from './collect';
import { login } from './login';
import { branch, dat_so_dong, fail, foreach, goto_list, log_message, open_menu, select_tab, set_var, wait } from './navigation';
import { snapshot } from './snapshot';
import { open_don, open_don_url, back_to_list } from './don';
import { read_don } from './don_read';
import { llm_doc_don } from './llm';
import { dien_form } from './dien_form';
import { bao_cao_luot_luu_tam, loc_da_luu_tam, luu_an_toan, nhap_lieu_bu } from './luu_tam';
import { read_related } from './don_related';
import { luu_hinh_scan } from './scan';
import { ocr_lai, tai_pdf_don, xoa_pdf_don } from './ocr';
import { gui_don_telegram, cho_quyet_dinh } from './don_telegram';
import { liet_ke_ca_da_luu, luu_ho_so } from './don_save';
import { bao_cao_goi_y, goi_y_don } from './don_suggest';
import { read_tab_count, telegram_report } from './telegram';

/** Danh sách hành động có thể dùng trong quy trình. Thêm hành động mới = thêm vào đây. */
export const actions: Record<string, StepFn> = {
  login,
  open_menu,
  goto_list,
  select_tab,
  dat_so_dong,
  collect_rows,
  read_tab_count,
  telegram_report,
  branch,
  log: log_message,
  set_var,
  wait,
  snapshot,
  fail,
  foreach,
  open_don,
  open_don_url,
  back_to_list,
  read_don,
  llm_doc_don,
  dien_form,
  nhap_lieu_bu,
  luu_an_toan,
  bao_cao_luot_luu_tam,
  loc_da_luu_tam,
  read_related,
  luu_hinh_scan,
  tai_pdf_don,
  xoa_pdf_don,
  ocr_lai,
  gui_don_telegram,
  cho_quyet_dinh,
  liet_ke_ca_da_luu,
  luu_ho_so,
  goi_y_don,
  bao_cao_goi_y,
};

/** Tất cả action hiện có chỉ đọc; action ghi bắt buộc phải khai báo rõ khi được bổ sung ở TASK sau. */
export const actionEffects: Record<string, 'read' | 'write'> = Object.fromEntries(Object.keys(actions).map((k) => [k, 'read']));

actionEffects.dien_form = 'write'; // chọn giá trị trong form (chưa lưu) → không thử lại mù quáng
actionEffects.nhap_lieu_bu = 'write'; // điền ô bắt buộc còn trống (chưa lưu)
actionEffects.luu_an_toan = 'write'; // bấm "Lưu thông tin" khi khối Xử lý đơn đúng bộ an toàn
actionEffects.ocr_lai = 'write'; // làm thay đổi form trên hệ thật → không thử lại mù quáng khi gặp thông báo lỗi

/**
 * Các hành động "dựng ngữ cảnh trang" (mở trang, chọn tab…). Khi hết phiên và phải đăng nhập lại,
 * engine sẽ chạy lại chúng theo thứ tự để đưa trình duyệt về đúng chỗ đang làm dở, rồi mới thử lại bước lỗi.
 */
export const statefulActions = new Set(['open_menu', 'goto_list', 'select_tab', 'dat_so_dong', 'open_don', 'open_don_url']);

export const actionDocs: Record<string, { title: string; params: string; outcomes: string }> = {
  login: {
    title: 'Đăng nhập (tự bỏ qua nếu đã đăng nhập). Cũng là bước được dùng để tự đăng nhập lại khi hết phiên.',
    params: '{ "force": false }',
    outcomes: 'ok · bad_credentials · login_locked · no_credentials · error',
  },
  open_menu: {
    title: 'Mở trang bằng cách bấm menu bên trái, tự mở từng cấp cha-con cho tới khi thấy mục cần bấm (cách người dùng thật làm).',
    params: '{ "route": "quan-ly-don/danh-sach-don", "path": ["Đơn - HCTP","Tiếp nhận & thụ lý","Quản lý đơn","Đơn đề nghị GĐT/TT"], "wait": "table|none" }  (path tùy chọn)',
    outcomes: 'ok · error (menu_not_found, list_not_found)',
  },
  goto_list: {
    title: 'Gõ thẳng địa chỉ trang danh sách (dự phòng; có thể bị hệ thống bắt đăng nhập lại – nên dùng open_menu).',
    params: '{ "path": "quan-ly-don/danh-sach-don" }  (tùy chọn, mặc định lấy ở Cài đặt)',
    outcomes: 'ok · error',
  },
  select_tab: {
    title: 'Chọn tab ở đầu trang danh sách, và (tùy chọn) bộ lọc con bên trong tab.',
    params: '{ "tab": "cho-xu-ly", "filter": "TAT_CA" }  (tab: tong-so | don-cua-toi | cho-xu-ly | dang-xu-ly | da-xu-ly; filter: TAT_CA | CHO_XU_LY | LANH_DAO_TRA_LAI)',
    outcomes: 'ok · error',
  },
  dat_so_dong: {
    title: 'Đổi số dòng/trang trên bảng danh sách (chỉ thay đổi hiển thị).',
    params: '{ "soDong": 500, "thuCacSo": [1000, 500, 100, 50] }',
    outcomes: 'ok',
  },
  collect_rows: {
    title: 'Duyệt hết các trang, đọc thông tin từng đơn (chỉ đọc). Ghi biến rows, rowCount, counters.',
    params: '{ "maxPages": 50 }',
    outcomes: 'ok · error',
  },
  branch: {
    title: 'Rẽ nhánh theo điều kiện trên biến (không sửa gì).',
    params: '{ "conditions": [ { "when": { "path": "rowCount", "op": ">", "value": 0 }, "outcome": "co_don" } ], "else": "khong_co" }',
    outcomes: 'tên outcome bạn đặt, hoặc giá trị "else"',
  },
  log: {
    title: 'Ghi một dòng vào nhật ký. Dùng {{ten_bien}} để chèn giá trị biến.',
    params: '{ "message": "Có {{rowCount}} đơn", "level": "info|warn|error" }',
    outcomes: 'ok',
  },
  set_var: { title: 'Gán biến.', params: '{ "name": "x", "value": 1 }', outcomes: 'ok' },
  wait: { title: 'Chờ một lúc.', params: '{ "ms": 1000 }', outcomes: 'ok' },
  snapshot: { title: 'Chụp ảnh và DOM hiện tại (chỉ lưu cục bộ; bỏ qua nếu Snapshot tắt).', params: '{ "label": "ten-moc" }', outcomes: 'ok' },
  fail: { title: 'Dừng quy trình với lỗi công việc có chủ đích.', params: '{ "code": "list_unverified", "message": "..." }', outcomes: 'error' },
  foreach: { title: 'Lặp tuần tự các step con. Outcome khác ok dừng item: unsupported_form = bỏ qua không tính ngắt mạch; not_found/error = skipped_error và tính ngắt mạch. Không hỗ trợ next nội bộ.', params: '{ "over":"rows", "as":"don", "steps":["step_con"], "max":50, "keyOf":"rowKey" }', outcomes: 'ok · needs_human' },
  open_don: { title: 'Mở đúng đơn bằng nút Sửa đơn (chỉ đọc).', params: '{ "rowKey":"uuid" } hoặc { "index":0 } hoặc { "maDon":"100" }', outcomes: 'ok · not_found · error' },
  open_don_url: { title: 'Mở thẳng trang chi tiết đơn theo UUID (chỉ đọc, không qua danh sách).', params: '{ "rowKey":"uuid" }', outcomes: 'ok · error' },
  nhap_lieu_bu: { title: 'GHI TRÊN FORM (mặc định chặn, cần choPhepDienForm): điền các ô BẮT BUỘC còn trống có căn cứ chắc chắn — giới tính (CCCD / "ông, bà" trên đơn), Tỉnh & Phường/Xã (chữ OCR đã đọc / địa chỉ trên đơn, khớp đúng một mục), thủ tục GĐT khi đã đoán; không chắc thì hỏi Telegram 1 chạm. Không lưu.', params: '{ "hoiTelegram": true }', outcomes: 'ok' },
  luu_an_toan: { title: 'BẤM "LƯU THÔNG TIN" (mặc định chặn, cần choPhepLuuTam): đặt khối Xử lý đơn = Nội bộ · Phòng Tiếp công dân… · Đơn đủ điều kiện · Thụ lý "Không", đọc lại đúng mới bấm; e-QLTA báo lỗi nhập thì tự sửa (SĐT, ô trống, LLM kiểm chứng) và lưu lại (tối đa soLanToiDa). Không rõ kết quả → dừng cả lượt.', params: '{ "soLanToiDa": 3, "baoTelegram": true, "hoiTelegram": true }', outcomes: 'ok · needs_human' },
  bao_cao_luot_luu_tam: { title: 'Gửi Telegram danh sách kết quả cả lượt lưu tạm (đã lưu / anh tự lưu / bỏ qua vì chưa trả lời / chưa lưu / không làm được) theo data/luu-tam.jsonl của lượt này.', params: '{}', outcomes: 'ok' },
  loc_da_luu_tam: { title: 'Bỏ khỏi danh sách các đơn Vision đã xử lý ở lượt trước (data/luu-tam.jsonl): đã lưu tạm hoặc không lưu được. thuLaiDonLoi=true: chỉ bỏ đơn đã lưu. chiDon: chỉ giữ các đơn có rowKey/số hiệu trong danh sách.', params: '{ "over": "rows", "thuLaiDonLoi": false, "chiDon": [] }', outcomes: 'ok' },
  dien_form: { title: 'GHI TRÊN FORM (mutates:true, mặc định chặn): điền sẵn các ô Vision có căn cứ theo hướng xử lý (thủ tục GĐT khi trống và đã đoán; thụ lý mới: Nội bộ · đơn vị theo loại án · Đơn đủ điều kiện · Thụ lý mới). Chỉ chọn giá trị trong ô chọn, KHÔNG bấm Lưu. Cần Cài đặt choPhepDienForm = bật.', params: '{ "huong": "thu_ly_moi" (mặc định: hướng bộ luật đề xuất) }', outcomes: 'ok · bi_chan' },
  llm_doc_don: { title: 'LLM CỤC BỘ (Ollama trên máy này) đọc nội dung đơn → dữ kiện tham khảo (thủ tục, bản án đề nghị), đã kiểm chứng với văn bản gốc; gắn vào don.llm. Tắt/lỗi → bỏ qua, không chặn. Bật ở Cài đặt (llmBat).', params: '{}', outcomes: 'ok' },
  read_don: { title: 'Đọc trang sửa đơn đang mở thành dữ liệu có cấu trúc (chỉ đọc).', params: '{}', outcomes: 'ok · unsupported_form · error' },
  read_related: { title: 'Đọc 3 bảng liên quan: bản án, kết quả giải quyết, đơn liên quan (chỉ đọc).', params: '{}', outcomes: 'ok · error' },
  tai_pdf_don: { title: 'Bấm nút tải tệp đang xem của khung tài liệu, lưu PDF TẠM vào data/pdf-tam/<uuid>/ (thao tác ĐỌC). Dùng xoa_pdf_don sau khi phân tích.', params: '{ "tatCa":false, "maxTep":5 }', outcomes: 'ok · khong_co_khung · khong_tai_duoc · khong_co_nut_tai · error' },
  xoa_pdf_don: { title: 'Xóa PDF tạm của đơn đang xử lý để giải phóng dung lượng.', params: '{}', outcomes: 'ok' },
  cho_quyet_dinh: { title: 'Hỏi người dùng qua Telegram (Duyệt đề xuất / Tôi tự xử lý / Bỏ qua / Dừng) và CHỜ; không tự ghi lên hệ thống. Ghi quyết định vào data/quyet-dinh.jsonl.', params: '{ "choXongMs": số ms (tùy chọn) }', outcomes: 'ok' },
  gui_don_telegram: { title: 'Gửi Telegram báo cáo MỘT đơn: gợi ý + tóm tắt đơn liên quan + ảnh bảng đơn liên quan + PDF tạm (Phong tự quyết). Không bấm gì trên e-QLTA.', params: '{ "guiPdf":"luon|khi_can_hoi|khong", "chupBang":true }', outcomes: 'ok · khong_co_goi_y' },
  ocr_lai: { title: 'GHI TRÊN FORM (mutates:true, mặc định chặn): bấm "OCR lại" → "Bắt đầu OCR", chờ hệ thống điền form. Không bấm Lưu. Cần Cài đặt choPhepOcrLai = bật.', params: '{ "batBuoc": true }', outcomes: 'ok · bi_chan · khong_co_nut · error' },
  luu_hinh_scan: { title: 'Lưu cục bộ response/ảnh của khung bản scan, không bấm Tải tài liệu/OCR và không gửi dữ liệu ra ngoài.', params: '{}', outcomes: 'ok · khong_tai_duoc · error' },
  liet_ke_ca_da_luu: { title: 'Liệt kê ca trong data/cases để làm mới hoặc lưu scan (chỉ đọc).', params: '{ "thuMuc":"data/cases", "chiCaCu":true, "chiCoBanScan":false, "boQuaDaLuuScan":false, "max":60 }', outcomes: 'ok · error' },
  luu_ho_so: { title: 'Ghi hồ sơ đã đọc vào data/runs/<lượt>/don/<mã>.json (cục bộ; có thể ghi đè sổ ca và sao lưu _cu).', params: '{ "soCa":true, "ghiDe":false }', outcomes: 'ok · error' },
  goi_y_don: { title: 'Chạy bộ luật gợi ý xử lý cho đơn vừa đọc và lưu vào data/suggestions/<uuid>.json (chỉ đọc, không chứa tên/nội dung).', params: '{}', outcomes: 'ok · error' },
  bao_cao_goi_y: { title: 'Gửi MỘT tin tóm tắt các gợi ý xử lý trong lượt chạy về Telegram (không gửi họ tên/địa chỉ/nội dung).', params: '{}', outcomes: 'ok' },
  back_to_list: { title: 'Quay lại danh sách đã mở, đúng tab và trang (chỉ đọc).', params: '{}', outcomes: 'ok · error' },
  read_tab_count: { title: 'Đọc số lượng ở tab hiện tại (chỉ đọc).', params: '{ "tab": "cho-ky", "label": "Chờ ký", "varName": "count" }', outcomes: 'ok · error' },
  telegram_report: { title: 'Chụp ảnh màn hình và gửi số lượng về Telegram Bot (chỉ đọc).', params: '{ "title": "Văn bản chờ ký", "unit": "văn bản", "countVar": "count", "label": "cho-ky" }', outcomes: 'ok · error' },
};
