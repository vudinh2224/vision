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
const group = process.env.QLTA_E2E_WORKER;
const include = (name: string) => !group || group === name;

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

console.log(`\n[E2E${group ? `:${group}` : ''}] Vision M1 với e-QLTA giả tại`, mock.base);

updateSettings({ baseUrl: mock.base, browserChannel: 'chromium', headless: true, stepTimeoutMs: 12000, navTimeoutMs: 15000, loginWaitMs: 20000, maxRecoveries: 3 });

if (include('base')) {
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
}

if (include('session')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: true });
  resetBadLogins();
  await runFlow();
  updateSettings({ keepBrowserOpenAfterRun: false });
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
}

updateSettings({ keepBrowserOpenAfterRun: false });

if (include('base')) {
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
}

if (include('menu')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false });
  resetBadLogins();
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
  assert.ok(has(m, (e) => e.kind === 'work' && e.level === 'error' && /Không chiến lược nào mở được trang|Không tìm thấy mục menu/.test(e.msg)));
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
    else assert.ok(has(m, (e) => /direct_url đã được kiểm chứng/.test(e.msg)));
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
  const shipped = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'flows', 'm1-duyet-danh-sach.json'), 'utf8'));
  assert.equal(now.version, shipped.version, 'phải nâng lên đúng version của quy trình mặc định');
  assert.ok(now.version > 1);
  assert.ok(fs.readdirSync(path.join(tmp, 'flows')).some((x) => x.includes('.bak-')), 'phải có file sao lưu');
  ok('Quy trình mặc định mới hơn được nâng cấp, bản cũ của người dùng được sao lưu');
}
}

if (include('api')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false });
  resetBadLogins();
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
}

if (include('foreach')) {
  const { actions, actionEffects } = await import('../src/steps');
  const { WorkError, SessionExpiredError } = await import('../src/engine/types');
  const calls = new Map<string, number>();
  actions.__foreach_fake = async (ctx, params, def) => {
    const i = ctx.vars.itemIndex as number; const key = `${def.id}:${i}`;
    calls.set(key, (calls.get(key) ?? 0) + 1);
    if (params.cancel && i === 1) { for (;;) { await ctx.sleep(50); ctx.checkCancel(); } }
    if (params.sessionAt === i && !params.sessionDone) { params.sessionDone = true; throw new SessionExpiredError('Hết phiên giả'); }
    if (params.writeAt === i) throw new WorkError('notice_transient', 'Máy chủ phản hồi chậm. Vui lòng thử lại.', undefined, 'error');
    if ((params.failAt as number[] | undefined)?.includes(i)) throw new WorkError('fake_error', `Lỗi giả item ${i + 1}`, undefined, 'error');
    if ((params.notFoundAt as number[] | undefined)?.includes(i)) return { outcome: 'not_found', message: 'Không thấy giả' };
    if ((params.unsupportedAt as number[] | undefined)?.includes(i)) return { outcome: 'unsupported_form', message: 'Không hỗ trợ giả' };
  };
  actionEffects.__foreach_fake = 'read';
  const execute = async (id: string, params: Record<string, unknown>, count = 5, childEffect?: 'write') => {
    saveFlowText(id, JSON.stringify({ id, name: id, steps: [
      { id: 'login', action: 'login' },
      { id: 'seed', action: 'set_var', params: { name: 'rows', value: Array.from({ length: count }, (_, i) => ({ key: `k${i + 1}` })) } },
      { id: 'each', action: 'foreach', params: { over: 'rows', as: 'row', steps: ['child'], keyOf: 'key', ...(params as object) }, next: { ok: null, needs_human: null } },
      { id: 'child', action: '__foreach_fake', effect: childEffect, params },
    ] }));
    const started = runner.start(id); assert.ok(started.ok, started.error);
    for (let i = 0; i < 600; i++) { await new Promise((resolve) => setTimeout(resolve, 50)); if (['idle', 'needs_attention'].includes(runner.getStatus().state)) break; }
    const st = runner.getStatus();
    assert.ok(['idle', 'needs_attention'].includes(st.state), 'run foreach không kết thúc');
    const runId = st.last?.runId!;
    const items = JSON.parse(fs.readFileSync(path.join(tmp, 'runs', runId, 'items.json'), 'utf8'));
    return { st, items };
  };
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, maxConsecutiveItemFailures: 3, noticeRetryDelaysMs: [1, 1, 1] });

  let result = await execute('foreach-a', { failAt: [1] });
  assert.deepEqual(result.items.map((x: any) => x.status), ['ok', 'skipped_error', 'ok', 'ok', 'ok']);
  assert.match(result.items[1].reason, /fake_error/); ok('foreach a: cô lập lỗi item và ghi items.json');

  result = await execute('foreach-b', { failAt: [0, 1, 2] });
  assert.equal(result.st.last?.status, 'needs_attention'); assert.deepEqual(result.items.map((x: any) => x.status), ['skipped_error', 'skipped_error', 'skipped_error', 'not_run', 'not_run']);
  result = await execute('foreach-b-xen-ke', { failAt: [0, 2, 4] }); assert.equal(result.st.last?.status, 'ok'); ok('foreach b: bộ ngắt mạch chỉ mở sau ba lỗi liên tiếp');

  calls.clear(); result = await execute('foreach-c', { sessionAt: 2 }, 5);
  assert.equal(result.st.last?.status, 'ok'); assert.equal(calls.get('child:0'), 1); assert.equal(calls.get('child:1'), 1); assert.equal(calls.get('child:2'), 2); assert.equal(calls.get('child:3'), 1); assert.equal(calls.get('child:4'), 1); ok('foreach c: hết phiên chỉ phát lại item hiện tại');

  calls.clear(); result = await execute('foreach-d', { writeAt: 1 }, 5, 'write');
  assert.equal(result.st.last?.status, 'needs_attention'); assert.equal(calls.get('child:1'), 1); assert.deepEqual(result.items.map((x: any) => x.status), ['ok', 'not_run', 'not_run', 'not_run', 'not_run']); ok('foreach d: write không thử lại khi báo chậm');

  result = await execute('foreach-e1', { notFoundAt: [0] }, 2); assert.equal(result.items[0].status, 'skipped_error'); assert.match(result.items[0].reason, /child: not_found/);
  result = await execute('foreach-e2', { unsupportedAt: [0, 1, 2, 3, 4] }); assert.equal(result.st.last?.status, 'ok'); assert.ok(result.items.every((x: any) => x.status === 'skipped')); ok('foreach e: phân biệt not_found và unsupported_form');

  result = await execute('foreach-f', {}, 5); // chạy lại với max giới hạn
  saveFlowText('foreach-f', JSON.stringify({ id: 'foreach-f', name: 'foreach-f', steps: [{ id: 'seed', action: 'set_var', params: { name: 'rows', value: Array.from({ length: 5 }, (_, i) => ({ key: `k${i + 1}` })) } }, { id: 'each', action: 'foreach', params: { over: 'rows', as: 'row', steps: ['child'], keyOf: 'key', max: 3 }, next: { ok: null } }, { id: 'child', action: '__foreach_fake', params: {} }] }));
  result = { st: await runFlow('foreach-f'), items: [] as any[] }; result.items = JSON.parse(fs.readFileSync(path.join(tmp, 'runs', result.st.last!.runId, 'items.json'), 'utf8')); assert.deepEqual(result.items.map((x: any) => x.status), ['ok', 'ok', 'ok', 'not_run', 'not_run']); assert.equal(result.items[3].reason, 'vượt max'); ok('foreach f: max giữ đủ dòng not_run');

  calls.clear();
  saveFlowText('foreach-g', JSON.stringify({ id: 'foreach-g', name: 'foreach-g', steps: [{ id: 'seed', action: 'set_var', params: { name: 'rows', value: Array.from({ length: 5 }, (_, i) => ({ key: `k${i + 1}` })) } }, { id: 'each', action: 'foreach', params: { over: 'rows', as: 'row', steps: ['child'], keyOf: 'key', max: 5 }, next: { ok: null } }, { id: 'child', action: '__foreach_fake', params: { cancel: true } }] }));
  const started = runner.start('foreach-g'); assert.ok(started.ok);
  for (let i = 0; i < 600 && !calls.get('child:1'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(calls.get('child:0'), 1); assert.equal(calls.get('child:1'), 1, 'phải hủy khi đang ở item 2');
  runner.stop(); for (let i = 0; i < 50 && runner.getStatus().state !== 'idle'; i++) await new Promise((resolve) => setTimeout(resolve, 50)); assert.equal(runner.getStatus().last?.status, 'cancelled');
  const cancelledItems = JSON.parse(fs.readFileSync(path.join(tmp, 'runs', runner.getStatus().last!.runId, 'items.json'), 'utf8')); assert.deepEqual(cancelledItems.map((x: any) => x.status), ['ok', 'not_run', 'not_run', 'not_run', 'not_run']); ok('foreach g: dừng giữa item hủy an toàn cả lượt');
  delete actions.__foreach_fake; delete actionEffects.__foreach_fake;
}

if (include('snapshot')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, snapshotsEnabled: true, keepBrowserOpenAfterRun: false });
  saveFlowText('snapshot-kiem-thu', JSON.stringify({ id: 'snapshot-kiem-thu', name: 'Snapshot kiểm thử', steps: [
    { id: 'dn', action: 'login' }, { id: 'anh', action: 'snapshot', params: { label: 'kiem-thu-dom' } },
  ] }));
  const st = await runFlow('snapshot-kiem-thu');
  assert.equal(st.last?.status, 'ok');
  const entries = fs.readdirSync(path.join(tmp, 'snapshots', st.last!.runId));
  assert.equal(entries.length, 1);
  const dir = path.join(tmp, 'snapshots', st.last!.runId, entries[0]);
  for (const file of ['screenshot.png', 'page.html', 'page-info.json']) assert.ok(fs.existsSync(path.join(dir, file)), `thiếu ${file}`);
  const captured = fs.readFileSync(path.join(dir, 'page.html'), 'utf8');
  assert.ok(!/<(?:script|style|svg)\b/i.test(captured));
  assert.ok(!/\sstyle=/i.test(captured));
  ok('snapshot: đủ ảnh, DOM đã làm sạch và page-info cục bộ');
}

if (include('list')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, snapshotsEnabled: false, keepBrowserOpenAfterRun: false, emptyConfirmMs: 600, networkQuietMs: 50, counterWaitMs: 1200, stepTimeoutMs: 1800 });
  mock.resetListScenario(); mock.setWaitingCount(4); mock.setListDelay(3000);
  let m = mark(); let started = Date.now(); let st = await runFlow();
  assert.equal(st.last?.status, 'ok'); assert.equal(lastRows().rowCount, 4); assert.ok(Date.now() - started >= 3000); assert.ok(has(m, (e) => /Có 4 đơn/.test(e.msg)));
  ok('list 1: tải chậm không bị kết luận rỗng giả');

  mock.resetListScenario(); mock.setEmptyButCounter(4); m = mark(); st = await runFlow();
  assert.equal(st.last?.status, 'failed'); assert.ok(has(m, (e) => /Nhãn tab báo 4 đơn nhưng bảng không có dòng nào/.test(e.msg))); assert.ok(!has(m, (e) => /Không có đơn nào đang chờ xử lý/.test(e.msg)));
  ok('list 2: rỗng nhưng counter dương dừng list_count_mismatch');

  mock.resetListScenario(); mock.setBlank(true); started = Date.now(); m = mark(); st = await runFlow();
  assert.equal(st.last?.status, 'ok'); assert.equal(lastRows().rowCount, 0); assert.equal(lastRows().listVerified, true); assert.ok(Date.now() - started >= 600); assert.ok(has(m, (e) => /Không có đơn nào đang chờ xử lý/.test(e.msg)));
  ok('list 3: rỗng thật chỉ kết luận sau xác nhận');

  mock.resetListScenario(); mock.setBlank(true); mock.setCounterMissing(true); m = mark(); st = await runFlow();
  assert.equal(st.last?.status, 'failed'); assert.ok(has(m, (e) => /list_unverified|chưa được xác minh/.test(e.msg))); mock.resetListScenario(); mock.setCounterMissing(true); st = await runFlow(); assert.equal(st.last?.status, 'ok'); assert.equal(lastRows().rowCount, 22);
  ok('list 4: thiếu counter chỉ chấp nhận khi có dữ liệu');

  mock.resetListScenario(); st = await runFlow(); assert.equal(st.last?.status, 'ok'); assert.equal(lastRows().rowCount, 22); assert.equal(lastRows().listVerified, true);
  ok('list 5: 22 đơn ba trang được xác minh');
}

const ROOT = mock.base.replace(/qla\/$/, '');
const ctl = async (route: string) => { await fetch(ROOT + route.replace(/^\//, '')); };
const clicksNow = async (): Promise<Array<{ text: string; aria: string; modal: boolean }>> => (await fetch(ROOT + '__clicks')).json();
const resetMockEdit = async () => {
  for (const r of ['__clicks_reset', '__leave_modal?value=0', '__err_popup?value=0', '__err_popup_on_load?value=0', '__edit_missing?uuids=', '__no_back_button?value=0', '__no_history?value=0', '__edit_fixture?value=trung', '__edit_expire?value=0', '__edit_fail?n=0', '__edit_toast?text=', '__blank_after_edit?value=0']) await ctl(r);
  mock.setHideMenu('none'); mock.resetListScenario();
};
const DON_PRE = [
  { id: 'dn', action: 'login', next: { ok: 'mo' } },
  { id: 'mo', action: 'open_menu', params: { route: 'quan-ly-don/danh-sach-don', path: ['Đơn - HCTP', 'Tiếp nhận & thụ lý', 'Quản lý đơn', 'Đơn đề nghị GĐT/TT'] }, next: { ok: 'tab' } },
  { id: 'tab', action: 'select_tab', params: { tab: 'cho-xu-ly' }, next: { ok: 'doc' } },
  { id: 'doc', action: 'collect_rows', next: { ok: 'mo_don' } },
];
function donFlow(id: string, open: Record<string, unknown>, back = false) {
  saveFlowText(id, JSON.stringify({ id, name: id, steps: [...DON_PRE,
    { id: 'mo_don', action: 'open_don', params: open, next: back ? { ok: 've', not_found: null } : { ok: null, not_found: null } },
    ...(back ? [{ id: 've', action: 'back_to_list', next: { ok: null } }] : []),
  ] }));
  return id;
}
const openedKey = (m: number) => since(m).map((e) => /Đã mở đơn ([\w-]+)\./.exec(e.msg)?.[1]).filter(Boolean).pop() as string;

async function withPage<T>(fn: (page: import('playwright').Page) => Promise<T>): Promise<T> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({
    executablePath: process.env.QLTA_BROWSER_PATH || undefined,
    channel: process.env.QLTA_BROWSER_PATH ? undefined : (process.env.QLTA_TEST_CHANNEL || undefined),
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(mock.base);
    await page.fill('input[name=cccd]', MOCK_USER); await page.fill('input[type=password]', MOCK_PASS); await page.click('button[type=submit]');
    await page.waitForURL(/\/qla\//);
    return await fn(page);
  } finally { await browser.close(); }
}
const toList = async (page: import('playwright').Page) => {
  await page.goto(mock.base + 'quan-ly-don/danh-sach-don');
  await page.waitForSelector('.keepalive-cache-div.active tr.ant-table-row');
};

if (include('mock_edit')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false });
  await resetMockEdit();
  await withPage(async (page) => {
    // 1. hai fixture
    await page.goto(mock.base + 'quan-ly-don/them-moi/11111111-2222-3333-4444-555555555555');
    await page.waitForSelector('[id^="thongTinChiTietDon_"]');
    assert.ok((await page.locator('[id="thongTinChiTietDon_soHieuDon"], [id="thongTinChiTietDon_nguoiGuiDon"]').count()) > 0);
    await ctl('__edit_fixture?value=tra-lai');
    await page.goto(mock.base + 'quan-ly-don/them-moi/11111111-2222-3333-4444-555555555555');
    await page.waitForSelector('[id="thongTinBanAn_loaiDonKNTC"]');
    await ctl('__edit_fixture?value=trung');
    ok('mock_edit 1: mở trang sửa dựng từ cả hai fixture');
    // 2+3. SPA từ trang 2 và quay lại
    await toList(page);
    await page.evaluate(() => { (window as any).__marker = 'm1'; });
    await page.locator('.keepalive-cache-div.active li.ant-pagination-next button').click();
    await page.waitForFunction(() => document.querySelector('.keepalive-cache-div.active .ant-pagination-item-active')?.textContent === '2');
    const first = page.locator('.keepalive-cache-div.active tr.ant-table-row').first();
    const key = (await first.getAttribute('data-row-key')) as string;
    await first.locator('button[aria-label="Sửa đơn"]').click();
    await page.waitForSelector('[id^="thongTinChiTietDon_"]');
    assert.ok(page.url().endsWith('/them-moi/' + key));
    assert.equal(await page.evaluate(() => (window as any).__marker), 'm1', 'không được tải lại trang');
    assert.ok((await page.locator(`.keepalive-cache-div:not(.active) tr.ant-table-row[data-row-key="${key}"]`).count()) > 0, 'danh sách phải còn trong DOM (keep-alive)');
    ok('mock_edit 2: Sửa đơn ở trang 2 → pushState, không reload, danh sách còn ẩn trong DOM');
    await page.locator('button[aria-label="Quay lại"]:visible').first().click();
    await page.waitForSelector(`.keepalive-cache-div.active tr.ant-table-row[data-row-key="${key}"]`);
    assert.equal(await page.locator('.keepalive-cache-div.active .ant-pagination-item-active').textContent(), '2');
    assert.equal(await page.evaluate(() => (window as any).__marker), 'm1');
    ok('mock_edit 3: Quay lại → đúng trang 2, không reload');
    // 4. clicks
    const c = await clicksNow();
    assert.ok(c.some((x) => x.aria === 'Sửa đơn') && c.some((x) => x.aria === 'Quay lại'));
    await ctl('__clicks_reset'); assert.deepEqual(await clicksNow(), []);
    ok('mock_edit 4: /__clicks ghi và /__clicks_reset xóa');
    // 5. modal
    await ctl('__leave_modal?value=1');
    await page.locator('.keepalive-cache-div.active tr.ant-table-row').first().locator('button[aria-label="Sửa đơn"]').click();
    await page.waitForSelector('[id^="thongTinChiTietDon_"]');
    await page.locator('button[aria-label="Quay lại"]:visible').first().click();
    await page.waitForSelector('.ant-modal');
    assert.ok(page.url().includes('/them-moi/'));
    await ctl('__leave_modal?value=0');
    ok('mock_edit 5: /__leave_modal hiện .ant-modal và ở lại trang sửa');
  });
  await resetMockEdit();
  await withPage(async (page) => {
    await toList(page);
    await ctl('__no_back_button?value=1');
    await page.locator('.keepalive-cache-div.active tr.ant-table-row').first().locator('button[aria-label="Sửa đơn"]').click();
    await page.waitForSelector('[id^="thongTinChiTietDon_"]');
    assert.equal(await page.locator('button[aria-label="Quay lại"]:visible').count(), 0, 'nút Quay lại phải ẩn');
    await ctl('__no_history?value=1');
    await page.goBack();
    await page.waitForTimeout(600);
    assert.ok((await page.locator('.edit-page [id^="thongTinChiTietDon_"]').count()) > 0, 'popstate bị vô hiệu: vẫn ở nội dung trang sửa');
    ok('mock_edit 6: /__no_back_button ẩn nút; /__no_history làm lùi lịch sử không đổi trang');
  });
  await resetMockEdit();
}

if (include('don_open')) {
  const filesDon = fs.readdirSync(path.join(import.meta.dirname, '..', 'src', 'steps')).filter((x) => /^don(?:_|\.)/.test(x) && x.endsWith('.ts'));
  const forbiddenCalls = /\.(?:click|dblclick|tap|check|uncheck|selectOption|fill|type|press)\s*\(/;
  const hits: string[] = [];
  for (const file of filesDon) fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'steps', file), 'utf8').split(/\r?\n/).forEach((line, index) => { if (forbiddenCalls.test(line)) hits.push(`${file}:${index + 1}: ${line.trim()}`); });
  assert.deepEqual(hits, [], `Step đơn không được click trực tiếp:\n${hits.join('\n')}`);
  ok('don_open f: mã step đơn không có thao tác tương tác trực tiếp');

  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false, noticeRetryDelaysMs: [200, 400, 800] });
  resetBadLogins();
  await resetMockEdit();

  // a. theo index, maDon, rowKey
  {
    let m = mark(); let st = await runFlow(donFlow('don-a1', { index: 12 }));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const uuid = openedKey(m); assert.ok(uuid, 'phải có uuid đơn đã mở');
    m = mark(); st = await runFlow(donFlow('don-a2', { maDon: '98812' }));
    assert.equal(st.last?.status, 'ok'); assert.equal(openedKey(m), uuid, 'maDon 98812 phải là cùng đơn với index 12');
    m = mark(); st = await runFlow(donFlow('don-a3', { rowKey: uuid }));
    assert.equal(st.last?.status, 'ok'); assert.equal(openedKey(m), uuid);
    const c = await clicksNow(); assert.equal(c.filter((x) => x.aria === 'Sửa đơn').length, 3, 'mỗi lần chạy đúng một click Sửa đơn');
    ok('don_open a: mở đơn theo index, maDon, rowKey → đúng đơn, đúng URL');
  }
  // b+c. đơn ở trang 2, quay lại đúng trang; hàng mồi ẩn không bị bấm
  {
    await ctl('__clicks_reset');
    const m = mark(); const st = await runFlow(donFlow('don-b', { index: 12 }, true));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(has(m, (e) => /Quay lại danh sách: dùng nút Quay lại/.test(e.msg)));
    assert.ok(!has(m, (e) => /không thành công/.test(e.msg) && /Quay lại danh sách/.test(e.msg)));
    ok('don_open b: đơn ở trang 2 → quay lại đúng tab/trang, thấy lại hàng theo data-row-key');
    await ctl('__clicks_reset');
    const st2 = await runFlow(donFlow('don-c', { index: 0 }, true));
    assert.equal(st2.last?.status, 'ok', JSON.stringify(st2.last));
    const c = await clicksNow();
    assert.equal(c.filter((x) => x.aria === 'Sửa đơn').length, 1, 'hàng mồi (ẩn, trùng data-row-key) không được bấm');
    ok('don_open c: hàng mồi keep-alive ẩn trùng data-row-key không bị bấm');
  }
  // d. hết phiên khi mở trang sửa
  {
    await ctl('__clicks_reset'); await ctl('__edit_expire?value=1');
    const loginsBefore = mock.stats.logins; const m = mark();
    const st = await runFlow(donFlow('don-d', { index: 3 }));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(mock.stats.logins > loginsBefore, 'phải đăng nhập lại');
    const keys = since(m).map((e) => /Đã mở đơn ([\w-]+)\./.exec(e.msg)?.[1]).filter(Boolean);
    assert.ok(keys.length >= 1 && new Set(keys).size === 1, 'mở lại ĐÚNG một đơn');
    ok('don_open d: hết phiên ở trang sửa → đăng nhập lại, mở lại đúng đơn');
  }
  // e. safeClick từ chối nút cấm trên cả hai fixture
  {
    const { safeClick } = await import('../src/steps/guard');
    const settings = loadSettings();
    const ctxStub: any = { settings: { ...settings, readOnlyGuard: true } };
    const targets: Array<[string, (pg: import('playwright').Page) => import('playwright').Locator]> = [
      ['Lưu thông tin', (pg) => pg.locator('button', { hasText: /^\s*Lưu thông tin\s*$/ })],
      ['Lưu và tạo văn bản', (pg) => pg.locator('button', { hasText: 'Lưu và tạo văn bản' })],
      ['Chọn làm đơn trùng', (pg) => pg.locator('button', { hasText: 'Chọn làm đơn trùng' })],
      ['Hủy trùng', (pg) => pg.locator('button', { hasText: 'Hủy trùng' })],
      ['Lấy thông tin', (pg) => pg.locator('button', { hasText: 'Lấy thông tin' })],
      ['Chuyển cho', (pg) => pg.locator('button', { hasText: /Chuyển cho/ })],
      ['Thêm mới', (pg) => pg.locator('button', { hasText: /Thêm mới/ })],
      ['OCR lại', (pg) => pg.locator('button', { hasText: /OCR lại/i })],
      ['Tải file', (pg) => pg.locator('button', { hasText: /Tải file/i })],
      ['nút .star', (pg) => pg.locator('button.star')],
      ['Sửa (khối người đứng đơn)', (pg) => pg.locator('button', { hasText: /^\s*Sửa\s*$/ })],
    ];
    const missing: string[] = []; let tried = 0;
    for (const fx of ['trung', 'tra-lai']) {
      await ctl(`__edit_fixture?value=${fx}`);
      await withPage(async (pg) => {
        await pg.goto(mock.base + 'quan-ly-don/them-moi/11111111-2222-3333-4444-555555555555');
        await pg.waitForSelector('[id^="thongTin"]');
        for (const [label, loc] of targets) {
          const l = loc(pg); const n = await l.count();
          if (!n) { missing.push(`${fx}: ${label}`); continue; }
          await ctl('__clicks_reset');
          await assert.rejects(() => safeClick(ctxStub, l.first(), { allow: ['Sửa đơn'] }), (e: any) => e?.code === 'forbidden_click', `${fx}: '${label}' phải bị chặn`);
          assert.equal((await clicksNow()).length, 0, `${fx}: không được có click vào '${label}'`);
          tried++;
        }
      });
    }
    assert.ok(tried >= 8, `chỉ thử được ${tried} nút`);
    await ctl('__edit_fixture?value=trung');
    ok(`don_open e: safeClick chặn ${tried} nút cấm trên hai fixture (không có trong fixture: ${missing.join('; ') || 'không'})`);
  }
  // g. hộp thoại khi rời trang
  {
    await resetMockEdit(); await ctl('__leave_modal?value=1');
    const m = mark(); const st = await runFlow(donFlow('don-g', { index: 2 }, true));
    assert.equal(st.last?.status, 'failed');
    assert.ok(has(m, (e) => /hộp thoại xác nhận/.test(e.msg) && e.kind === 'work'));
    const c = await clicksNow(); assert.ok(!c.some((x) => x.modal), 'không được bấm gì trong hộp thoại');
    assert.ok(since(m).some((e) => /chẩn đoán/.test(e.msg)), 'phải có chẩn đoán/ảnh chụp');
    ok('don_open g: modal rời trang → unexpected_modal, không bấm trong modal, có chẩn đoán');
  }
  // g2. popup lỗi hệ thống đã có trong danh mục → chỉ bấm "Bỏ qua"
  {
    await resetMockEdit(); await ctl('__err_popup?value=1'); await ctl('__clicks_reset');
    const m = mark(); const st = await runFlow(donFlow('don-g2', { index: 2 }, true));
    await ctl('__err_popup?value=0');
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const c = await clicksNow(); assert.ok(c.some((x) => x.modal && x.text === 'Bỏ qua'), 'phải bấm Bỏ qua');
    assert.ok(!c.some((x) => x.text === 'Gửi lỗi'), 'không được bấm Gửi lỗi');
    assert.ok(has(m, (e) => /Hộp thoại của hệ thống/.test(e.msg)));
    assert.ok(fs.readFileSync(files.modalsSeen, 'utf8').includes('Hệ thống vừa gặp lỗi'));
    ok('don_open g2: popup "Hệ thống vừa gặp lỗi" → chỉ bấm Bỏ qua, ghi modals-seen');
  }
  // h. toast
  {
    let m: ReturnType<typeof mark>; let st;
    await resetMockEdit(); await ctl('__edit_toast?text=' + encodeURIComponent('Không thể tải file pdf'));
    m = mark(); st = await runFlow(donFlow('don-h2', { index: 1 }));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(fs.readFileSync(files.noticesSeen, 'utf8').includes('Không thể tải file pdf'));
    ok('don_open h: toast chỉ được ghi nhận (notices-seen), không làm hỏng bước');
  }
  // i. ba đường lùi
  {
    await resetMockEdit(); await ctl('__no_back_button?value=1');
    let m = mark(); let st = await runFlow(donFlow('don-i1', { index: 4 }, true));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(has(m, (e) => /dùng lịch sử trình duyệt/.test(e.msg)));
    ok('don_open i1: không có nút Quay lại → goBack, thấy lại hàng');
    await resetMockEdit(); await ctl('__no_back_button?value=1'); await ctl('__no_history?value=1');
    m = mark(); st = await runFlow(donFlow('don-i2', { index: 4 }, true));
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(has(m, (e) => /mở lại danh sách/.test(e.msg)));
    ok('don_open i2: goBack vô hiệu → open_menu + select_tab + trang, thấy lại hàng');
    await resetMockEdit(); await ctl('__no_back_button?value=1'); await ctl('__no_history?value=1'); await ctl('__blank_after_edit?value=1'); mock.setHideMenu('hard');
    m = mark(); st = await runFlow(donFlow('don-i3', { index: 4 }, true));
    assert.equal(st.last?.status, 'failed', 'cả ba đường cùng hỏng phải báo lỗi, không báo thành công');
    assert.ok(has(m, (e) => e.kind === 'work' && e.level === 'error'));
    assert.ok(!has(m, (e) => /Đã quay lại danh sách/.test(e.msg)));
    await resetMockEdit();
    ok('don_open i3: cả ba đường cùng thất bại → lỗi công việc rõ ràng, không treo, không báo thành công');
  }
}

async function fixturePage<T>(name: 'trung' | 'tra-lai', fn: (page: import('playwright').Page) => Promise<T>, mutate?: (page: import('playwright').Page) => Promise<void>): Promise<T> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({
    executablePath: process.env.QLTA_BROWSER_PATH || undefined,
    channel: process.env.QLTA_BROWSER_PATH ? undefined : (process.env.QLTA_TEST_CHANNEL || undefined),
  });
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', `edit-don-${name}.html`), 'utf8'));
    if (mutate) await mutate(page);
    return await fn(page);
  } finally { await browser.close(); }
}

if (include('don_read')) {
  const { dumpPage, parseDon } = await import('../src/steps/don_read');
  const { chuanHoaTen } = await import('../src/util/ten');
  // a. fixture trung
  const trung = await fixturePage('trung', async (pg) => parseDon(await dumpPage(pg)));
  assert.equal(trung.outcome, 'ok'); const d = trung.don;
  assert.equal(d.loaiForm, 'gdt_tt'); assert.equal(d.tieuDe.loaiHinhDon, 'Đơn đề nghị GĐT/TT'); assert.equal(d.tieuDe.maDon, '100001');
  assert.equal(d.thongTinChung.hinhThucNhan, 'Điện tử'); assert.equal(d.banAn.loaiQdBa, 'Bản án'); assert.equal(d.banAn.capXetXu, 'Phúc thẩm');
  assert.deepEqual(d.banAn.ngayBanAnQd, { iso: '2025-12-10', raw: '10/12/2025' });
  assert.equal(d.banAn.coThoiHanKN.value, 'KHONG_XAC_DINH'); assert.equal(d.banAn.coThoiHanKN.heThongGoiYRaw, 'BA_NAM');
  assert.ok(d.banAn.idDonTrung); assert.match(d.banAn.thongTinDonTrung, /Hệ thống đã tự chọn đơn trùng/);
  assert.equal(d.xuLy.noiChuyenDen, 'Nội bộ'); assert.equal(d.xuLy.trangThaiDon, 'Đơn đủ điều kiện'); assert.equal(d.xuLy.trangThaiThuLyDon, 'Đã thụ lý');
  assert.match(d.thanhTienTrinh.tomTatKetQuaDaLuu, /Nội bộ · Đơn đủ điều kiện · Đã thụ lý/); assert.equal(d.thanhTienTrinh.daXuLy, true);
  assert.equal(d.nguoiThamGiaToTung.nguyenDon.length, 1); assert.equal(d.nguoiThamGiaToTung.biDon.length, 1); assert.equal(d.nguoiThamGiaToTung.nguoiCoQuyenLoiNghiaVu.length, 0);
  assert.equal(d.nguoiDungDon.length, 1); assert.equal(d.nguoiDungDon[0].hoTenChuanHoa, 'Lê Văn Mẫu A'); assert.equal(d.canhBao.length, 0);
  ok('don_read a: fixture GĐT/TT đọc đúng các trường tối thiểu');
  // b. tra-lai
  const tl = await fixturePage('tra-lai', async (pg) => parseDon(await dumpPage(pg)));
  assert.equal(tl.outcome, 'ok'); const t = tl.don;
  assert.equal(t.loaiForm, 'khieu_nai_to_cao'); assert.equal(t.khieuNai.loaiDonKNTC.value, 'DON_KHIEUNAI'); assert.equal(t.khieuNai.lanGiaiQuyetKhieuNai.value, '2');
  assert.equal(t.xuLy.noiChuyenDen, 'Trả lại đơn'); assert.equal(t.xuLy.lyDoTraLaiDon, 'Trả lại khiếu nại cuối cùng (lần 2)'); assert.match(t.thanhTienTrinh.tomTatKetQuaDaLuu, /Trả lại đơn/);
  ok('don_read b: fixture khiếu nại tố cáo đọc đúng, nhận ra Trả lại đơn');
  // c. lưu noiDung.text vào hồ sơ cục bộ, không lộ số điện thoại và không rò nội dung ra ngoài hồ sơ
  const MARK = 'NOIDUNGBIMAT-XYZ-123';
  const withMarker = await fixturePage('tra-lai', async (pg) => parseDon(await dumpPage(pg)), async (pg) => { await pg.evaluate((m) => { (document.getElementById('thongTinChiTietDon_noiDung') as HTMLTextAreaElement).value = m; }, MARK); });
  const json = JSON.stringify(withMarker.don);
  assert.equal(withMarker.don.noiDung.text, MARK);
  assert.ok(!json.includes('0900'), 'số điện thoại không được nằm trong kết quả');
  assert.equal(withMarker.don.noiDung.doDai, MARK.length); assert.match(withMarker.don.noiDung.hashSha256, /^[0-9a-f]{64}$/);
  ok('don_read c: lưu noiDung.text kèm độ dài/hash (chỉ ở hồ sơ cục bộ), không lộ số điện thoại');
  // d. thiếu trường
  const thieu = await fixturePage('trung', async (pg) => parseDon(await dumpPage(pg)), async (pg) => { await pg.evaluate(() => document.getElementById('thongTinBanAn_soBanAnQd')?.closest('.ant-form-item')?.remove()); });
  assert.equal(thieu.don.banAn.soBanAnQd, null); assert.ok(thieu.don.canhBao.some((x: string) => /thongTinBanAn_soBanAnQd/.test(x))); assert.equal(thieu.don.banAn.capXetXu, 'Phúc thẩm');
  ok('don_read d: thiếu một ô → trường null + cảnh báo, các trường khác vẫn đọc');
  // e. form lạ
  const la = await fixturePage('trung', async (pg) => parseDon(await dumpPage(pg)), async (pg) => { await pg.evaluate(() => { const el = document.querySelector('.app-page-container-title-with-back'); if (el) el.textContent = 'Chỉnh sửa Đơn phản ánh kiến nghị - Mã đơn: 1 - Người đứng đơn: A'; }); });
  assert.equal(la.outcome, 'unsupported_form');
  ok('don_read e: loại đơn lạ → unsupported_form, không đoán');
  // g. chuanHoaTen (đủ ca nằm ở test/ten.unit.ts); kiểm nhanh cầu nối
  assert.equal(chuanHoaTen('Ông Nguyễn Bà Hà').hoTenChuanHoa, 'Nguyễn Bà Hà');
  ok('don_read g: chuanHoaTen không cắt nhầm chữ "Bà" trong tên');
  // h. khối người đứng đơn trống -> dự phòng nguoiGuiDon + lưu nguoiLienQuanIds + cảnh báo
  const trongNguoi = await fixturePage('trung', async (pg) => parseDon(await dumpPage(pg)), async (pg) => {
    await pg.evaluate(() => {
      document.querySelectorAll('[id^="nguoiLienQuan_dsNguoiDungDon_"]').forEach((el) => { (el as HTMLInputElement).value = ''; });
      const extra = document.createElement('input');
      extra.id = 'nguoiLienQuan_khac_tenMau';
      extra.value = 'BI-MAT-KHONG-GHI-GIA-TRI';
      document.querySelector('.don-edit-page')?.appendChild(extra);
    });
  });
  assert.equal(trongNguoi.outcome, 'ok');
  assert.equal(trongNguoi.don.nguoiDungDon[0].nguon, 'nguoiGuiDon');
  assert.ok(trongNguoi.don.canhBao.includes('khối người đứng đơn trống/không đọc được'));
  assert.ok(Array.isArray(trongNguoi.don.nguoiLienQuanIds) && trongNguoi.don.nguoiLienQuanIds.includes('nguoiLienQuan_khac_tenMau'));
  assert.ok(!JSON.stringify(trongNguoi.don).includes('BI-MAT-KHONG-GHI-GIA-TRI'), 'nguoiLienQuanIds chỉ ghi mã ô, không ghi giá trị');
  ok('don_read h: khối người đứng đơn trống → dự phòng nguoiGuiDon, ghi mã ô nguoiLienQuan_ và cảnh báo');
}

if (include('don_related')) {
  const { dumpPage } = await import('../src/steps/don_read');
  const { parseRelated, parseThongTinDon } = await import('../src/steps/don_related');
  const rel = await fixturePage('trung', async (pg) => parseRelated((await dumpPage(pg)).tables));
  assert.equal(rel.banAn.length, 4); assert.equal(rel.banAn[0].deNghiXemXet, true); assert.equal(rel.banAn[0].soBanAn, '49/2025/XX-PT'); assert.deepEqual(rel.banAn[3].ngayBanAn, { iso: '2025-08-06', raw: '06/08/2025' });
  assert.equal(rel.ketQuaGiaiQuyet.length, 1); assert.equal(rel.ketQuaGiaiQuyet[0].loaiKetQua, 'Quyết định kháng nghị'); assert.equal(rel.ketQuaGiaiQuyet[0].nguoiDungDon.daiDienUyQuyenCho, 'Nguyễn Thị Giả Một');
  assert.equal(rel.don.length, 17);
  const chon = rel.don.filter((x: any) => x.thaoTac.dangDuocChonLamTrung); assert.equal(chon.length, 1); assert.equal(chon[0].thaoTac.maDonTrung, '09D00000001'); assert.equal(chon[0].tag, 'Thụ lý mới trùng thẩm phán'); assert.equal(chon[0].soThuLy, '175'); assert.equal(chon[0].thamPhan, 'Đinh Thị Mẫu M');
  const tags = rel.don.map((x: any) => x.tag); assert.ok(tags.includes('Thụ lý mới') && tags.includes('Đã thụ lý') && tags.includes('Đơn chưa đủ điều kiện'));
  const chua: any = rel.don.find((x: any) => x.tag === 'Đơn chưa đủ điều kiện'); assert.ok(chua.thaoTac.nutHienCo.some((b: string) => /^Chuyển cho /.test(b))); assert.equal(chua.chuyenDen.trangThai, 'chua_chuyen');
  const moi: any = rel.don.find((x: any) => x.tag === 'Thụ lý mới'); assert.equal(moi.soThuLy, '68'); assert.deepEqual(moi.ngayThuLy, { iso: '2026-03-09', raw: '09/03/2026' }); assert.equal(moi.baQd.so, '49/2025/XX-PT'); assert.equal(moi.baQd.toaAn, 'Tòa án nhân dân tỉnh Tỉnh Mẫu');
  assert.ok(rel.don.some((x: any) => x.soHieu === null), 'có hàng không có Số hiệu'); assert.ok(rel.don.some((x: any) => /^Thi hành án/.test(x.nguoiDungDon.goc)));
  assert.ok(rel.don.every((x: any) => !x.diaChi || !/0900/.test(x.diaChi)), 'địa chỉ không chứa số điện thoại'); assert.ok(rel.don.every((x: any) => x.chuaPhanTich.length === 0));
  ok('don_related a: fixture GĐT/TT → 4 bản án, 1 kết quả, 17 đơn liên quan; đúng 1 hàng đang chọn trùng; tag/số TL/thẩm phán/nút đúng');
  const tl = await fixturePage('tra-lai', async (pg) => parseRelated((await dumpPage(pg)).tables));
  assert.equal(tl.banAn.length, 0); assert.equal(tl.ketQuaGiaiQuyet.length, 1); assert.equal(tl.ketQuaGiaiQuyet[0].loaiKetQua, 'Trả đơn'); assert.equal(tl.don.length, 0);
  ok('don_related b: fixture khiếu nại tố cáo → bản án rỗng, 1 kết quả "Trả đơn", đơn liên quan rỗng');
  const lạ = parseThongTinDon('Số hiệu: 12 Ngày nhận: 01/02/2026\nNhãn lạ: giá trị bí ẩn\nThủ tục giải quyết: Giám đốc thẩm\nGhi chú: Thẩm phán: A đã nhận\nKQ GQ:');
  assert.ok(lạ.chuaPhanTich.some((x) => /Nhãn lạ/.test(x))); assert.equal(lạ.thuTucGiaiQuyet, 'Giám đốc thẩm'); assert.match(lạ.ghiChu ?? '', /Thẩm phán: A đã nhận/); assert.equal(lạ.thamPhan, null);
  ok('don_related d: nhãn lạ vào chuaPhanTich, không mất dữ liệu; "Thẩm phán:" nằm trong ghi chú không bị tách nhầm');
  const { maskRecord } = await import('../scripts/mask-record');
  const rec = { meta: { runId: 'r' }, don: { tieuDe: { maDon: '100001' }, nguoiDungDon: [{ hoTenGoc: 'Lê Văn Mẫu A', khoaSoSanh: 'lê văn mẫu a' }] }, lienQuan: { don: rel.don }, ketQua: rel.ketQuaGiaiQuyet };
  const masked = JSON.stringify(maskRecord(rec));
  const secrets = new Set<string>(); const collect = (v: any) => { if (Array.isArray(v)) v.forEach(collect); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
  collect(rec);
  for (const x of rel.don) { secrets.add(x.nguoiDungDon.goc); if (x.diaChi) secrets.add(x.diaChi); secrets.add(x.rowKey as string); if (x.ghiChu) secrets.add(x.ghiChu); if (x.nguoiNhap) secrets.add(x.nguoiNhap); if (x.thamPhan) secrets.add(x.thamPhan); }
  secrets.add('Lê Văn Mẫu A'); secrets.add('Giả Một');
  for (const sct of secrets) assert.ok(!masked.includes(sct), `còn lộ: ${sct.slice(0, 30)}`);
  assert.ok(masked.includes('Giám đốc thẩm') && masked.includes('Thụ lý mới'), 'giữ lại các nhãn cấu trúc');
  ok('don_related g: mask-record che hết họ tên/địa chỉ/mã/ghi chú, giữ cấu trúc và nhãn trạng thái');
}

if (include('m2a_flow')) {
  updateSettings({ username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false, stepTimeoutMs: 6000, noticeRetryDelaysMs: [200, 400, 800] });
  resetBadLogins(); await resetMockEdit();
  const { dirs } = await import('../src/paths');
  const runDir = (runId: string) => path.join(dirs.runs, runId);
  const readRecords = (runId: string) => { const d = path.join(runDir(runId), 'don'); return fs.existsSync(d) ? fs.readdirSync(d) : []; };
  // flow mặc định
  {
    const m = mark(); const st = await runFlow('m2a-doc-tung-don');
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const runId = st.last!.runId; const recs = readRecords(runId);
    assert.equal(recs.length, 3, 'mặc định max=3 → 3 hồ sơ');
    const rec = JSON.parse(fs.readFileSync(path.join(runDir(runId), 'don', recs[0]), 'utf8'));
    assert.equal(rec.don.loaiForm, 'gdt_tt'); assert.equal(rec.lienQuan.don.length, 17); assert.equal(rec.lienQuan.banAn.length, 4); assert.equal(rec.meta.runId, runId); assert.ok(!/code=|token/.test(rec.meta.url));
    const text = JSON.stringify(rec); assert.ok(!/(?<![0-9a-f])0\d{3}[. ]\d{3}[. ]\d{3}/.test(text), 'hồ sơ không có số điện thoại (UUID fixture có chuỗi 0900.000.000 dính sau chữ hex: bỏ qua)');
    const sum = JSON.parse(fs.readFileSync(path.join(runDir(runId), 'don-summary.json'), 'utf8')); assert.equal(sum.length, 3);
    const logText = since(m).map((e) => e.msg).join('\n');
    for (const secret of ['Lê Văn Mẫu A', 'Khu phố Xóm Mẫu', '0900.000.000', 'Trần Văn Giả Hai']) assert.ok(!logText.includes(secret) && !JSON.stringify(sum).includes(secret), `lộ dữ liệu cá nhân: ${secret}`);
    assert.equal((await clicksNow()).filter((x) => /Chọn làm đơn trùng|Hủy trùng|Lấy thông tin|Chuyển cho|Lưu/.test(x.text + x.aria)).length, 0, 'không có click nào vào nút ghi/thao tác');
    ok('m2a_flow a: flow mặc định tạo 3 hồ sơ đúng, không có họ tên/số điện thoại trong nhật ký/tóm tắt, không bấm nút ghi');
  }
  // một đơn lỗi
  {
    await resetMockEdit(); await ctl('__edit_broken?n=1');
    const st = await runFlow('m2a-doc-tung-don'); assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const runId = st.last!.runId; const items = JSON.parse(fs.readFileSync(path.join(runDir(runId), 'items.json'), 'utf8'));
    assert.equal(items.filter((x: any) => x.status === 'skipped_error').length, 1); assert.equal(items.filter((x: any) => x.status === 'ok').length, 2);
    assert.equal(readRecords(runId).length, 2);
    ok('m2a_flow b: một đơn lỗi → skipped_error, hai đơn còn lại vẫn có hồ sơ');
  }
  // hết phiên giữa chừng
  {
    await resetMockEdit(); await ctl('__edit_expire?value=1');
    const before = mock.stats.logins; const st = await runFlow('m2a-doc-tung-don'); assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(mock.stats.logins > before, 'phải đăng nhập lại');
    const runId = st.last!.runId; const recs = readRecords(runId); assert.equal(recs.length, 3); assert.equal(new Set(recs).size, 3, 'không trùng/thiếu');
    ok('m2a_flow c: hết phiên giữa chừng → đăng nhập lại, đơn hiện tại đọc lại, đủ 3 hồ sơ không trùng');
  }
  // bộ chặn chỉ-đọc tắt → từ chối chạy
  {
    const setGuard = (v: boolean) => { loadSettings().readOnlyGuard = v; }; // người dùng thật chỉ đổi được bằng cách sửa file settings.json rồi khởi động lại
    setGuard(false);
    const m = mark(); const started = runner.start('m2a-doc-tung-don'); assert.ok(started.ok);
    for (let i = 0; i < 600 && runner.getStatus().state === 'running'; i++) await new Promise((x) => setTimeout(x, 100));
    setGuard(true);
    const st = runner.getStatus();
    assert.equal(st.state, 'needs_attention', 'tắt bộ chặn chỉ-đọc thì mọi đơn bị từ chối → bộ ngắt mạch dừng lượt chạy');
    assert.equal(readRecords(st.last?.runId ?? st.runId ?? '').length, 0);
    assert.ok(has(m, (e) => /readOnlyGuard/.test(e.msg)));
    ok('m2a_flow d: tắt readOnlyGuard → flow từ chối chạy, không có hồ sơ');
  }
  // e. m2a-lam-moi-ca: làm mới ca cũ theo UUID trực tiếp
  {
    const { listFlows, seedFlows } = await import('../src/flows');
    seedFlows();
    assert.ok(listFlows().some((f) => f.id === 'm2a-lam-moi-ca' && f.valid), 'm2a-lam-moi-ca phải có mặt trong danh sách quy trình giao diện');
    const resetCases = () => { fs.rmSync(dirs.cases, { recursive: true, force: true }); fs.mkdirSync(dirs.cases, { recursive: true }); };
    const u1 = '11111111-1111-4111-8111-111111111101';
    const u2 = '11111111-1111-4111-8111-111111111102';
    const u3 = '11111111-1111-4111-8111-111111111103';
    const u4 = '11111111-1111-4111-8111-111111111104'; // ca mới sẵn (don-read/2 + có text)
    const oldCase = (id: string, ma: string, tab: string) => ({
      meta: { docLuc: '2026-11-20T00:00:00.000Z', phienBanBoDoc: 'don-read/1' },
      don: { urlDonId: id, tieuDe: { maDon: ma }, noiDung: { doDai: 10, co: true, hashSha256: 'a'.repeat(64) } },
      soCa: { tab, laySauTuRun: 'run-cu-01', ghiChuGoc: 'giữ nguyên' },
    });

    // (a) + (f) + (g) + (h): 3 ca cũ + 1 ca mới sẵn + 1 file hỏng; làm mới xong có noiDung.text, _cu không bị ghi đè lần 2, không bấm Lưu/Xóa/Sửa/Xem, không lộ tên/nội dung
    resetCases();
    for (const [id, ma, tab] of [[u1, '98901', 'da-xu-ly'], [u2, '98902', 'dang-xu-ly'], [u3, '98903', 'da-xu-ly']] as const) {
      fs.writeFileSync(path.join(dirs.cases, `${id}.json`), JSON.stringify(oldCase(id, ma, tab), null, 2));
    }
    fs.writeFileSync(path.join(dirs.cases, `${u4}.json`), JSON.stringify({
      meta: { docLuc: '2026-11-26T00:00:00.000Z', phienBanBoDoc: 'don-read/2' },
      don: { urlDonId: u4, tieuDe: { maDon: '98904' }, noiDung: { doDai: 8, co: true, hashSha256: 'b'.repeat(64), text: 'đã mới' } },
      soCa: { tab: 'da-xu-ly', laySauTuRun: 'run-moi-san' },
    }, null, 2));
    fs.writeFileSync(path.join(dirs.cases, 'hong.json'), '{ json hong');

    await resetMockEdit();
    await ctl('__clicks_reset');
    let m = mark();
    let st = await runFlow('m2a-lam-moi-ca');
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const logText = since(m).map((e) => e.msg).join('\n');
    assert.ok(logText.includes('Có 4 ca; chọn 3 ca cần làm mới.'), `Phải bỏ qua ca mới ${u4} và cảnh báo file hỏng: ${logText}`);
    for (const id of [u1, u2, u3]) {
      const updated = JSON.parse(fs.readFileSync(path.join(dirs.cases, `${id}.json`), 'utf8'));
      const backup = JSON.parse(fs.readFileSync(path.join(dirs.cases, '_cu', `${id}.json`), 'utf8'));
      assert.equal(updated.meta.phienBanBoDoc, 'don-read/2');
      assert.equal(updated.don.noiDung.text, '[nội dung đơn đã bỏ]');
      assert.equal(updated.soCa.tab, id === u2 ? 'dang-xu-ly' : 'da-xu-ly');
      assert.equal(updated.soCa.ghiChuGoc, 'giữ nguyên');
      assert.ok(updated.soCa.lamMoiLuc);
      assert.equal(updated.soCa.laySauTuRun, st.last!.runId);
      assert.equal(backup.meta.phienBanBoDoc, 'don-read/1');
      assert.equal(backup.don.noiDung.text, undefined);
    }
    const u4After = JSON.parse(fs.readFileSync(path.join(dirs.cases, `${u4}.json`), 'utf8'));
    assert.equal(u4After.soCa.laySauTuRun, 'run-moi-san', 'ca đã có phiên bản mới + text không bị ghi đè');
    assert.ok(!fs.existsSync(path.join(dirs.cases, '_cu', `${u4}.json`)));
    // Chạy lại với chiCaCu=false (flow tùy chỉnh) không ghi đè bản sao lưu _cu cũ
    saveFlowText('m2a-lam-moi-ca-tat-ca', JSON.stringify({
      id: 'm2a-lam-moi-ca-tat-ca', name: 'Test chiCaCu false',
      steps: [
        { id: 'dn', action: 'login', next: { ok: 'lk' } },
        { id: 'lk', action: 'liet_ke_ca_da_luu', params: { chiCaCu: false, max: 1 }, next: { ok: 'md' } },
        { id: 'md', action: 'foreach', params: { over: 'rows', as: 'item', keyOf: 'rowKey', max: 1, steps: ['mo', 'doc', 'lq', 'luu'] }, next: { ok: null } },
        { id: 'mo', action: 'open_don_url' }, { id: 'doc', action: 'read_don' }, { id: 'lq', action: 'read_related' },
        { id: 'luu', action: 'luu_ho_so', params: { soCa: true, ghiDe: true } },
      ],
    }));
    const stRe = await runFlow('m2a-lam-moi-ca-tat-ca');
    assert.equal(stRe.last?.status, 'ok');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.cases, '_cu', `${u1}.json`), 'utf8')).meta.phienBanBoDoc, 'don-read/1', 'bản sao lưu _cu lần đầu không bị ghi đè');

    const clicks = await clicksNow();
    assert.equal(clicks.filter((x) => /Lưu|Xóa|Sửa|Xem|Chọn làm đơn trùng|Hủy trùng|Lấy thông tin|Chuyển cho/.test(x.text + x.aria)).length, 0, 'không được bấm nút ghi hoặc Xem');
    const sum = JSON.parse(fs.readFileSync(path.join(runDir(st.last!.runId), 'don-summary.json'), 'utf8'));
    for (const secret of ['Lê Văn Mẫu A', 'Khu phố Xóm Mẫu', '0900.000.000', 'Trần Văn Giả Hai', '[nội dung đơn đã bỏ]']) {
      assert.ok(!logText.includes(secret) && !JSON.stringify(sum).includes(secret), `lộ dữ liệu nhạy cảm: ${secret}`);
    }
    ok('m2a_flow e1: làm mới 3 ca cũ thành công, sao lưu _cu không ghi đè, giữ soCa gốc, bỏ qua ca mới, không bấm nút cấm, không lộ tên/nội dung');

    // (b) một uuid không tồn tại -> skipped_error, hai ca còn lại vẫn làm mới
    resetCases();
    for (const [id, ma] of [[u1, '98901'], [u2, '98902'], [u3, '98903']] as const) {
      fs.writeFileSync(path.join(dirs.cases, `${id}.json`), JSON.stringify(oldCase(id, ma, 'da-xu-ly'), null, 2));
    }
    await resetMockEdit();
    await ctl(`__edit_missing?uuids=${u2}`);
    st = await runFlow('m2a-lam-moi-ca');
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    const itemsMissing = JSON.parse(fs.readFileSync(path.join(runDir(st.last!.runId), 'items.json'), 'utf8'));
    assert.equal(itemsMissing.filter((x: any) => x.status === 'skipped_error').length, 1);
    assert.equal(itemsMissing.filter((x: any) => x.status === 'ok').length, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.cases, `${u2}.json`), 'utf8')).meta.phienBanBoDoc, 'don-read/1', 'ca lỗi không bị ghi đè');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.cases, `${u1}.json`), 'utf8')).meta.phienBanBoDoc, 'don-read/2');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.cases, `${u3}.json`), 'utf8')).meta.phienBanBoDoc, 'don-read/2');
    ok('m2a_flow e2: UUID không tồn tại → skipped_error không ghi đè, 2 ca còn lại làm mới bình thường');

    // (c) + (d) hết phiên giữa chừng + popup "Hệ thống vừa gặp lỗi" -> đăng nhập lại & bấm đúng "Bỏ qua"
    resetCases();
    for (const [id, ma] of [[u1, '98901'], [u2, '98902'], [u3, '98903']] as const) {
      fs.writeFileSync(path.join(dirs.cases, `${id}.json`), JSON.stringify(oldCase(id, ma, 'da-xu-ly'), null, 2));
    }
    await resetMockEdit();
    await ctl('__clicks_reset');
    await ctl('__edit_expire?value=1');
    await ctl('__err_popup_on_load?value=1');
    const loginsBefore = mock.stats.logins;
    st = await runFlow('m2a-lam-moi-ca');
    assert.equal(st.last?.status, 'ok', JSON.stringify(st.last));
    assert.ok(mock.stats.logins > loginsBefore, 'hết phiên khi làm mới ca phải đăng nhập lại');
    const cPopup = await clicksNow();
    assert.ok(cPopup.some((x) => x.modal && x.text === 'Bỏ qua'), 'popup hệ thống phải bấm đúng Bỏ qua');
    assert.ok(!cPopup.some((x) => x.text === 'Gửi lỗi'), 'không được bấm Gửi lỗi');
    for (const id of [u1, u2, u3]) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.cases, `${id}.json`), 'utf8')).meta.phienBanBoDoc, 'don-read/2');
    }
    ok('m2a_flow e3: hết phiên giữa chừng đăng nhập lại + popup hệ thống bấm đúng "Bỏ qua", đủ 3 ca');

    // (e) readOnlyGuard tắt -> từ chối chạy
    resetCases();
    fs.writeFileSync(path.join(dirs.cases, `${u1}.json`), JSON.stringify(oldCase(u1, '98901', 'da-xu-ly'), null, 2));
    loadSettings().readOnlyGuard = false;
    m = mark();
    const denied = runner.start('m2a-lam-moi-ca');
    assert.ok(denied.ok);
    for (let i = 0; i < 600 && runner.getStatus().state === 'running'; i++) await new Promise((x) => setTimeout(x, 100));
    loadSettings().readOnlyGuard = true;
    assert.equal(runner.getStatus().state, 'needs_attention');
    assert.ok(has(m, (e) => /readOnlyGuard/.test(e.msg)));
    ok('m2a_flow e4: tắt readOnlyGuard → m2a-lam-moi-ca từ chối chạy');
    resetCases();
  }
}

if (include('telegram')) {
  const { parseTelegramIntent, telegramBot } = await import('../src/telegram');
  // 1. Phân tích ý định tiếng Việt + bộ câu lệnh tùy chỉnh
  {
    assert.deepEqual(parseTelegramIntent('kiểm tra tôi có bao nhiêu văn bản chờ ký').kind, 'flow');
    assert.equal((parseTelegramIntent('kiểm tra tôi có bao nhiêu văn bản chờ ký') as any).flowId, 'tg-kiem-tra-cho-ky');
    assert.equal((parseTelegramIntent('đơn chờ xử lý') as any).flowId, 'tg-kiem-tra-cho-xu-ly');
    assert.equal((parseTelegramIntent('kiểm tra tất cả') as any).flowId, 'tg-bao-cao-tong-hop');
    assert.equal(parseTelegramIntent('/trangthai').kind, 'status');
    assert.equal(parseTelegramIntent('/dung').kind, 'stop');
    const custom = [{ triggers: ['/docdon', 'đọc từng đơn'], flowId: 'm2a-doc-tung-don', label: 'Đọc từng đơn' }];
    assert.equal((parseTelegramIntent('/docdon', custom) as any).flowId, 'm2a-doc-tung-don');
    assert.equal((parseTelegramIntent('chạy đọc từng đơn giúp tôi', custom) as any).flowId, 'm2a-doc-tung-don');
    ok('telegram a: nhận diện đúng lệnh tiếng Việt, slash command và bộ câu lệnh tùy chỉnh');
  }

  // Mock Telegram Bot API cục bộ
  const TG_TOKEN = '123456:FAKE-TELEGRAM-TOKEN-SECRET';
  const MY_CHAT = '99887766';
  const BAD_CHAT = '11111111';
  const tgUpdates: Array<{ update_id: number; message: { message_id: number; text: string; chat: { id: string } } }> = [];
  const tgSent: Array<{ method: string; chatId: string; text?: string; caption?: string; photoBytes?: number; markup?: any }> = [];
  let nextUpd = 1;
  const pushMsg = (text: string, chatId = MY_CHAT) => {
    const id = nextUpd++;
    tgUpdates.push({ update_id: id, message: { message_id: id, text, chat: { id: chatId } } });
  };
  const pushCallback = (data: string, chatId = MY_CHAT) => {
    const id = nextUpd++;
    (tgUpdates as any[]).push({ update_id: id, callback_query: { id: 'cb' + id, data, message: { message_id: 1, chat: { id: chatId } } } });
  };
  const tgServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    if (!url.pathname.startsWith(`/bot${TG_TOKEN}/`)) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }));
      return;
    }
    const method = url.pathname.slice(`/bot${TG_TOKEN}/`.length);
    if (method === 'getUpdates') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const off = Number(body.offset ?? 0);
      const list = tgUpdates.filter((u) => u.update_id >= off);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: list }));
      return;
    }
    if (method === 'sendMessage') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      tgSent.push({ method, chatId: String(body.chat_id), text: body.text });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: Date.now() } }));
      return;
    }
    if (method === 'sendPhoto') {
      const s = raw.toString('latin1');
      const chatM = /name="chat_id"\r\n\r\n([^\r\n]+)/.exec(s);
      const capM = /name="caption"\r\n\r\n([\s\S]*?)\r\n--/.exec(s);
      const caption = capM ? Buffer.from(capM[1], 'latin1').toString('utf8') : '';
      const pngIdx = raw.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const mkM = /name="reply_markup"\r\n\r\n([\s\S]*?)\r\n--/.exec(s);
      const markup = mkM ? JSON.parse(Buffer.from(mkM[1], 'latin1').toString('utf8')) : undefined;
      tgSent.push({ method, chatId: chatM?.[1] ?? '', caption, photoBytes: pngIdx >= 0 ? raw.length - pngIdx : 0, markup });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: Date.now() } }));
      return;
    }
    if (method === 'answerCallbackQuery') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: true }));
      return;
    }
    if (method === 'sendChatAction') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: true }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => tgServer.listen(0, '127.0.0.1', () => r()));
  const tgPort = (tgServer.address() as { port: number }).port;
  process.env.QLTA_TG_POLL_SEC = '0';

  try {
    const { startServer, TOKEN } = await import('../src/server');
    const srv = await startServer(0);
    const putSettings = async (body: unknown) => {
      const r = await fetch(`http://127.0.0.1:${srv.port}/api/settings`, {
        method: 'PUT',
        headers: { 'x-qlta-token': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200);
      return r.json();
    };

    try {
      // 2. Lưu cấu hình Telegram (kèm bộ câu lệnh tùy chỉnh) qua API: token không lộ ra publicSettings hay nhật ký
      const mSet = mark();
      const customCmds = [
        { triggers: ['/kiemtra', 'kiểm tra tất cả'], flowId: 'tg-bao-cao-tong-hop', label: 'Kiểm tra tất cả' },
        { triggers: ['/vanban', 'văn bản chờ ký'], flowId: 'tg-kiem-tra-cho-ky', label: 'Kiểm tra văn bản chờ ký' },
        { triggers: ['/don', '/tonghop_don', 'đơn chờ xử lý'], flowId: 'tg-kiem-tra-cho-xu-ly', label: 'Kiểm tra đơn chờ xử lý' },
      ];
      const pub = await putSettings({
        username: MOCK_USER, password: MOCK_PASS, keepBrowserOpenAfterRun: false,
        telegramEnabled: true, telegramBotToken: TG_TOKEN, telegramChatId: MY_CHAT,
        telegramApiBaseUrl: `http://127.0.0.1:${tgPort}`,
        telegramCommands: customCmds,
      });
      assert.equal(pub.hasTelegramToken, true);
      assert.equal(pub.telegramBotTokenEnc, undefined);
      assert.equal(pub.telegramBotToken, undefined);
      assert.equal(pub.telegramCommands.length, 3);
      assert.ok(!since(mSet).some((e) => JSON.stringify(e).includes(TG_TOKEN)), 'không được ghi Bot Token vào nhật ký');
      ok('telegram b: lưu Bot Token mã hóa và bộ câu lệnh tùy chỉnh, không lộ qua API hay nhật ký');

      const waitFor = async (pred: () => boolean, msg: string, timeoutMs = 25000) => {
        const end = Date.now() + timeoutMs;
        while (Date.now() < end) {
          if (pred()) return;
          await new Promise((r) => setTimeout(r, 100));
        }
        assert.fail(`Hết thời gian chờ: ${msg}. tgSent=${JSON.stringify(tgSent)}`);
      };

      // 3. Tin nhắn từ Chat ID lạ bị bỏ qua; tin nhắn từ Chat ID hợp lệ chạy kiểm tra văn bản chờ ký (0 văn bản)
      mock.resetListScenario();
      mock.setVanBanWaitingCount(0);
      resetBadLogins();
      pushMsg('kiểm tra tôi có bao nhiêu văn bản chờ ký', BAD_CHAT);
      await new Promise((r) => setTimeout(r, 350));
      assert.equal(tgSent.length, 0, 'không được trả lời Chat ID lạ');

      pushMsg('kiểm tra tôi có bao nhiêu văn bản chờ ký', MY_CHAT);
      await waitFor(() => tgSent.some((x) => x.method === 'sendPhoto' && x.caption === 'Văn bản chờ ký: 0 văn bản') && runner.getStatus().state === 'idle', 'báo cáo 0 văn bản chờ ký');
      const photo0 = tgSent.find((x) => x.method === 'sendPhoto' && x.caption === 'Văn bản chờ ký: 0 văn bản')!;
      assert.ok((photo0.photoBytes ?? 0) > 100, 'phải đính kèm ảnh PNG');
      ok('telegram c: bỏ qua Chat ID lạ, trả đúng "Văn bản chờ ký: 0 văn bản" kèm ảnh');

      // 4. Quy trình tổng hợp sau khi đăng nhập: báo cả Đơn chờ xử lý (22) và Văn bản chờ ký (3) kèm ảnh + có hết phiên giữa chừng
      tgSent.length = 0;
      mock.setVanBanWaitingCount(3);
      mock.expireAll();
      const stAll = await runFlow('tg-bao-cao-tong-hop');
      assert.equal(stAll.last?.status, 'ok', JSON.stringify(stAll.last));
      assert.ok(tgSent.some((x) => x.method === 'sendPhoto' && x.caption === 'Đơn chờ xử lý: 22 đơn' && (x.photoBytes ?? 0) > 100));
      assert.ok(tgSent.some((x) => x.method === 'sendPhoto' && x.caption === 'Văn bản chờ ký: 3 văn bản' && (x.photoBytes ?? 0) > 100));
      ok('telegram d: flow tổng hợp báo đúng cả đơn chờ xử lý (22) và văn bản chờ ký (3) kèm ảnh');

      // 5. Khi đang bận chạy lượt khác, yêu cầu mới từ Telegram (dùng lệnh tùy chỉnh /tonghop_don) tự xếp hàng chạy nối tiếp
      tgSent.length = 0;
      mock.setListDelay(600);
      const started = runner.start('m1-duyet-danh-sach');
      assert.ok(started.ok);
      pushMsg('/tonghop_don', MY_CHAT);
      pushMsg('kiểm tra tôi có bao nhiêu văn bản chờ ký', MY_CHAT);
      await waitFor(
        () =>
          tgSent.some((x) => x.method === 'sendPhoto' && x.caption === 'Đơn chờ xử lý: 22 đơn') &&
          tgSent.some((x) => x.method === 'sendPhoto' && x.caption === 'Văn bản chờ ký: 3 văn bản') &&
          runner.getStatus().state === 'idle',
        'xếp hàng chạy nối tiếp 2 yêu cầu Telegram',
        85000,
      );
      assert.ok(tgSent.some((x) => x.method === 'sendMessage' && /xếp hàng/.test(x.text ?? '')), 'phải báo đã xếp hàng');
      ok('telegram e: tự xếp hàng và chạy nối tiếp khi máy đang bận');

      // 6. Hộp thoại lạ: gửi ảnh + nút về Telegram, bấm theo lựa chọn, nhớ cho lần sau
      tgSent.length = 0;
      mock.resetListScenario(); resetBadLogins(); await resetMockEdit(); await ctl('__leave_modal?value=1');
      try { fs.rmSync(files.modalsUser, { force: true }); } catch { /* không có */ }
      process.env.QLTA_MODAL_ASK_MS = '60000';
      const done6 = runFlow(donFlow('tg-modal', { index: 2 }, true));
      await waitFor(() => tgSent.some((x) => x.method === 'sendPhoto' && x.markup), 'ảnh hộp thoại lạ kèm nút', 60000);
      const ask = tgSent.find((x) => x.method === 'sendPhoto' && x.markup)!;
      const labels = ask.markup.inline_keyboard.map((r: any) => r[0].text);
      assert.deepEqual(labels, ['Ở lại', 'Rời đi', 'Dừng, không bấm gì']);
      assert.ok((ask.photoBytes ?? 0) > 100);
      pushCallback(ask.markup.inline_keyboard[1][0].callback_data, BAD_CHAT);
      await new Promise((r) => setTimeout(r, 1500));
      pushCallback(ask.markup.inline_keyboard[1][0].callback_data);
      const st6 = await done6;
      await ctl('__leave_modal?value=0');
      assert.equal(st6.last?.status, 'ok', JSON.stringify(st6.last));
      const learned = JSON.parse(fs.readFileSync(files.modalsUser, 'utf8'));
      assert.equal(learned.length, 1); assert.equal(learned[0].button, 'Rời đi');
      ok('telegram f: hộp thoại lạ → ảnh + nút Telegram, chat lạ bị bỏ qua, bấm đúng nút đã chọn và lưu quy tắc học được');
    } finally {
      await telegramBot.stop();
      telegramBot.resetForTest();
      updateSettings({ telegramEnabled: false, keepBrowserOpenAfterRun: false });
      srv.close();
    }
  } finally {
    await new Promise<void>((r) => { tgServer.closeAllConnections?.(); tgServer.close(() => r()); });
  }
}

await mock.close();
console.log(`\n[E2E${group ? `:${group}` : ''}] ${passed} kiểm thử đạt.\nDữ liệu tạm: ${tmp}`);
