import type { StepFn } from '../engine/types';
import { collect_rows } from './collect';
import { login } from './login';
import { branch, goto_list, log_message, select_tab, set_var, wait } from './navigation';

/** Danh sách hành động có thể dùng trong quy trình. Thêm hành động mới = thêm vào đây. */
export const actions: Record<string, StepFn> = {
  login,
  goto_list,
  select_tab,
  collect_rows,
  branch,
  log: log_message,
  set_var,
  wait,
};

/**
 * Các hành động "dựng ngữ cảnh trang" (mở trang, chọn tab…). Khi hết phiên và phải đăng nhập lại,
 * engine sẽ chạy lại chúng theo thứ tự để đưa trình duyệt về đúng chỗ đang làm dở, rồi mới thử lại bước lỗi.
 */
export const statefulActions = new Set(['goto_list', 'select_tab']);

export const actionDocs: Record<string, { title: string; params: string; outcomes: string }> = {
  login: {
    title: 'Đăng nhập (tự bỏ qua nếu đã đăng nhập). Cũng là bước được dùng để tự đăng nhập lại khi hết phiên.',
    params: '{ "force": false }',
    outcomes: 'ok · bad_credentials · login_locked · no_credentials · error',
  },
  goto_list: {
    title: 'Mở trang danh sách đơn và chờ bảng tải xong.',
    params: '{ "path": "quan-ly-don/danh-sach-don" }  (tùy chọn, mặc định lấy ở Cài đặt)',
    outcomes: 'ok · error',
  },
  select_tab: {
    title: 'Chọn tab trạng thái ở danh sách.',
    params: '{ "value": "CHO_XU_LY" }  (TAT_CA | CHO_XU_LY | LANH_DAO_TRA_LAI)',
    outcomes: 'ok · error',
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
};
