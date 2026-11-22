/**
 * Kiểm thử đầu-cuối với e-QLTA giả: đăng nhập, sai mật khẩu + khóa an toàn, duyệt nhiều trang,
 * dùng lại phiên, HẾT PHIÊN GIỮA CHỪNG (tự đăng nhập lại + khôi phục ngữ cảnh), danh sách trống/rẽ nhánh,
 * dừng giữa chừng, và giao diện/API (token, mật khẩu không lộ).
 * Chạy: npm run test:e2e
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-e2e-'));
process.env.QLTA_DATA = tmp;
process.env.QLTA_NO_OPEN = '1';

const { ensureDirs, files } = await import('../src/paths');
ensureDirs();
const { seedFlows, saveFlowText } = await import('../src/flows');
seedFlows();
const { hub } = await import('../src/logger');
const { loadSettings, updateSettings } = await import('../src/settings');
const { runner } = await import('../src/runner');
const { resetBadLogins } = await import('../src/state');
const { startMock, MOCK_USER, MOCK_PASS } = await import('./mock-server');

const mock = await startMock(0);
const logs: import('../src/logger').LogEntry[] = [];
hub.on('entry', (e) => logs.push(e));

let passed = 0;
const ok = (name: string) => { passed++; console.log(`  ✔ ${name}`); };
const mark = () => logs.length;
const since = (m: number) => logs.slice(m);
const has = (m: number, pred: (e: (typeof logs)[number]) => boolean) => since(m).some(pred);

async function runFlow(flowId = 'm1-duyet-danh-sach') {
  const r = runner.start(flowId);
  assert.ok(r.ok, r.error);
  for (let i = 0; i < 600; i++) {
    await new Promise((x) => setTimeout(x, 100));
    if (runner.getStatus().state === 'idle') break;
  }
  const st = runner.getStatus();
  assert.equal(st.state, 'idle', 'run không kết thúc');
  return st;
}
const lastRows = () => JSON.parse(fs.readFileSync(files.lastRun, 'utf8'));

console.log('\n[E2E] Vision M1 với e-QLTA giả tại', mock.base);

updateSettings({ baseUrl: mock.base, browserChannel: 'chromium', headless: true, stepTimeoutMs: 12000, navTimeoutMs: 15000, loginWaitMs: 20000, maxRecoveries: 3 });

// 1. Chưa cấu hình tài khoản
{
  const m = mark();
  const st = await runFlow();
  assert.equal(st.last?.status, 'failed');
  assert.ok(has(m, (e) => e.kind === 'work' && e.level === 'error' && /Chưa cấu hình/.test(e.msg)));
  ok('Chưa có tài khoản → báo "lỗi công việc" rõ ràng, không đụng tới trang đăng nhập');
}

// 2. Sai mật khẩu: tối đa 2 lần rồi khóa an toàn
{
  updateSettings({ username: MOCK_USER, password: 'sai-mat-khau' });
  resetBadLogins();
  let m = mark();
  let st = await runFlow();
  assert.equal(st.last?.status, 'failed');
  assert.ok(has(m, (e) => /Đăng nhập không thành công/.test(e.msg) && e.kind === 'work'));
  st = await runFlow();
  assert.equal(mock.stats.badLogins, 2);
  m = mark();
  st = await runFlow(); // lần 3: phải bị khóa, KHÔNG gọi SSO nữa
  assert.equal(mock.stats.badLogins, 2, 'không được thử thêm khi đã bị khóa');
  assert.ok(has(m, (e) => /tạm dừng để tránh khóa tài khoản/.test(e.msg)));
  ok('Sai mật khẩu: dừng ngay, tối đa 2 lần rồi tự khóa (chống khóa tài khoản thật)');
}

// 3. Đúng mật khẩu: đăng nhập + duyệt 3 trang
{
  // Cookie phiên của SSO (không có hạn) mất khi đóng trình duyệt → muốn dùng lại phiên giữa các lần chạy thì giữ trình duyệt mở.
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: true });
  resetBadLogins();
  const m = mark();
  const st = await runFlow();
  assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
  assert.equal(mock.stats.logins, 1);
  const r = lastRows();
  assert.equal(r.rowCount, 22);
  assert.equal(new Set(r.rows.map((x: any) => x.rowKey)).size, 22);
  const a = r.rows[0];
  assert.equal(a.maDon, '98800');
  assert.equal(a.nguoiGui, 'Nguyễn Văn An');
  assert.equal(a.soBaQd, '100/2026/DS-PT');
  assert.match(a.ngayBaQd, /^\d{2}\/\d{2}\/2026$/);
  assert.equal(a.toaRaBaQd, 'TAND tỉnh Thử Nghiệm');
  assert.equal(a.thuTucGiaiQuyet, 'Giám đốc thẩm');
  assert.equal(a.hinhThucTiepNhan, 'Điện tử');
  assert.equal(a.trangThai, 'Chờ xử lý');
  assert.equal(a.nguoiXuLy, 'Nguyễn Văn Thử (1990)');
  assert.equal(a.quaHanGiaiQuyet, true);
  assert.match(a.hanKhangNghi, /^\d{2}\/\d{2}\/2029$/);
  assert.match(a.hanKhangNghiGhiChu, /còn 800 ngày/);
  assert.equal(a.coNutSua, true);
  assert.equal(r.rows[1].quaHanGiaiQuyet, false);
  assert.equal(r.counters['Chờ xử lý'], 22);
  assert.ok(!has(m, (e) => /khác bộ đếm/.test(e.msg)), 'không được cảnh báo lệch bộ đếm');
  assert.ok(has(m, (e) => /Trang 3: 2 hàng/.test(e.msg)));
  assert.ok(has(m, (e) => /Đã bấm mục menu "Đơn đề nghị GĐT\/TT/.test(e.msg)), 'phải đi tới danh sách bằng cách bấm menu');
  assert.ok(has(m, (e) => /Đã chọn tab "cho-xu-ly"/.test(e.msg)), 'phải chọn tab Chờ xử lý (antd Tabs)');
  assert.ok(!r.rows.some((x: any) => x.rowKey === 'decoy-1'), 'không được lấy hàng của trang cũ đang bị ẩn (keep-alive)');
  assert.ok(has(m, (e) => /Có 22 đơn đang chờ xử lý/.test(e.msg)), 'rẽ nhánh "co_don"');
  ok('Đăng nhập + đọc 22 đơn qua 3 trang, đủ trường (mã đơn, BA/QĐ, hạn KN, quá hạn, trạng thái, người xử lý, nút Sửa)');
}

// 4. Dùng lại phiên (hồ sơ trình duyệt riêng giữ cookie)
{
  const m = mark();
  const st = await runFlow();
  assert.equal(st.last?.status, 'ok');
  assert.equal(mock.stats.logins, 1, 'không đăng nhập lại khi phiên còn hiệu lực');
  assert.ok(has(m, (e) => /Đã đăng nhập sẵn/.test(e.msg)));
  ok('Lần chạy sau dùng lại phiên, không đăng nhập lại');
}

// 5. Hết phiên giữa lúc duyệt trang
{
  const m = mark();
  mock.expireAfterApiCalls(3); // lần gọi API thứ 3 (trang 2) → 401 rồi hết phiên
  const st = await runFlow();
  assert.equal(st.last?.status, 'ok', JSON.stringify(st.last) + '\n' + since(m).filter((e) => e.level !== 'info').map((e) => e.msg).join('\n'));
  assert.ok(has(m, (e) => /tự đăng nhập lại/.test(e.msg)));
  assert.ok(has(m, (e) => /Đưa trình duyệt về chỗ đang làm dở: mo_danh_sach → chon_tab/.test(e.msg)), 'phải phát lại mở danh sách + chọn tab');
  assert.equal(mock.stats.logins, 2);
  const r = lastRows();
  assert.equal(r.rowCount, 22, 'sau khi khôi phục vẫn đủ 22 đơn, không trùng/mất');
  assert.equal(new Set(r.rows.map((x: any) => x.rowKey)).size, 22);
  ok('Hết phiên giữa chừng → tự đăng nhập lại → về đúng danh sách/tab → đọc lại đủ 22 đơn');
}

updateSettings({ keepBrowserOpenAfterRun: false });

// 6. Danh sách trống → rẽ nhánh
{
  mock.setBlank(true);
  const m = mark();
  const st = await runFlow();
  assert.equal(st.last?.status, 'ok');
  assert.ok(has(m, (e) => /Không có đơn nào đang chờ xử lý/.test(e.msg)));
  assert.equal(lastRows().rowCount, 0);
  mock.setBlank(false);
  ok('Danh sách trống → rẽ nhánh sang nhánh "khong_co"');
}

// 7. Giao diện thay đổi (không có bảng) → lỗi rõ ràng + ảnh chẩn đoán, không treo
{
  saveFlowText('loi-trang', JSON.stringify({
    id: 'loi-trang', name: 'Thử trang không có bảng',
    steps: [{ id: 'dn', action: 'login' }, { id: 'mo', action: 'goto_list', params: { path: 'trang-khong-co-bang' } }],
  }));
  updateSettings({ stepTimeoutMs: 3000 });
  const m = mark();
  const st = await runFlow('loi-trang');
  assert.equal(st.last?.status, 'failed');
  assert.ok(has(m, (e) => e.kind === 'work' && e.level === 'error' && /Không thấy bảng danh sách/.test(e.msg)));
  const diag = fs.readdirSync(path.join(tmp, 'diagnostics'));
  assert.ok(diag.length > 0, 'phải có thư mục chẩn đoán');
  ok('Trang lạ → "lỗi công việc" + lưu ảnh chụp và thông tin trang để chẩn đoán');
  updateSettings({ stepTimeoutMs: 12000 });
}

// 8. Dừng giữa chừng
{
  saveFlowText('cho-lau', JSON.stringify({ id: 'cho-lau', name: 'Chờ lâu', steps: [{ id: 'cho', action: 'wait', params: { ms: 60000 } }] }));
  const r = runner.start('cho-lau');
  assert.ok(r.ok);
  await new Promise((x) => setTimeout(x, 1500));
  const t0 = Date.now();
  runner.stop();
  for (let i = 0; i < 100 && runner.getStatus().state !== 'idle'; i++) await new Promise((x) => setTimeout(x, 100));
  assert.equal(runner.getStatus().state, 'idle');
  assert.equal(runner.getStatus().last?.status, 'cancelled');
  assert.ok(Date.now() - t0 < 5000, 'dừng phải nhanh');
  ok('Nút Dừng: dừng gọn trong vài giây');
}

// 9. Kiểm tra flow không hợp lệ
{
  const errs = saveFlowText('xau', JSON.stringify({ id: 'xau', name: 'x', steps: [{ id: 'a', action: 'khong_ton_tai', next: { ok: 'b' } }] }));
  assert.ok(errs.some((e) => /không tồn tại/.test(e)));
  assert.ok(errs.some((e) => /trỏ tới "b"/.test(e)));
  assert.ok(!fs.existsSync(path.join(tmp, 'flows', 'xau.json')));
  ok('Quy trình sai (hành động lạ, đường đi trỏ không tồn tại) bị từ chối, không ghi file');
}

// 9b. open_menu không khai báo "path": tự mở lần lượt các nhóm đang đóng
{
  saveFlowText('menu-tu-mo', JSON.stringify({
    id: 'menu-tu-mo', name: 'Menu tự mở',
    steps: [
      { id: 'dn', action: 'login' },
      { id: 'menu', action: 'open_menu', params: { route: 'quan-ly-don/danh-sach-don' } },
      { id: 'tab', action: 'select_tab', params: { tab: 'dang-xu-ly' } },
      { id: 'doc', action: 'collect_rows' },
    ],
  }));
  updateSettings({ keepBrowserOpenAfterRun: false });
  const st = await runFlow('menu-tu-mo');
  assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
  const r = lastRows();
  assert.equal(r.rowCount, 8, 'tab Đang xử lý có 8 đơn');
  assert.ok(r.rows.every((x: any) => x.trangThai === 'Chờ xử lý' || x.trangThai !== undefined));
  ok('open_menu không cần "path": tự mở từng cấp cha-con tới khi thấy mục cần bấm; tab "Đang xử lý" đọc đúng 8 đơn');
}

// 9c. Sai route menu → lỗi rõ ràng + chẩn đoán có cây menu
{
  saveFlowText('menu-sai', JSON.stringify({
    id: 'menu-sai', name: 'Menu sai',
    steps: [
      { id: 'dn', action: 'login' },
      { id: 'menu', action: 'open_menu', params: { route: 'khong/co/trang', path: ['Đơn - HCTP', 'Không có mục này'] } },
    ],
  }));
  const m = mark();
  const st = await runFlow('menu-sai');
  assert.equal(st.last?.status, 'failed');
  assert.ok(has(m, (e) => e.kind === 'work' && e.level === 'error' && /Không tìm thấy mục menu/.test(e.msg)));
  const dirsDiag = fs.readdirSync(path.join(tmp, 'diagnostics')).flatMap((d) => fs.readdirSync(path.join(tmp, 'diagnostics', d)).map((x) => path.join(tmp, 'diagnostics', d, x)));
  const withMenu = dirsDiag.filter((d) => fs.existsSync(path.join(d, 'page-info.json'))).map((d) => JSON.parse(fs.readFileSync(path.join(d, 'page-info.json'), 'utf8'))).filter((j) => Array.isArray(j.menu) && j.menu.length > 0);
  assert.ok(withMenu.length > 0, 'page-info.json phải có cây menu');
  assert.ok(withMenu.some((j) => j.menu.some((x: any) => x.text.startsWith('Đơn - HCTP') && x.expanded === 'true')));
  ok('Sai mục menu → lỗi công việc rõ ràng + page-info.json ghi cây menu (tiêu đề, mở/đóng, route)');
}

// 9e. Menu bị ẩn: (a) có nút mở menu; (b) ẩn hẳn → gõ thẳng địa chỉ; đăng nhập không bị báo sai
{
  for (const mode of ['toggle', 'hard'] as const) {
    mock.setHideMenu(mode);
    const m = mark();
    const st = await runFlow('m1-duyet-danh-sach');
    assert.equal(st.last?.status, 'ok', `menu ẩn (${mode}) vẫn phải chạy xong`);
    assert.ok(has(m, (e) => /Menu đang bị ẩn/.test(e.msg)));
    assert.ok(!has(m, (e) => /login_form_not_found|Không thấy ô mật khẩu/.test(e.msg)), 'không được báo sai lỗi đăng nhập');
    if (mode === 'toggle') assert.ok(has(m, (e) => /Đã mở menu bằng nút/.test(e.msg)));
    else assert.ok(has(m, (e) => /gõ thẳng địa chỉ/.test(e.msg)));
  }
  mock.setHideMenu('none');
  ok('Menu bị ẩn: tự bấm nút mở menu, hoặc gõ thẳng địa chỉ; không báo sai lỗi đăng nhập');
}

// 9d. Nâng cấp quy trình mặc định có sao lưu bản cũ
{
  const f = path.join(tmp, 'flows', 'm1-duyet-danh-sach.json');
  const old = JSON.parse(fs.readFileSync(f, 'utf8'));
  old.version = 1; old.name = 'bản cũ của người dùng';
  fs.writeFileSync(f, JSON.stringify(old));
  seedFlows();
  const now = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(now.version, 2);
  assert.ok(fs.readdirSync(path.join(tmp, 'flows')).some((x) => x.includes('.bak-')), 'phải có file sao lưu');
  ok('Quy trình mặc định mới hơn được nâng cấp, bản cũ của người dùng được sao lưu');
}

// 10. Bảo mật cài đặt + API
{
  const raw = fs.readFileSync(files.settings, 'utf8');
  assert.ok(!raw.includes(MOCK_PASS), 'mật khẩu không được nằm dạng rõ trong settings.json');
  assert.ok(/"passwordEnc": "(dev|dpapi):/.test(raw));
  const { startServer, TOKEN } = await import('../src/server');
  const srv = await startServer(0);
  const b = `http://127.0.0.1:${srv.port}`;
  const H = { 'x-qlta-token': TOKEN, 'content-type': 'application/json' };
  assert.equal((await fetch(b + '/api/settings')).status, 401);
  const s = await (await fetch(b + '/api/settings', { headers: H })).json();
  assert.equal(s.hasPassword, true);
  assert.ok(!JSON.stringify(s).includes(MOCK_PASS) && !('passwordEnc' in s) && !('password' in s));
  const badHost = await new Promise<number>((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port: srv.port, path: '/api/settings', headers: { host: 'evil.example', 'x-qlta-token': TOKEN } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); });
    rq.on('error', () => resolve(0)); rq.end();
  });
  assert.equal(badHost, 403, 'Host lạ (DNS rebinding) phải bị chặn');
  const crossOrigin = await fetch(b + '/api/settings', { headers: { ...H, origin: 'https://evil.example' } });
  assert.equal(crossOrigin.status, 403);
  const html = await (await fetch(b + '/')).text();
  assert.ok(html.includes('Vision'));
  // chạy qua API + đọc log qua API
  const run = await (await fetch(b + '/api/run', { method: 'POST', headers: H, body: JSON.stringify({ flowId: 'm1-duyet-danh-sach' }) })).json();
  assert.ok(run.ok);
  for (let i = 0; i < 300; i++) { await new Promise((x) => setTimeout(x, 100)); const st = await (await fetch(b + '/api/status', { headers: H })).json(); if (st.run.state === 'idle') break; }
  const lg = await (await fetch(b + '/api/logs?after=0', { headers: H })).json();
  assert.ok(lg.length > 20);
  assert.ok(!JSON.stringify(lg).includes(MOCK_PASS), 'mật khẩu không được lọt vào nhật ký');
  assert.ok(!JSON.stringify(lg).includes('code=abc123'), 'mã đăng nhập tạm không được lọt vào nhật ký');
  ok('API: cần token, chặn Origin/Host lạ, không trả mật khẩu, nhật ký không chứa mật khẩu/mã đăng nhập');
  console.log(`\nUI đang chạy để chụp màn hình: ${b}/#t=${TOKEN}`);
  fs.writeFileSync(path.join(tmp, 'ui-url.txt'), `${b}/#t=${TOKEN}`);
  if (process.env.QLTA_KEEP_UI) {
    console.log('Giữ máy chủ giao diện (QLTA_KEEP_UI). Ctrl+C để thoát.');
    await new Promise(() => undefined);
  }
  srv.close();
}

await mock.close();
console.log(`\n[E2E] ${passed} nhóm kiểm thử đạt.\nDữ liệu tạm: ${tmp}`);
process.exit(0);
