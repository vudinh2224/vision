# AGENTS.md — Hợp đồng làm việc cho agent lập trình dự án "Vision"
 
> Đọc toàn bộ file này TRƯỚC khi sửa code. Mọi mục ghi "ĐÃ CHỐT" là thống nhất giữa chủ dự án (Phong) và kiến trúc sư; không được tự thay đổi hay "cải tiến" nếu chưa có yêu cầu bằng văn bản. Mục ghi "CHƯA CHỐT" tuyệt đối KHÔNG tự suy diễn: hãy dừng, ghi vào báo cáo là cần quyết định.
 
## 1. Dự án là gì
Vision là công cụ cá nhân chạy trên máy Windows của Phong (thư ký tòa án, Văn phòng TANDTC), thao tác trên https://e-qlta.toaan.gov.vn/qla **như một người dùng bình thường** (đăng nhập bằng tài khoản của chính Phong, không có API). Mục tiêu dài hạn: tự đăng nhập → vào danh sách "Chờ xử lý" → mở từng đơn → xử lý theo quy tắc đã dạy → hỏi Phong (Telegram) khi gặp ca khó → tự đăng nhập lại khi hết phiên → tự xử lý tình huống bất ngờ. Có thể thêm AI chạy local sau này.
Nền tảng đã có OCR điền dữ liệu từ bản scan: Vision KHÔNG làm lại OCR.
 
## 2. Vai trò & quy trình làm việc
- Phong: chủ dự án, chạy thử trên hệ thật, gửi kết quả (nhật ký, page-info.json, ảnh chụp đã che).
- Kiến trúc sư (Claude): viết đặc tả/yêu cầu, quyết định thiết kế cùng Phong, xem code Phong gửi để rà soát.
- Agent lập trình (Codex / Antigravity): thực hiện đúng đặc tả. Không mở rộng phạm vi.
- Mỗi lần giao việc = một "TASK" có: mục tiêu, phạm vi, ngoài phạm vi, tiêu chí nghiệm thu. Chỉ làm trong TASK đó.
- Khi đặc tả mơ hồ hoặc mâu thuẫn với thực tế → DỪNG, nêu câu hỏi trong báo cáo; không tự đoán.
 
## 3. Ràng buộc bất khả xâm phạm (ĐÃ CHỐT)
1. **Chỉ đọc cho tới khi có TASK cho phép ghi.** Không bấm Lưu/Gửi/Chuyển/Trả lại/Thụ lý/Xóa trên hệ thật. Bước nào có thể thay đổi dữ liệu phải khai báo `mutates: true` và mặc định bị chặn trừ khi cài đặt bật rõ ràng.
2. **Mật khẩu**: không bao giờ in ra log/ảnh/JSON/báo cáo; lưu mã hóa (DPAPI trên Windows). Không ghi `code=` hay token trong URL SSO vào log (dùng `safeUrl`).
3. **Dữ liệu đơn là dữ liệu cá nhân của người dân**: chỉ lưu cục bộ trong `data/`, không gửi ra ngoài, không đưa vào repo (`data/` nằm trong .gitignore), không dán vào báo cáo/PR. Dữ liệu trong test phải là dữ liệu giả.
4. Không chọn selector theo class băm của Ant Design (`css-xxxx`, `rc-menu-uuid-...`). Dùng: `data-node-key`, `data-row-key`, `aria-label`, `role`, `data-menu-id` (chỉ phần đuôi route), `id` của form antd (vd `thongTinChiTietDon_*`), văn bản hiển thị khi cần.
5. Đăng nhập sai 2 lần liên tiếp → tự khóa (tránh khóa tài khoản thật). Không được làm yếu cơ chế này.
6. Giao diện điều khiển chỉ nghe `127.0.0.1`, có token, kiểm tra Host/Origin. Không mở ra mạng.
7. Không thêm phụ thuộc nặng khi chưa cần. Hiện tại: playwright, tsx, typescript. Không có bước build (chạy bằng `tsx`).
8. Mọi văn bản hiển thị cho người dùng, log, thông báo lỗi: **tiếng Việt**. Mã định danh trong code (tên hàm, mã lỗi) dùng tiếng Anh/snake_case.
 
## 4. Kiến trúc hiện có (đừng phá)
Node + TypeScript (ESM) + Playwright (kênh Edge mặc định, hồ sơ riêng `data/browser-profile`, cửa sổ cố định 1440x900). Giao diện web cục bộ + SSE log.
```
src/main.ts          khởi động (ensureDirs → hub.load → seedFlows → server)
src/engine/          types.ts, conditions.ts, engine.ts (chạy flow, định tuyến theo outcome, phục hồi hết phiên)
src/steps/           index.ts (đăng ký action), login.ts, navigation.ts, collect.ts, util.ts
src/browser.ts  src/runner.ts  src/server.ts  src/flows.ts  src/settings.ts  src/secret.ts  src/logger.ts  src/state.ts
src/ui/index.html    tab: Điều khiển / Nhật ký / Kết quả / Quy trình / Cài đặt
flows/*.json         quy trình mặc định (có "version"; bản mới hơn tự nâng cấp và sao lưu bản cũ .bak-)
test/mock-server.ts  e-QLTA GIẢ (SPA, mô phỏng DOM thật)   test/e2e.ts  kiểm thử đầu-cuối
```
### Hợp đồng của một step
- Chữ ký `StepFn = (ctx, params) => Promise<{ message?, outcome?, ... }>`; đăng ký trong `steps/index.ts` kèm `actionDocs`.
- Mọi hành động (kể cả đăng nhập) là step → flow rẽ nhánh được (`next` theo outcome, step `branch` theo điều kiện dữ liệu).
- Lỗi công việc (giao diện/dữ liệu khác dự kiến) ném `WorkError(code, message, detail?, outcome?)`. Lỗi hệ thống để nổi lên là lỗi thường. Hết phiên ném `SessionExpiredError` → engine tự đăng nhập lại (force) và phát lại các step "có trạng thái" (`statefulActions`: open_menu, goto_list, select_tab, và các step điều hướng mới phải đăng ký vào đây) rồi thử lại.
- Truy vấn DOM luôn giới hạn trong trang đang xem: `scope(ctx)` = `.keepalive-cache-div.active` (các trang đã xem vẫn nằm ẩn trong DOM, có thể chứa dữ liệu "mồi").
- Dùng `pollUntil`/`waitTableReady`, không `waitForTimeout` cứng. Mọi vòng chờ gọi `ctx.checkCancel()` và `assertSession`.
- Log qua `ctx.log` (info/warn/error/debug, kind `work` cho lỗi công việc, `system` cho lỗi hệ thống). Khi lỗi, `diagnose()` lưu ảnh + `page-info.json` (không chứa nội dung người dùng đã nhập).
 
## 5. Sự thật đã xác minh về e-QLTA thật (ĐÃ CHỐT, nguồn: kết quả chạy thật)
- React + Ant Design 5 SPA, base path `/qla/`. Đăng nhập SSO tại `sso.toaan.gov.vn/authenticationendpoint/login.do` (CCCD + mật khẩu; không captcha/OTP). Phiên còn thì vào thẳng `/qla/dashboard`.
- **Thanh menu có thể bị ẩn** (cửa sổ hẹp): các `li` có trong DOM nhưng kích thước 0. Vì vậy "đã đăng nhập" KHÔNG được dựa vào việc menu đang hiện. `open_menu` có dự phòng: bấm nút mở menu → gõ thẳng URL route.
- Menu cha-con, con chỉ được vẽ sau khi mở cha. Đường: "Đơn - HCTP" › "Tiếp nhận & thụ lý" › "Quản lý đơn" › "Đơn đề nghị GĐT/TT"; lá: `li.ant-menu-item[data-menu-id$="/quan-ly-don/danh-sach-don"]`.
- Trang danh sách: antd Tabs `data-node-key` ∈ tong-so | don-cua-toi | cho-xu-ly | dang-xu-ly | da-xu-ly (nhãn dạng "Chờ xử lý (4)"); bên trong có radio lọc TAT_CA | CHO_XU_LY | LANH_DAO_TRA_LAI; bảng `tr.ant-table-row[data-row-key]`; nút sửa `aria-label="Sửa đơn"`; phân trang `li.ant-pagination-next`.
- Trang sửa đơn: form antd với id `thongTinChiTietDon_*`, `thongTinBanAn_*`, `thongTinChuyenDonVO_*`. "Nơi chuyển đến": NOI_BO, TOA_KHAC, NGOAI_TOA_AN, TRA_LAI_DON, XEP_DON, xin ý kiến lãnh đạo.
- M1 đã chạy thật: đăng nhập OK, đọc được số đơn chờ xử lý.
- **Trang sửa đơn** có địa chỉ `/qla/quan-ly-don/them-moi/<uuid-đơn>`; trang chi tiết một đơn: `/qla/quan-ly-don/chi-tiet/<uuid-đơn>`. UUID đơn chính là `data-row-key` của hàng trong mọi bảng đơn. Tiêu đề trang: "Chỉnh sửa <Hình thức đơn> - Mã đơn: <số> - Người đứng đơn: <tên>".
- **Hai bộ menu cùng tồn tại trong DOM của ứng dụng** (đã xác minh bằng snapshot trang chủ chạy trong trình duyệt của Vision, fixture `test/fixtures/trang-chu-menu-v3.html`): (1) menu antd "cổ điển" trong `aside.fixed…` > `.sidebar-menu-scroll` > `ul.ant-menu` — nằm trong DOM nhưng BỊ ẨN (không dùng được); (2) **"menu v3"** nhìn thấy được: `aside[aria-label="Menu chính"].navbar`. Người dùng chọn được 5 kiểu hiển thị menu v3 (nút `button[data-lay]`: book "Sổ tay" (mặc định của Vision), cols, tree, dock, mosaic); phần tử dữ liệu giống nhau, chỉ cách trình bày khác nhau.
  Cấu trúc menu v3 (kiểu book): ô tìm `label.bk-search > input[placeholder^="Tìm trong menu"]`; các nhóm `section.bk-card[data-khu="home"|"don"|"ho_tro"]`, đầu nhóm là `button.bk-hd` (bấm để mở/đóng; nhóm đang mở có class `open`); mục là `a.nav-item.bk-i[data-id="<route>"][href="/qla/<route>"]` với nhãn `span.sb-t`; mục cha "Quản lý đơn" là `a.nav-item[data-id="/quan-ly-don"][href="#"]` (bấm để bung `.bk-sub` chứa mục con); mục đích: `a.nav-item[data-id="/quan-ly-don/danh-sach-don"]` (nhãn "Đơn đề nghị GĐT/TT"). `data-id` chính là route và ổn định → dùng làm selector chính. Cạnh mỗi mục có nút `button.star` (ghim) — KHÔNG bấm.
  Ngoài ra Chrome của Phong (fixture trang sửa đơn) đang ở kiểu "cols" với thanh dọc `aside.navbar.collapsed` / `#sbFavs`; các lớp `sb-*`, `bk-*`, `tb-*`, `mv3-*` đều thuộc giao diện v3 của chính ứng dụng, không phải tiện ích ngoài.
- **Danh sách có thể hiện "trống" giả trong lúc đang tải**: bảng antd vẽ ô trống ngay khi trang vừa mở, trước khi API trả dữ liệu. Nhãn tab `Chờ xử lý (N)` mới là số liệu đối chiếu đáng tin: KHÔNG kết luận "không có đơn" khi nhãn báo N>0.
- **Có nhiều loại đơn với bố cục khác nhau**: "Đơn đề nghị GĐT/TT" (có khối "Thông tin bản án đề nghị", thời hạn kháng nghị, bảng bản án liên quan) và "Đơn khiếu nại tố cáo trong tố tụng" (có `thongTinBanAn_loaiDonKNTC`, `thongTinBanAn_lanGiaiQuyetKhieuNai`, "Thông tin BA/QĐ"). Mỗi loại đơn = một "bộ đọc" riêng; gặp loại chưa hỗ trợ → báo `unsupported_form`, không đoán.
- Thanh tiến trình đầu trang (`.htd-buoc`): "Thêm mới và xử lý đơn" kèm dòng tóm tắt kết quả đã lưu (`.htd-buoc__phu`, vd "Nội bộ · Đơn đủ điều kiện · Đã thụ lý · 19/11/2026" hoặc "Trả lại đơn · <lý do> · <ngày>"). Dùng nó để biết đơn đã được xử lý chưa.
- **Khối "Xử lý đơn"**: `thongTinChuyenDonVO_noiChuyenDen` (Nội bộ / Tòa khác / Ngoài Tòa án / Trả lại đơn / Xếp đơn…), `thongTinChuyenDonVO_maDonViChuyenDenNoiBo` (đơn vị nhận khi Nội bộ), `thongTinChuyenDonVO_trangThaiDon` (vd "Đơn đủ điều kiện"), `thongTinChuyenDonVO_trangThaiThuLyDon` (vd "Đã thụ lý"), `thongTinChuyenDonVO_lyDoTraLaiDon` (khi Trả lại đơn; vd "Trả lại khiếu nại cuối cùng (lần 2)"). Nút cuối trang: "Lưu thông tin", "Lưu và tạo văn bản" (ĐỀU là thao tác GHI).
- **Cặp "đơn trùng"**: ô ẩn `thongTinBanAn_idDonTrung` (UUID đơn được chọn làm trùng) và `thongTinBanAn_thongTinDonTrung` (hệ thống tự ghi, vd "Hệ thống đã tự chọn đơn trùng <mã> do khớp người gửi và bản án. Kiểm tra lại trước khi lưu"). Đây chỉ là GỢI Ý của hệ thống: Vision phải tự đánh giá, không tin gợi ý.
- **Bảng "Danh sách đơn liên quan"** (mỗi hàng `tr.ant-table-row[data-row-key=<uuid đơn>]`, 6 cột: STT, Thông tin người đứng đơn, Thông tin đơn, Người nhập, Trạng thái, Thao tác). Cột "Thông tin đơn" gồm các dòng `Nhãn: giá trị` (Số hiệu, Ngày nhận, Ngày trên đơn, BA/QĐ, Thủ tục giải quyết, Thẩm phán, Đã nhận/Chưa chuyển, Ngày chuyển, Ghi chú, KQ GQ). Cột "Trạng thái" có thẻ `.ant-tag` (Thụ lý mới / Đã thụ lý / Thụ lý mới trùng thẩm phán / Đơn chưa đủ điều kiện…), Số TL, Ngày TL. Cột "Thao tác" có nút: "Chọn làm đơn trùng" (đơn chưa chọn) / "Hủy trùng" (đơn đang được chọn; kèm chữ đỏ "Trùng với đơn: <mã>") / "Chuyển cho <người nhập>" (đơn chưa đủ điều kiện) / "Lấy thông tin" (sao chép dữ liệu từ đơn đó vào form — thao tác GHI vào form).
- **Bảng "Danh sách kết quả giải quyết liên quan"**: cột Loại kết quả (vd "Quyết định kháng nghị", "Trả đơn"), Người đứng đơn, Số văn bản, Ngày ra kết quả, Tòa án.
- **Thông báo lỗi của hệ thống hiện dưới dạng toast antd**: `.ant-message-notice.ant-message-notice-error` (nằm trong `.ant-message` gắn vào `body`, tự biến mất sau vài giây — phải bắt bằng MutationObserver, không thể chỉ "đọc lúc cần"). Đã gặp: "Máy chủ phản hồi chậm. Vui lòng thử lại." (tạm thời, thử lại được) và "Không thể tải file pdf" (khung xem PDF, không ảnh hưởng thao tác; ô trống hiện "Không thể tải file"). Còn có thể có `.ant-notification-notice`, `.ant-modal`.
- **Fixture thật đã ẩn danh** (đã thay mọi tên người, địa chỉ, số điện thoại, mã, UUID): `test/fixtures/edit-don-trung.html` (đơn GĐT/TT, đã chọn đơn trùng, có bảng liên quan 17 hàng), `test/fixtures/edit-don-tra-lai.html` (đơn khiếu nại tố cáo, đã trả lại, có toast lỗi). Dùng làm nguồn DOM chuẩn cho mock; KHÔNG sửa dữ liệu trong fixture thành dữ liệu thật.
 
## 6. Nghiệp vụ (để hiểu mục đích; ĐÃ CHỐT trừ khi ghi khác)
Năm hướng xử lý một đơn: (1) **đơn trùng**, (2) **chưa đủ điều kiện**, (3) **thụ lý mới**, (4) **chuyển ra ngoài** (không thuộc thẩm quyền TANDTC), (5) **trả lại đơn**. KHÔNG có thứ tự ưu tiên cố định: hướng nào áp dụng phụ thuộc dữ liệu và tình trạng đơn. Mỗi hướng có điều kiện độc lập; nếu >1 hướng khớp hoặc không hướng nào khớp → "cần hỏi", không tự chọn.
- **Trùng** = trùng họ và tên (bỏ danh xưng ông/bà…, GIỮ dấu tiếng Việt) + trùng bản án + trùng thủ tục giải quyết với đơn đã có dữ liệu "thụ lý mới" (hoặc "thụ lý mới trùng thẩm phán").
  - Đơn hiện tại có 1 người, đơn thụ lý mới trước đó có 5 người gồm người đó → **trùng**.
  - Đơn thụ lý mới trước có 1 người, đơn hiện tại 5 người (trùng 1) → **thụ lý mới trùng thẩm phán** cho 4 người còn lại.
  - Trùng có 2 loại: chưa có kết quả giải quyết → chuyển cho vụ giám đốc; đã có kết quả giải quyết → chuyển cho vụ trưởng vụ giám đốc đó.
  - Trùng với đơn đã trả lại (người khác trả) → lưu đơn (xếp đơn). Trùng với đơn chưa đủ điều kiện → chuyển đơn đó cho người đang nhập đơn chưa đủ điều kiện.
- **Chuyển ra ngoài**: không thuộc thẩm quyền thì chuyển, bất kể đủ điều kiện hay không; xét theo tố tụng hoặc nội dung đơn không liên quan tòa án.
- **Chưa đủ điều kiện**: thuộc thẩm quyền nhưng thiếu tài liệu theo quy định thời hạn/thời hiệu GĐT, tái thẩm (TTDS, cấp TANDTC).
- **Trả lại**: nội dung không rõ ràng; hết thời hạn đề nghị (quá 1 năm); hết thời hạn kháng nghị (bản án/quyết định quá 3 hoặc 5 năm); có thông báo kết quả của Viện kiểm sát đang giải quyết (nằm trong "Danh sách kết quả giải quyết liên quan").
- Mốc 1 năm đề nghị với bản án phúc thẩm: từ ngày bản án có hiệu lực đến ngày gửi đơn (dấu bưu điện có thể xác định ngày gửi). Các mốc thời hạn phải **tính bằng code từ tham số do Phong xác nhận**, KHÔNG dùng "gợi ý" của hệ thống và KHÔNG tự điền số từ trí nhớ.
- **CHƯA CHỐT** (dừng và hỏi, không tự suy diễn): (a) hai tập người trùng một phần mà bên nào cũng có người riêng; (b) có cần thêm năm sinh/địa chỉ khi so tên; (c) ngày có hiệu lực của bản án sơ thẩm/quyết định lấy từ trường nào; (d) mốc ngày gửi đơn khi nộp điện tử/trực tiếp; (e) có áp dụng thay đổi theo luật mới không và mốc 3/5 năm áp cho trường hợp nào; (f) đơn hiện tại có "Thủ tục giải quyết = Chưa xác định" thì so "cùng thủ tục" với đơn liên quan thế nào; (g) người đứng đơn có "đại diện theo ủy quyền của …" thì so tên theo người đại diện hay người được đại diện; (h) phạm vi loại đơn Vision xử lý (chỉ GĐT/TT hay cả khiếu nại tố cáo trong tố tụng); (i) thao tác cụ thể "chuyển cho vụ trưởng" khi trùng đơn đã có kết quả giải quyết.
 
## 7. Quy ước kiểm thử & hoàn thành
- Mọi tính năng thao tác web phải có kiểm thử trên `test/mock-server.ts`; mock PHẢI mô phỏng đúng DOM thật (dựng từ bản chụp Phong cung cấp, dữ liệu giả). Khi hệ thật khác mock, sửa mock cho giống thật trước, rồi sửa code.
- Phải đạt: `npx tsc --noEmit` sạch và `npm run test:e2e` (trong sandbox không có Edge: đặt `QLTA_BROWSER_PATH` tới chromium).
- Ca lỗi phải được kiểm thử: hết phiên giữa chừng, menu ẩn, trang trống/không đúng DOM, nút không tồn tại. Lỗi phải ra log tiếng Việt rõ ràng + diagnostics, không treo.
- Không dùng thời gian chờ cố định thay cho điều kiện; không `catch` rồi nuốt lỗi âm thầm.
- Cập nhật `HUONG-DAN.txt` (văn bản thuần, tiếng Việt, vì Phong không mở được .md) khi đổi cách dùng.
- Không commit `data/`, `node_modules/`, mật khẩu, ảnh chụp có dữ liệu thật.
 
## 8. Định dạng báo cáo sau mỗi TASK (bắt buộc)
1. Đã làm gì (theo từng tiêu chí nghiệm thu: đạt/không đạt).
2. File đã thêm/sửa.
3. Kết quả `tsc` và `test:e2e` (dán phần tóm tắt).
4. Những điều CHƯA xác minh trên hệ thật (liệt kê rõ).
5. Điều mơ hồ/quyết định cần Phong hoặc kiến trúc sư (không tự quyết).
6. Hướng dẫn Phong chạy thử và gửi lại gì (nhật ký, page-info.json…).
 
 
## 9. Chính sách lỗi & thông báo của hệ thống (ĐÃ CHỐT – nguyên tắc chung)
1. **Mọi thông báo của hệ thống đều phải được ghi nhận**, kể cả khi bước vẫn thành công: loại (error/warning/success/info), nội dung, thời điểm, step đang chạy. Ghi vào nhật ký (kind `system` hoặc `work` tùy loại) và vào `data/notices-seen.jsonl` để Phong gửi lại và bổ sung danh mục.
2. **Phân loại bằng danh mục dữ liệu** (không viết cứng rải rác trong code): mỗi mẫu thông báo thuộc một lớp — `transient` (thử lại được, vd máy chủ chậm), `cosmetic` (bỏ qua, vd không tải được file PDF xem trước), `session` (hết phiên → đăng nhập lại), `fatal` (dừng), `unknown` (chưa gặp). Thông báo chưa có trong danh mục = `unknown`.
3. **Thao tác ĐỌC được thử lại tự động** (tối đa 3 lần, chờ tăng dần); **thao tác GHI TUYỆT ĐỐI KHÔNG thử lại mù quáng**: khi gặp lỗi/không rõ kết quả, phải kiểm tra lại trạng thái thực tế trên hệ thống (tải lại trang đơn, đọc thanh tóm tắt `.htd-buoc__phu` và các trường) rồi mới quyết định; không chắc → dừng và hỏi người dùng.
4. **Cô lập theo từng đơn**: lỗi ở một đơn không làm hỏng cả lô. Đơn lỗi được đánh dấu `skipped_error` kèm lý do rồi sang đơn kế tiếp. **Bộ ngắt mạch**: 3 đơn lỗi liên tiếp (hoặc máy chủ chậm kéo dài) → tạm dừng cả lượt, trạng thái "cần can thiệp", không tự chạy tiếp.
5. **Không im lặng**: không có `catch` rỗng; mọi lỗi tới được log tiếng Việt + diagnostics (ảnh, page-info, danh sách thông báo đã thấy gần đây, các phản hồi HTTP lỗi gần đây — chỉ method + đường dẫn bỏ query + mã trạng thái + thời gian).
6. Mọi cơ chế trên phải kiểm thử được trên mock (mock có thể bơm toast, làm API chậm/lỗi theo kịch bản).
 
## 10. Cách giao việc
- File này là phần chung, ít thay đổi. Mỗi lần giao việc, kiến trúc sư viết một **TASK** riêng (đánh số T-01, T-02…), Phong dán thẳng cho agent. TASK luôn nói rõ: mục tiêu, phạm vi, NGOÀI phạm vi, giao diện/hợp đồng cần có, nghiệm thu, cách báo cáo (theo mục 8).
- Nếu TASK mâu thuẫn với file này: dừng và hỏi.
 