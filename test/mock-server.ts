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
const editTrung = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'edit-don-trung.html'), 'utf8');
const editTraLai = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'edit-don-tra-lai.html'), 'utf8');
const fixtureBody = (html: string) => /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;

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

/**
 * Khung ứng dụng một-trang (SPA) giống bản thật:
 *  - menu bên trái kiểu cha-con: các mục con CHỈ được vẽ sau khi bấm mở cấp cha (aria-expanded),
 *  - mục lá có data-menu-id = "rc-menu-uuid-xxxx-1-" + route,
 *  - trang đang xem nằm trong div.keepalive-cache-div.active, kèm một trang cũ bị ẩn chứa hàng "mồi" (decoy),
 *  - tab antd (data-node-key) + bộ lọc radio + bảng + phân trang.
 */
const APP_SHELL = `<!doctype html><html><head><meta charset="utf-8"><title>e-QLTA (giả)</title>
<style>.ant-pagination-disabled{opacity:.4}.ant-spin{display:none}.ant-spin-spinning{display:block}.ant-menu-sub li{padding-left:12px}</style></head>
<body><!--HIDE--><div class="ant-layout"><aside><div class="sidebar-menu-scroll" id="menu"></div></aside><main id="main"></main></div>
<script>
const TREE=[
 {t:'Kho học liệu',route:'/hoc-lieu'},
 {t:'Trang chủ',children:[{t:'Trang chủ',route:'/dashboard'}]},
 {t:'Đơn - HCTP',children:[{t:'Tiếp nhận & thụ lý',children:[{t:'Quản lý đơn',id:'/quan-ly-don',badge:4,children:[
   {t:'Đơn đề nghị GĐT/TT',badge:4,route:'/quan-ly-don/danh-sach-don'},{t:'Danh sách văn bản',route:'/quan-ly-don/danh-sach-van-ban'}]}]}]}
];
const UUID='rc-menu-uuid-08944-1-', open=new Set();
const cur=()=>location.pathname.replace(/^\\/qla/,'').replace(/\\/+$/,'')||'/dashboard';
function ancestors(nodes,route,trail){ for(const n of nodes){ if(n.route===route) return trail; if(n.children){ const r=ancestors(n.children,route,[...trail,n.t]); if(r) return r; } } return null; }
const badge=(n)=>n.badge?'<span class="ant-badge"><sup class="ant-badge-count" title="'+n.badge+'">'+n.badge+'</sup></span>':'';
function nodes(list,depth){ return '<ul class="ant-menu '+(depth?'ant-menu-sub':'ant-menu-root')+' ant-menu-inline" role="menu" data-menu-list="true">'+list.map(n=> n.children
  ? '<li class="ant-menu-submenu ant-menu-submenu-inline'+(open.has(n.t)?' ant-menu-submenu-open':'')+'" role="none"><div role="menuitem" class="ant-menu-submenu-title" aria-expanded="'+open.has(n.t)+'" aria-haspopup="true" data-menu-id="'+UUID+(n.id||'')+'" data-t="'+n.t+'"><span><span>'+n.t+'</span>'+badge(n)+'</span><i class="ant-menu-submenu-arrow"></i></div>'+(open.has(n.t)?nodes(n.children,depth+1):'')+'</li>'
  : '<li class="ant-menu-item'+(cur()===n.route?' ant-menu-item-selected':'')+'" role="menuitem" data-menu-id="'+UUID+n.route+'" data-route="'+n.route+'"><span class="ant-menu-title-content"><span>'+n.t+'</span>'+badge(n)+'</span></li>').join('')+'</ul>'; }
const drawMenu=()=>{ document.getElementById('menu').innerHTML=nodes(TREE,0); };
document.addEventListener('click',(e)=>{
  const sub=e.target.closest('.ant-menu-submenu-title'); if(sub){ const t=sub.dataset.t; open.has(t)?open.delete(t):open.add(t); drawMenu(); return; }
  const it=e.target.closest('li.ant-menu-item'); if(it){ history.pushState({},'','/qla'+it.dataset.route); render(); }
});
const DECOY='<div class="keepalive-cache-div" style="display:none"><table><tbody><tr class="ant-table-row" data-row-key="decoy-1"><td>hàng của trang cũ đang bị ẩn</td></tr></tbody></table></div>';
function render(){
  (ancestors(TREE,cur(),[])||[]).forEach(t=>open.add(t)); drawMenu();
  const main=document.getElementById('main');
  if(cur()==='/quan-ly-don/danh-sach-don'){ main.innerHTML=DECOY+'<div class="keepalive-cache-div active" data-cache-key="/quan-ly-don/danh-sach-don">'+LIST+'</div>'; initList(); }
  else main.innerHTML=DECOY+'<div class="keepalive-cache-div active"><h2>'+cur()+'</h2></div>';
}
const LIST=\`
<div class="ant-tabs ant-tabs-top"><div role="tablist" class="ant-tabs-nav"><div class="ant-tabs-nav-list" id="tabs"></div></div></div>
<div class="ant-radio-group" aria-label="Lọc trong tab theo trạng thái">
  <label class="ant-radio-wrapper ant-radio-wrapper-checked"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="TAT_CA" checked></span><span>Tất cả</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="CHO_XU_LY"></span><span>Chờ xử lý</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="LANH_DAO_TRA_LAI"></span><span>Lãnh đạo trả lại</span></label>
</div>
<div class="ant-spin ant-spin-spinning" id="spin">Đang tải…</div>
<table class="ant-table-container"><thead><tr><th>STT</th><th>Thông tin người gửi</th><th>Thông tin đơn</th><th>Số đơn</th><th>Thông tin giải quyết</th><th>Xử lý / Sửa</th><th>Thao tác</th></tr></thead>
<tbody class="ant-table-tbody" id="tb"></tbody></table>
<div id="empty" class="ant-empty" style="display:none">Không có dữ liệu</div>
<ul class="ant-pagination"><li class="ant-pagination-prev ant-pagination-disabled"><button class="ant-pagination-item-link">‹</button></li>
<li class="ant-pagination-next ant-pagination-disabled"><button class="ant-pagination-item-link">›</button></li></ul>\`;
function initList(){
  let tab='tong-so', radio='TAT_CA', page=1, counters={all:0,mine:0,wait:0,doing:0};
  const q=(s)=>document.querySelector('.keepalive-cache-div.active '+s);
  const TABS=[['tong-so','Tổng số','all'],['don-cua-toi','Đơn của tôi','mine'],['cho-xu-ly','Chờ xử lý','wait'],['dang-xu-ly','Đang xử lý','doing'],['da-xu-ly','Đã xử lý',null]];
  const drawTabs=()=>{ q('#tabs').innerHTML=TABS.map(([k,l,c])=>'<div data-node-key="'+k+'" class="ant-tabs-tab'+(k===tab?' ant-tabs-tab-active':'')+'"><div role="tab" aria-selected="'+(k===tab)+'" class="ant-tabs-tab-btn"><span>'+l+(c&&counters[c]!==null?' ('+counters[c]+')':'')+'</span></div></div>').join(''); };
  async function load(){
    q('#spin').classList.add('ant-spin-spinning');
    const r=await fetch('/qla/api/don?tab='+tab+'&radio='+radio+'&page='+page);
    if(r.status===401){ location.href='/sso/login'; return; }
    if(!r.ok){ return; }
    const j=await r.json(); counters=j.counters;
    q('#tb').innerHTML=j.rows.join(''); drawTabs();
    q('#empty').style.display=j.rows.length?'none':'block';
    const pages=Math.max(1,Math.ceil(j.total/${PAGE_SIZE}));
    q('.ant-pagination-prev').classList.toggle('ant-pagination-disabled', page<=1);
    q('.ant-pagination-next').classList.toggle('ant-pagination-disabled', page>=pages);
    q('#spin').classList.remove('ant-spin-spinning');
  }
  q('#tabs').addEventListener('click',(e)=>{ const t=e.target.closest('.ant-tabs-tab'); if(!t||t.dataset.nodeKey===tab) return; tab=t.dataset.nodeKey; page=1; drawTabs(); load(); });
  document.querySelectorAll('.keepalive-cache-div.active label.ant-radio-wrapper').forEach(l=>l.addEventListener('click',()=>{
    const v=l.querySelector('input').value; if(v===radio) return;
    document.querySelectorAll('.keepalive-cache-div.active label.ant-radio-wrapper').forEach(x=>x.classList.remove('ant-radio-wrapper-checked'));
    l.classList.add('ant-radio-wrapper-checked'); radio=v; page=1; load();
  }));
  q('.ant-pagination-next button').addEventListener('click',()=>{ if(q('.ant-pagination-next').classList.contains('ant-pagination-disabled')) return; page++; load(); });
  drawTabs(); load();
}
function visionToast(level,text,ms){ const host=document.querySelector('.ant-message')||Object.assign(document.createElement('div'),{className:'ant-message ant-message-top'}); if(!host.parentNode) document.body.appendChild(host); const n=document.createElement('div'); n.className='ant-message-notice ant-message-notice-'+level; n.innerHTML='<div class="ant-message-notice-content"><div class="ant-message-custom-content ant-message-'+level+'"><span></span></div></div>'; n.querySelector('span').textContent=text; host.appendChild(n); setTimeout(()=>n.remove(),ms||3000); }
setInterval(async()=>{ try { const r=await fetch('/__toast-pop'); const x=await r.json(); (x.items||[]).forEach((n)=>visionToast(n.level,n.text,n.ms)); } catch {} },200);
window.addEventListener('popstate',render); render();
</script></body></html>`;

export interface Mock {
  port: number;
  base: string;
  stats: { logins: number; badLogins: number; apiCalls: number; expiries: number; ssoHits: number };
  expireAll(): void;
  expireAfterApiCalls(n: number): void;
  setBlank(b: boolean): void;
  setHideMenu(m: 'none' | 'toggle' | 'hard'): void;
  setListDelay(ms: number): void;
  setWaitingCount(n: number): void;
  setEmptyButCounter(n: number): void;
  setCounterMissing(b: boolean): void;
  resetListScenario(): void;
  injectToast(level: string, text: string, ms?: number): void;
  failApi(n: number, status?: number): void;
  close(): Promise<void>;
}

export function startMock(port = 0): Promise<Mock> {
  const sessions = new Set<string>();
  const data = makeData();
  const stats = { logins: 0, badLogins: 0, apiCalls: 0, expiries: 0, ssoHits: 0 };
  let expireAt = 0;
  let blank = false;
  let hideMenu: 'none' | 'toggle' | 'hard' = 'none';
  let apiFailures = 0; let apiFailureStatus = 503; const toasts: Array<{ level: string; text: string; ms: number }> = [];
  let listDelayMs = 250; let emptyButCounter: number | null = null; let counterMissing = false; let waitingCount = 22;
  let editFixture: 'trung' | 'tra-lai' = 'trung'; let leaveModal = false; let noBackButton = false; let noHistory = false;
  const clicks: Array<{ text: string; aria: string; at: number; modal: boolean }> = [];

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
    if (p === '/__toast') { toasts.push({ level: url.searchParams.get('level') ?? 'error', text: url.searchParams.get('text') ?? '', ms: Number(url.searchParams.get('ms') ?? 3000) }); res.end('ok'); return; }
    if (p === '/__toast-pop') { const items = toasts.splice(0); res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ items })); return; }
    if (p === '/__api_fail') { apiFailures = Math.max(0, Number(url.searchParams.get('n') ?? 0)); apiFailureStatus = Number(url.searchParams.get('status') ?? 503); res.end('ok'); return; }
    if (p === '/__list_delay') { listDelayMs = Math.max(0, Number(url.searchParams.get('ms') ?? 0)); res.end('ok'); return; }
    if (p === '/__list_empty_but_counter') { emptyButCounter = Math.max(0, Number(url.searchParams.get('n') ?? 4)); res.end('ok'); return; }
    if (p === '/__counter_missing') { counterMissing = true; res.end('ok'); return; }
    if (p === '/__edit_fixture') { editFixture = url.searchParams.get('value') === 'tra-lai' || url.searchParams.get('fixture') === 'tra-lai' ? 'tra-lai' : 'trung'; res.end('ok'); return; }
    if (p === '/__leave_modal') { leaveModal = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__no_back_button') { noBackButton = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__no_history') { noHistory = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__clicks') { if (req.method === 'POST') { let body = ''; for await (const c of req) body += c; try { clicks.push(JSON.parse(body)); } catch {} res.end('ok'); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(clicks)); return; }
    if (p === '/__clicks_reset') { clicks.length = 0; res.end('ok'); return; }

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
      if (apiFailures-- > 0) { toasts.push({ level: 'error', text: 'Máy chủ phản hồi chậm. Vui lòng thử lại.', ms: 3000 }); res.writeHead(apiFailureStatus, { 'content-type': 'application/json' }); res.end('{"error":"temporary"}'); return; }
      if (expireAt && stats.apiCalls >= expireAt) { sessions.clear(); stats.expiries++; expireAt = 0; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"expired"}'); return; }
      const tab = url.searchParams.get('tab') ?? 'tong-so';
      const radio = url.searchParams.get('radio') ?? 'TAT_CA';
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
      const byTab = (d: Don) => tab === 'cho-xu-ly' ? d.status === 'CHO_XU_LY' : tab === 'dang-xu-ly' ? d.status === 'DANG_XU_LY' : tab === 'da-xu-ly' ? false : true;
      const list = blank || emptyButCounter !== null ? [] : data.filter((d) => byTab(d) && (radio === 'TAT_CA' || d.status === radio)).filter((d) => tab !== 'cho-xu-ly' || d.i < waitingCount);
      const slice = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      await new Promise((r) => setTimeout(r, listDelayMs)); // độ trễ mạng giả
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        total: list.length,
        counters: { all: counterMissing ? null : 294318, mine: counterMissing ? null : 4634, wait: counterMissing ? null : (emptyButCounter ?? (blank ? 0 : waitingCount)), doing: counterMissing ? null : 8 },
        rows: slice.map((d, k) => renderRow(d, (page - 1) * PAGE_SIZE + k + 1)),
      }));
      return;
    }

    if (p.startsWith('/qla/')) {
      if (!authed(req)) return redirect(res, '/sso/login?redirect=' + encodeURIComponent(p));
      if (p === '/qla/callback') return redirect(res, '/qla/');
      const hide = hideMenu === 'none' ? '' : '<style>aside{display:none}</style>' +
        (hideMenu === 'toggle' ? '<header><button class="ant-layout-sider-trigger" onclick="document.querySelector(\'aside\').style.display=\'block\'">≡</button></header>' : '');
      const edit = /^\/qla\/quan-ly-don\/them-moi\/([\w-]+)$/.exec(p);
      if (edit) {
        const raw = fixtureBody(editFixture === 'trung' ? editTrung : editTraLai).replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, edit[1]);
        const shell = `<!doctype html><html><head><meta charset="utf-8"><title>Mock sửa đơn</title></head><body><div class="keepalive-cache-div" style="display:none" data-cache-key="/qla/quan-ly-don/danh-sach-don"></div><div class="keepalive-cache-div active">${raw}</div><script>window.__navCount=0;${noHistory ? 'history.back=()=>{};' : ''}document.addEventListener('click',e=>{const x=e.target.closest('button,a');if(!x)return;fetch('/__clicks',{method:'POST',body:JSON.stringify({text:(x.innerText||'').trim(),aria:x.getAttribute('aria-label')||'',at:Date.now(),modal:!!x.closest('.ant-modal')})}).catch(()=>{});if(x.getAttribute('aria-label')==='Quay lại'){e.preventDefault();${leaveModal ? "document.body.insertAdjacentHTML('beforeend','<div class=\\\"ant-modal\\\">thay đổi chưa lưu…<button>Ở lại</button></div>');" : "history.pushState({},'', '/qla/quan-ly-don/danh-sach-don');window.__navCount++;location.reload();"}}});${noBackButton ? "document.querySelectorAll('button[aria-label=\\\"Quay lại\\\"]').forEach(x=>x.style.display='none')" : ''}</script></body></html>`;
        return html(res, shell);
      }
      return html(res, APP_SHELL.replace('<!--HIDE-->', hide));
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
        setHideMenu: (m) => { hideMenu = m; },
        setListDelay: (ms) => { listDelayMs = ms; },
        setWaitingCount: (n) => { waitingCount = Math.max(0, Math.min(22, n)); },
        setEmptyButCounter: (n) => { emptyButCounter = n; },
        setCounterMissing: (b) => { counterMissing = b; },
        resetListScenario: () => { blank = false; emptyButCounter = null; counterMissing = false; listDelayMs = 250; waitingCount = 22; },
        injectToast: (level, text, ms = 3000) => { toasts.push({ level, text, ms }); },
        failApi: (n, status = 503) => { apiFailures = n; apiFailureStatus = status; },
        close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMock(Number(process.env.PORT ?? 5050));
  console.log(`Mock e-QLTA: ${m.base}  (CCCD ${MOCK_USER} / mật khẩu ${MOCK_PASS})`);
}
