/**
 * "e-QLTA giả" để kiểm thử mà không cần vào hệ thống thật:
 *  - /sso/login: trang đăng nhập tập trung (CCCD + mật khẩu), sai thì báo lỗi, đúng thì cấp phiên rồi chuyển về /qla/
 *  - /qla/...: khung ứng dụng; /qla/quan-ly-don/danh-sach-don: bảng có DOM sao theo bản chụp thật
 *    (tab radio antd, bảng, phân trang, spinner), dữ liệu hoàn toàn giả.
 *  - /__expire: giả lập hết phiên; hết phiên cũng có thể kích hoạt sau N lần gọi API.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';

export const MOCK_USER = '001234567890';
export const MOCK_PASS = 'Matkhau@123';
const PAGE_SIZE = 10;

const row = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'row-template.html'), 'utf8');

const NAMES = ['Nguyễn Văn An', 'Trần Thị Bình', 'Lê Văn Cường', 'Phạm Thị Dung', 'Hoàng Văn Em', 'Công ty TNHH Mộc Lan', 'Đỗ Thị Hoa', 'Vũ Văn Khánh'];
const COURTS = ['TAND tỉnh Thử Nghiệm', 'TAND Khu vực 3, Hà Nội', 'Tòa án nhân dân cấp cao tại Đà Nẵng'];

interface Don { id: string; ma: string; ten: string; status: 'CHO_XU_LY' | 'DANG_XU_LY' | 'LANH_DAO_TRA_LAI'; i: number }

function makeData(): Don[] {
  const out: Don[] = [];
  for (let i = 0; i < 22; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'CHO_XU_LY', i });
  for (let i = 22; i < 30; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'DANG_XU_LY', i });
  for (let i = 30; i < 33; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'LANH_DAO_TRA_LAI', i });
  return out;
}

function renderRow(d: Don, stt: number): string {
  const late = d.i % 3 === 0;
  const dd = (n: number) => `${String(1 + (n % 27)).padStart(2, '0')}/0${1 + (n % 9)}/2026`;
  const map: Record<string, string> = {
    rowKey: d.id, stt: String(stt), nguoiGui: d.ten, diaChi: `Số ${d.i + 1}, Phố Thử, Hà Nội`,
    ngayTrenDon: dd(d.i), ngayToaNhan: dd(d.i + 1), maDon: d.ma, soHieu: `TN-20261117-${(0xa0000 + d.i * 977).toString(16).toUpperCase()}`,
    hinhThucDon: 'Đơn đề nghị GĐT/TT', hinhThucTiepNhan: d.i % 2 ? 'Bưu điện' : 'Điện tử',
    quaHanTag: late ? '<span class="ant-tag ant-tag-red"><span>⚠</span><span>Đơn đã vượt quá hạn giải quyết</span></span>' : '',
    han: `${dd(d.i + 2).replace('/2026', '/2029')} (còn ${800 + d.i} ngày)`,
    soBa: `${100 + d.i}/2026/DS-PT`, ngayBa: dd(d.i), toaBa: COURTS[d.i % COURTS.length], thuTuc: 'Giám đốc thẩm',
  };
  return row.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => map[k] ?? '');
}

const SHELL_MENU = `<aside class="ant-layout-sider"><ul class="ant-menu" role="menu"><li data-menu-id="a">Trang chủ</li><li data-menu-id="b">Quản lý đơn</li></ul></aside>`;

function appPage(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>e-QLTA (giả)</title><style>.ant-pagination-disabled{opacity:.4}.ant-spin{display:none}.ant-spin-spinning{display:block}</style></head>
<body><div class="ant-layout">${SHELL_MENU}<main>${body}</main></div></body></html>`;
}

const LIST_BODY = `
<h2>Đơn đề nghị GĐT/TT</h2>
<div id="counters"></div>
<div class="ant-radio-group">
  <label class="ant-radio-wrapper ant-radio-wrapper-checked"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="tab" value="TAT_CA" checked></span><span>Tất cả</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="tab" value="CHO_XU_LY"></span><span>Chờ xử lý</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="tab" value="LANH_DAO_TRA_LAI"></span><span>Lãnh đạo trả lại</span></label>
</div>
<div class="ant-spin ant-spin-spinning" id="spin">Đang tải…</div>
<table class="ant-table-container"><thead><tr><th>STT</th><th>Thông tin người gửi</th><th>Thông tin đơn</th><th>Số đơn</th><th>Thông tin giải quyết</th><th>Xử lý / Sửa</th><th>Thao tác</th></tr></thead>
<tbody class="ant-table-tbody" id="tb"></tbody></table>
<div id="empty" class="ant-empty" style="display:none">Không có dữ liệu</div>
<ul class="ant-pagination"><li class="ant-pagination-prev ant-pagination-disabled"><button class="ant-pagination-item-link">‹</button></li>
<li class="ant-pagination-next ant-pagination-disabled"><button class="ant-pagination-item-link">›</button></li></ul>
<script>
let tab='TAT_CA', page=1, total=0;
const q=(s)=>document.querySelector(s);
async function load(){
  q('#spin').classList.add('ant-spin-spinning');
  const r=await fetch('/qla/api/don?tab='+tab+'&page='+page);
  if(r.status===401){ location.href='/sso/login'; return; }
  const j=await r.json();
  q('#tb').innerHTML=j.rows.join('');
  q('#counters').textContent='Tổng số ('+j.counters.all+') Đơn của tôi ('+j.counters.mine+') Chờ xử lý ('+j.counters.wait+') Đang xử lý ('+j.counters.doing+') Đã xử lý (4582)';
  q('#empty').style.display=j.rows.length?'none':'block';
  total=j.total; const pages=Math.max(1,Math.ceil(total/${PAGE_SIZE}));
  q('.ant-pagination-prev').classList.toggle('ant-pagination-disabled', page<=1);
  q('.ant-pagination-next').classList.toggle('ant-pagination-disabled', page>=pages);
  q('#spin').classList.remove('ant-spin-spinning');
}
document.querySelectorAll('label.ant-radio-wrapper').forEach(l=>l.addEventListener('click',()=>{
  const v=l.querySelector('input').value; if(v===tab) return;
  document.querySelectorAll('label.ant-radio-wrapper').forEach(x=>x.classList.remove('ant-radio-wrapper-checked'));
  l.classList.add('ant-radio-wrapper-checked'); tab=v; page=1; load();
}));
q('.ant-pagination-next button').addEventListener('click',()=>{ if(q('.ant-pagination-next').classList.contains('ant-pagination-disabled')) return; page++; load(); });
load();
</script>`;

export interface Mock {
  port: number;
  base: string;
  stats: { logins: number; badLogins: number; apiCalls: number; expiries: number; ssoHits: number };
  expireAll(): void;
  expireAfterApiCalls(n: number): void;
  setBlank(b: boolean): void;
  close(): Promise<void>;
}

export function startMock(port = 0): Promise<Mock> {
  const sessions = new Set<string>();
  const data = makeData();
  const stats = { logins: 0, badLogins: 0, apiCalls: 0, expiries: 0, ssoHits: 0 };
  let expireAt = 0;
  let blank = false;

  const sid = (req: http.IncomingMessage) => /(?:^|;\s*)mock_sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const authed = (req: http.IncomingMessage) => { const s = sid(req); return !!s && sessions.has(s); };
  const redirect = (res: http.ServerResponse, to: string, cookie?: string) => {
    res.writeHead(302, { location: to, ...(cookie ? { 'set-cookie': cookie } : {}) }); res.end();
  };
  const html = (res: http.ServerResponse, body: string, code = 200) => {
    res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(body);
  };
  const loginPage = (err = '') => `<!doctype html><html><head><meta charset="utf-8"><title>Đăng nhập tập trung</title></head><body>
<h1>Hệ thống đăng nhập tập trung</h1>${err ? `<div role="alert" class="error">${err}</div>` : ''}
<form method="post" action="/sso/login"><label>Số CCCD</label><input type="text" name="cccd" placeholder="Nhập số CCCD">
<label>Mật khẩu</label><input type="password" name="pw"><button type="submit">Đăng nhập</button></form></body></html>`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;

    if (p === '/__expire') { sessions.clear(); stats.expiries++; res.end('ok'); return; }

    if (p === '/sso/login') {
      stats.ssoHits++;
      if (req.method === 'POST') {
        const body = await new Promise<string>((r) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => r(s)); });
        const f = new URLSearchParams(body);
        if (f.get('cccd') === MOCK_USER && f.get('pw') === MOCK_PASS) {
          const id = crypto.randomUUID(); sessions.add(id); stats.logins++;
          return redirect(res, '/qla/callback?code=abc123&state=xyz', `mock_sid=${id}; Path=/; HttpOnly`);
        }
        stats.badLogins++;
        return html(res, loginPage('Số CCCD hoặc mật khẩu không đúng.'));
      }
      return html(res, loginPage());
    }

    if (p === '/qla/api/don') {
      if (!authed(req)) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return; }
      stats.apiCalls++;
      if (expireAt && stats.apiCalls >= expireAt) { sessions.clear(); stats.expiries++; expireAt = 0; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"expired"}'); return; }
      const tab = url.searchParams.get('tab') ?? 'TAT_CA';
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
      const list = blank ? [] : data.filter((d) => tab === 'TAT_CA' || d.status === tab);
      const slice = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      await new Promise((r) => setTimeout(r, 250)); // độ trễ mạng giả
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        total: list.length,
        counters: { all: 294318, mine: 4634, wait: blank ? 0 : 22, doing: 8 },
        rows: slice.map((d, k) => renderRow(d, (page - 1) * PAGE_SIZE + k + 1)),
      }));
      return;
    }

    if (p.startsWith('/qla/')) {
      if (!authed(req)) return redirect(res, '/sso/login?redirect=' + encodeURIComponent(p));
      if (p === '/qla/callback') return redirect(res, '/qla/');
      if (p === '/qla/quan-ly-don/danh-sach-don') return html(res, appPage(LIST_BODY));
      return html(res, appPage('<h2>Trang chủ</h2>'));
    }
    res.writeHead(404).end('not found');
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const actual = (server.address() as { port: number }).port;
      resolve({
        port: actual, base: `http://127.0.0.1:${actual}/qla/`, stats,
        expireAll: () => { sessions.clear(); stats.expiries++; },
        expireAfterApiCalls: (n) => { expireAt = stats.apiCalls + n; },
        setBlank: (b) => { blank = b; },
        close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMock(Number(process.env.PORT ?? 5050));
  console.log(`Mock e-QLTA: ${m.base}  (CCCD ${MOCK_USER} / mật khẩu ${MOCK_PASS})`);
}
