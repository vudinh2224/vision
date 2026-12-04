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
/** Thay chuỗi `from` xuất hiện ĐẦU TIÊN sau id của một ô (để đổi giá trị đang hiện của ô chọn antd trong fixture). */
const sauId = (html: string, id: string, from: string, to: string) => { const i = html.indexOf(`id="${id}"`); const j = i < 0 ? -1 : html.indexOf(from, i); return j < 0 ? html : html.slice(0, j) + to + html.slice(j + from.length); };
/** Biến thể "đơn CHỜ XỬ LÝ" của fixture đơn GĐT/TT (giống hệ thật 02/12): bước chưa xong, thủ tục trống (OCR không điền), khối Xử lý đơn để mặc định. */
const choXuLyVariant = (html: string) => {
  let h = html.replace('htd-buoc__cham--xong', 'htd-buoc__cham--dang-lam').replace('Nội bộ · Đơn đủ điều kiện · Đã thụ lý · 19/11/2026', 'Nội bộ · Đơn không đủ điều kiện · Không');
  h = sauId(h, 'thongTinBanAn_thuTucGiaiQuyet', '<span class="ant-select-selection-item" title="Chưa xác định">Chưa xác định</span>', '<span class="ant-select-selection-placeholder">Chọn thủ tục giải quyết</span>');
  h = sauId(h, 'thongTinChuyenDonVO_maDonViChuyenDenNoiBo', 'title="Vụ Giám đốc, kiểm tra về kinh doanh, thương mại, phá sản, lao động, gia đình và người chưa thành niên">Vụ Giám đốc, kiểm tra về kinh doanh, thương mại, phá sản, lao động, gia đình và người chưa thành niên', 'title="Phòng Tiếp công dân và Xử lý đơn tư pháp">Phòng Tiếp công dân và Xử lý đơn tư pháp');
  h = sauId(h, 'thongTinChuyenDonVO_trangThaiDon', 'title="Đơn đủ điều kiện">Đơn đủ điều kiện', 'title="Đơn không đủ điều kiện">Đơn không đủ điều kiện');
  h = sauId(h, 'thongTinChuyenDonVO_trangThaiThuLyDon', 'title="Đã thụ lý">Đã thụ lý', 'title="Không">Không');
  return h;
};
/** Biến thể "đơn chờ xử lý sau OCR còn thiếu ô bắt buộc" (giống đơn 5710 hệ thật 03/12): Giới tính, Tỉnh/Thành phố, Phường/Xã trống
 * trong khi chữ địa danh OCR (ô ẩn tenTinh/tenXa) đã có; CCCD giả (chữ số thứ 4 = 1 → Nữ) hoặc trống (thieu-gt); SĐT người gửi có dấu chấm. Dữ liệu GIẢ. */
const thieuVariant = (html: string, coCccd: boolean, kho = false) => {
  let h = choXuLyVariant(html);
  h = sauId(h, 'nguoiLienQuan_dsNguoiDungDon_0_gioiTinh', '<span class="ant-select-selection-item" title="Nam">Nam</span>', '<span class="ant-select-selection-placeholder">Chọn giới tính</span>');
  h = sauId(h, 'thongTinChiTietDon_diaChiLienLac_maTinh', '<span class="ant-select-selection-item" title="Tỉnh Tỉnh Mẫu">Tỉnh Tỉnh Mẫu</span>', '<span class="ant-select-selection-placeholder">Chọn tỉnh</span>');
  h = sauId(h, 'thongTinChiTietDon_diaChiLienLac_maXa', '<span class="ant-select-selection-item" title="Phường Mẫu Dầu">Phường Mẫu Dầu</span>', '<span class="ant-select-selection-placeholder">Chọn phường/xã</span>');
  if (coCccd) h = sauId(h, 'nguoiLienQuan_dsNguoiDungDon_0_soCccd', 'value=""', 'value="001185012345"');
  h = sauId(h, 'thongTinChiTietDon_soDienThoaiNguoiGui', 'value=""', 'value="0912.345.678"');
  h = h.replace(/(id="thongTinBanAn_idDonTrung"[^>]*value=")[^"]*"/, '$1"'); // chưa có đơn trùng nào được chọn
  if (kho) {
    // "kho": OCR không đọc được CCCD (ô Số CCCD bắt buộc, chưa tick "Không có thông tin CCCD") và không đọc được bản án (số, ngày, tòa trống).
    h = h.replace('<label class="ant-checkbox-wrapper ant-checkbox-wrapper-checked  ant-checkbox-"><span class="ant-checkbox ant-wave-target  ant-checkbox-checked">', '<label class="ant-checkbox-wrapper ant-checkbox-"><span class="ant-checkbox ant-wave-target">');
    h = h.replace('<label  for="nguoiLienQuan_dsNguoiDungDon_0_soCccd"', '<label class="ant-form-item-required" for="nguoiLienQuan_dsNguoiDungDon_0_soCccd"');
    h = h.replace('class="ant-input ant-input-disabled" disabled="" id="nguoiLienQuan_dsNguoiDungDon_0_soCccd"', 'class="ant-input" id="nguoiLienQuan_dsNguoiDungDon_0_soCccd"');
    h = h.replace(/(id="thongTinBanAn_soBanAnQd"[^>]*value=")[^"]*"/, '$1"').replace(/(id="thongTinBanAn_ngayBanAnQd"[^>]*value=")[^"]*"/, '$1"');
    h = sauId(h, 'thongTinBanAn_maToaXetXu', '<span class="ant-select-selection-item" title="Tòa án nhân dân tỉnh Tỉnh Mẫu">Tòa án nhân dân tỉnh Tỉnh Mẫu</span>', '<span class="ant-select-selection-placeholder">Chọn tòa</span>');
  }
  return h;
};
const fixtureBody = (html: string) => /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;

const NAMES = ['Nguyễn Văn An', 'Trần Thị Bình', 'Lê Văn Cường', 'Phạm Thị Dung', 'Hoàng Văn Em', 'Công ty TNHH Mộc Lan', 'Đỗ Thị Hoa', 'Vũ Văn Khánh'];
const COURTS = ['TAND tỉnh Thử Nghiệm', 'TAND Khu vực 3, Hà Nội', 'Tòa án nhân dân cấp cao tại Đà Nẵng'];

interface Don { id: string; ma: string; ten: string; status: 'CHO_XU_LY' | 'DANG_XU_LY' | 'LANH_DAO_TRA_LAI'; trangThai?: string; i: number }

function makeData(): Don[] {
  const out: Don[] = [];
  for (let i = 0; i < 22; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'CHO_XU_LY', trangThai: 'Chờ xử lý', i });
  for (let i = 22; i < 30; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'DANG_XU_LY', trangThai: 'Đã thụ lý', i });
  out.push({ id: crypto.randomUUID(), ma: '12', ten: NAMES[0], status: 'LANH_DAO_TRA_LAI', trangThai: 'Đã thụ lý', i: 30 });
  for (let i = 31; i < 33; i++) out.push({ id: crypto.randomUUID(), ma: String(98800 + i), ten: NAMES[i % NAMES.length], status: 'LANH_DAO_TRA_LAI', trangThai: 'Đơn đủ điều kiện', i });
  return out;
}

function renderRow(d: Don, stt: number, mixedSoHieu = false): string {
  const late = d.i % 3 === 0;
  const dd = (n: number) => `${String(1 + (n % 27)).padStart(2, '0')}/0${1 + (n % 9)}/2026`;
  const map: Record<string, string> = {
    rowKey: d.id, stt: String(stt), nguoiGui: d.ten, diaChi: `Số ${d.i + 1}, Phố Thử, Hà Nội`,
    ngayTrenDon: dd(d.i), ngayToaNhan: dd(d.i + 1), maDon: d.ma, soHieu: mixedSoHieu && d.i % 2 === 1 ? String(20260000 + d.i) : `TN-20261117-${(0xa0000 + d.i * 977).toString(16).toUpperCase()}`,
    hinhThucDon: d.i === 1 ? 'Đơn đề nghị GĐT, TT kèm CV' : 'Đơn đề nghị GĐT/TT', hinhThucTiepNhan: d.i % 2 ? 'Bưu điện' : 'Điện tử',
    quaHanTag: late ? '<span class="ant-tag ant-tag-red"><span>⚠</span><span>Đơn đã vượt quá hạn giải quyết</span></span>' : '',
    han: `${dd(d.i + 2).replace('/2026', '/2029')} (còn ${800 + d.i} ngày)`,
    soBa: `${100 + d.i}/2026/DS-PT`, ngayBa: dd(d.i), toaBa: COURTS[d.i % COURTS.length], thuTuc: 'Giám đốc thẩm',
  };
  let rendered = row.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => map[k] ?? '');
  if (d.trangThai && d.trangThai !== 'Chờ xử lý') {
    rendered = rendered.replace('>Chờ xử lý</span>', `>${d.trangThai}</span>`);
  }
  return rendered;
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
const DECOY_ROW='<tr class="ant-table-row" data-row-key="decoy-1"><td>hàng của trang cũ đang bị ẩn</td></tr>';
const DECOY='<div class="keepalive-cache-div decoy-page" style="display:none"><table><tbody id="decoy-tb">'+DECOY_ROW+'</tbody></table></div>';
let listEl=null, renderToken=0;
const EDIT_RE=/^\\/quan-ly-don\\/(them-moi|chi-tiet)\\/([\\w-]+)$/;
function show(el){ const main=document.getElementById('main'); [...main.children].forEach(c=>{ if(c.classList.contains('decoy-page')) return; if(c!==el){ c.classList.remove('active'); c.style.display='none'; if(c!==listEl) c.remove(); } }); el.classList.add('active'); el.style.display=''; }
async function render(){
  const token=++renderToken;
  (ancestors(TREE,cur(),[])||[]).forEach(t=>open.add(t)); drawMenu();
  const main=document.getElementById('main');
  if(!main.querySelector('.decoy-page')) main.insertAdjacentHTML('afterbegin',DECOY);
  const em=EDIT_RE.exec(cur());
  if(cur()==='/quan-ly-don/danh-sach-don'){
    if(listEl&&listEl.isConnected){ show(listEl); return; }
    listEl=document.createElement('div'); listEl.className='keepalive-cache-div'; listEl.dataset.cacheKey='/quan-ly-don/danh-sach-don'; listEl.innerHTML=LIST; main.appendChild(listEl); show(listEl); initList(listEl);
  } else if(cur()==='/quan-ly-don/danh-sach-van-ban'){
    const div=document.createElement('div'); div.className='keepalive-cache-div'; div.dataset.cacheKey='/quan-ly-don/danh-sach-van-ban'; div.innerHTML=VAN_BAN_LIST; main.appendChild(div); show(div); initVanBan(div);
  } else if(em){
    // Giống hệ thật: trang sửa/chi tiết KHÔNG nằm trong keepalive; div keepalive đang active thì rỗng.
    const keep=document.createElement('div'); keep.className='keepalive-cache-div'; main.appendChild(keep); show(keep);
    const div=document.createElement('div'); div.className='edit-page'; div.innerHTML='<div class="ant-spin ant-spin-spinning">Đang tải…</div>'; main.appendChild(div);
    const rb=await fetch('/qla/api/edit-body?uuid='+em[2]);
    if(rb.status===401){ location.href='/sso/login'; return; }
    if(token!==renderToken) return;
    if(!rb.ok){ div.innerHTML=''; return; }
    const flags=await (await fetch('/__edit_flags')).json();
    if(token!==renderToken) return;
    div.innerHTML=await rb.text();
    const scan=document.createElement('div'); scan.className='don-pdf-panel'; scan.dataset.visionScan='true'; scan.style.cssText='height:240px;overflow:auto;border:1px solid #ddd';
    scan.innerHTML=flags.scanBroken ? '<div>Không thể tải file pdf</div>' : (flags.scanCanvas ? '<canvas width="800" height="520" style="display:block;background:#fafafa"></canvas>' : '<img alt="Bản scan giả" src="/qla/api/mock-scan.png" style="width:900px;height:1200px">');
    div.appendChild(scan);
    { const rp=div.querySelector('.don-pdf-panel');
      if(rp){
        // fixture thật có sẵn dòng "Không thể tải file" trong khung xem: chỉ giữ khi kịch bản scanBroken
        if(!flags.scanBroken) Array.from(rp.querySelectorAll('*')).filter(x=>!x.children.length && /Không thể tải file/i.test(x.textContent||'')).forEach(x=>x.remove());
        if(flags.scanBroken) rp.insertAdjacentHTML('beforeend','<div>Không thể tải file pdf</div>');
        const ocrBtn=Array.from(rp.querySelectorAll('button')).find(b=>/OCR lại/.test(b.textContent||''));
        let dlBtn=rp.querySelector('button:has([aria-label="download"])');
        // fixture cũ chưa có nút tải; trang thật (chụp 30/11) có nút chỉ-biểu-tượng ngay cạnh "OCR lại"
        if(!dlBtn && ocrBtn){ ocrBtn.insertAdjacentHTML('afterend','<button type="button" class="ant-btn ant-btn-default"><span class="ant-btn-icon"><span role="img" aria-label="download" class="anticon anticon-download"></span></span></button>'); dlBtn=rp.querySelector('button:has([aria-label="download"])'); }
        if(dlBtn) dlBtn.addEventListener('click',()=>{ const a=document.createElement('a'); a.href='/qla/api/mock-scan.pdf'; a.download='Scan_0009.pdf'; document.body.appendChild(a); a.click(); a.remove(); });
        if(ocrBtn) ocrBtn.addEventListener('click',()=>{
          // Kịch bản hệ thật 01/12: toast "Đã OCR lại" của ĐƠN TRƯỚC vẫn còn hiện khi bấm OCR đơn này
          if(flags.ocrStaleToast){ const host=document.querySelector('.ant-message')||Object.assign(document.createElement('div'),{className:'ant-message ant-message-top'}); if(!host.parentNode) document.body.appendChild(host); const n=document.createElement('div'); n.className='ant-message-notice ant-message-notice-success'; n.innerHTML='<div class="ant-message-notice-content"><div class="ant-message-custom-content ant-message-success"><span>Đã OCR lại "Don_truoc.pdf" và điền thông tin vào form</span></div></div>'; host.appendChild(n); setTimeout(()=>n.remove(),8000); }
          document.body.insertAdjacentHTML('beforeend','<div class="ant-modal-root" id="mockOcrModal"><div class="ant-modal-wrap"><div role="dialog" class="ant-modal"><div class="ant-modal-content"><div class="ant-modal-title">OCR lại · chọn trang · Scan_0009.pdf</div><div role="listbox" aria-multiselectable="true"><div role="option" aria-selected="false">Trang 1</div></div><button type="button"><span>Chọn tất cả</span></button><button type="button"><span>Bỏ chọn</span></button><button type="button" data-x="cancel"><span>Hủy</span></button><button type="button" data-x="start" disabled><span>Bắt đầu OCR</span></button></div></div></div></div>');
          // Hệ thật: "Đang tải tệp…" + nút Bắt đầu OCR vô hiệu cho tới khi tải xong
          { const mm=document.getElementById('mockOcrModal'); const sp=document.createElement('div'); sp.className='ant-spin ant-spin-spinning'; sp.textContent='Đang tải tệp...'; mm.querySelector('.ant-modal-content').appendChild(sp); setTimeout(()=>{ sp.remove(); const b=mm.querySelector('[data-x="start"]'); if(b) b.removeAttribute('disabled'); }, 1500); }
          document.querySelector('#mockOcrModal [data-x="start"]').addEventListener('click',async()=>{
            document.getElementById('mockOcrModal').remove();
            // Hệ thật (chụp 30/11): hộp thoại đóng NGAY, OCR chạy nền; xong thì hiện toast thành công ngắn rồi form được điền. Lỗi thì toast lỗi.
            const f=await (await fetch('/__edit_flags')).json(); f.ocrFailNow=(await (await fetch('/__ocr_fail_take')).json()).fail;
            const toast=(level,text)=>{ const host=document.querySelector('.ant-message')||Object.assign(document.createElement('div'),{className:'ant-message ant-message-top'}); if(!host.parentNode) document.body.appendChild(host); const n=document.createElement('div'); n.className='ant-message-notice ant-message-notice-'+level; n.innerHTML='<div class="ant-message-notice-content"><div class="ant-message-custom-content ant-message-'+level+'"><span></span></div></div>'; n.querySelector('span').textContent=text; host.appendChild(n); setTimeout(()=>n.remove(),2500); };
            setTimeout(()=>{
              if(f.ocrEmpty||f.ocrFailNow){
                // Hệ thật (16:36): toast lỗi OCR + popup "Hệ thống vừa gặp lỗi" (Bỏ qua / Gửi lỗi)
                toast('error','Không thể kết nối máy chủ. Kiểm tra mạng internet.'); toast('error','OCR lại "Scan_0009.pdf" không thành công');
                document.body.insertAdjacentHTML('beforeend','<div class="ant-modal-root" id="mockErrPop"><div class="ant-modal-wrap"><div role="dialog" class="ant-modal"><div class="ant-modal-content"><div>Hệ thống vừa gặp lỗi</div><div>Không kết nối được máy chủ. Bạn có muốn gửi lỗi về hệ thống để bộ phận kỹ thuật xử lý không?</div><button type="button"><span>Bỏ qua</span></button><button type="button"><span>Gửi lỗi</span></button></div></div></div></div>');
                document.querySelector('#mockErrPop button').addEventListener('click',()=>document.getElementById('mockErrPop').remove());
                return;
              }
              const i=document.createElement('input'); i.id='thongTinChiTietDon_ocrGia'; i.value='giá trị OCR giả'; (document.querySelector('.ocr-don-left-panel')||div).appendChild(i);
              toast('success','Đã OCR lại "Scan_0009.pdf" và điền thông tin vào form');
              // Hệ thật 02/12: OCR tìm ra nhiều bản án → hộp thoại "Chọn bản án", mỗi hàng một nút "Chọn" (trùng nhãn) + nút đóng X
              if(f.chonBanAnModal){ document.body.insertAdjacentHTML('beforeend','<div class="ant-modal-root" id="mockChonBA"><div class="ant-modal-wrap"><div role="dialog" class="ant-modal"><div class="ant-modal-content"><button type="button" aria-label="Close" class="ant-modal-close"><span class="ant-modal-close-x"></span></button><div class="ant-modal-title">Chọn bản án</div><table><thead><tr><th>Số bản án</th><th>Ngày bản án</th><th>Tòa xét xử</th><th>Thao tác</th></tr></thead><tbody><tr><td>11/2026/HSST</td><td>01/02/2026</td><td>Tòa án nhân dân tỉnh Giả</td><td><button type="button" data-i="0"><span>Chọn</span></button></td></tr><tr><td>12/2026/HSST</td><td>02/02/2026</td><td>Tòa án nhân dân khu vực 9 - Giả</td><td><button type="button" data-i="1"><span>Chọn</span></button></td></tr></tbody></table></div></div></div></div>'); const mb=document.getElementById('mockChonBA'); mb.querySelectorAll('button[data-i]').forEach(b=>b.addEventListener('click',()=>{ fetch('/__chon_ban_an_da_chon?i='+b.dataset.i); mb.remove(); })); mb.querySelector('.ant-modal-close').addEventListener('click',()=>{ fetch('/__chon_ban_an_da_chon?i=dong'); mb.remove(); }); }
            }, f.ocrSlowMs||1200);
          });
          document.querySelector('#mockOcrModal [data-x="cancel"]').addEventListener('click',()=>document.getElementById('mockOcrModal').remove());
        });
      }
    }
    if(flags.errPopupOnLoad){ document.body.insertAdjacentHTML('beforeend','<div class="ant-modal"><div class="ant-modal-content">Hệ thống vừa gặp lỗi Không kết nối được máy chủ. Bạn có muốn gửi lỗi về hệ thống để bộ phận kỹ thuật xử lý không?<button type="button" onclick="this.parentNode.parentNode.remove()">Gửi lỗi</button><button type="button" onclick="this.parentNode.parentNode.remove()">Bỏ qua</button></div></div>'); }
    if(flags.noBackButton) div.querySelectorAll('button[aria-label="Quay lại"]').forEach(x=>{x.style.display='none';});
  } else {
    const div=document.createElement('div'); div.className='keepalive-cache-div'; div.innerHTML='<h2>'+cur()+'</h2>'; main.appendChild(div); show(div);
  }
}
document.addEventListener('click',(e)=>{
  const x=e.target.closest('button,a');
  if(x){ fetch('/__clicks',{method:'POST',body:JSON.stringify({text:(x.innerText||'').trim(),aria:x.getAttribute('aria-label')||'',at:Date.now(),modal:!!x.closest('.ant-modal')})}).catch(()=>{}); }
},true);
// Ô chọn antd giả trên trang sửa đơn (giống hệ thật: danh sách thả xuống gắn vào body, có listbox id=<id>_list; ô readonly không gõ tìm được).
document.head.insertAdjacentHTML('beforeend','<style>.ant-select-dropdown-hidden{display:none}</style>'); // như CSS antd thật
const MOCK_OPTS={
 thongTinBanAn_thuTucGiaiQuyet:['Giám đốc thẩm','Tái thẩm','Giám đốc thẩm, tái thẩm','Chưa xác định'],
 thongTinChuyenDonVO_noiChuyenDen:['Nội bộ','Tòa khác','Ngoài Tòa án','Trả lại đơn','Xếp đơn','Lưu theo dõi'],
 thongTinChuyenDonVO_maDonViChuyenDenNoiBo:['Phòng Tiếp công dân và Xử lý đơn tư pháp','Văn phòng Mẫu 1','Văn phòng Mẫu 2','Văn phòng Mẫu 3','Văn phòng Mẫu 4','Văn phòng Mẫu 5','Văn phòng Mẫu 6','Văn phòng Mẫu 7','Vụ Giám đốc kiểm tra về hình sự','Vụ Giám đốc, kiểm tra về dân sự','Vụ Giám đốc, kiểm tra về hành chính','Vụ Giám đốc, kiểm tra về kinh doanh, thương mại, phá sản, lao động, gia đình và người chưa thành niên'],
 thongTinChuyenDonVO_trangThaiDon:['Đơn đủ điều kiện','Đơn không đủ điều kiện'],
 nguoiLienQuan_dsNguoiDungDon_0_gioiTinh:['Nam','Nữ'],
 loaiDon:['Đơn đề nghị GĐT/TT','Đơn khiếu nại tố cáo trong tố tụng','Đơn khác'],
 thongTinChiTietDon_diaChiLienLac_maTinh:['Thành phố Hà Nội','Tỉnh Mẫu Sơn','Tỉnh Tỉnh Mẫu','Tỉnh Thử Nghiệm','Thành phố Mẫu'],
 thongTinChiTietDon_diaChiLienLac_maXa:['Phường Mẫu Dầu','Xã Mẫu Dầu Hai','Phường Thử','Xã Thử Nghiệm'],
 thongTinChuyenDonVO_trangThaiThuLyDon:['Thụ lý mới','Thụ lý mới trùng thẩm phán','Đơn khiếu nại khi có TLĐ','Không'],
};
document.addEventListener('click',(e)=>{
  const selr=e.target.closest('.edit-page .ant-select .ant-select-selector'); if(!selr) return;
  const sel=selr.closest('.ant-select'); const inp=sel.querySelector('input[role="combobox"]'); const id=inp&&inp.id; const opts=id&&MOCK_OPTS[id]; if(!opts) return;
  document.querySelectorAll('.ant-select-dropdown.mock-form-dd').forEach(x=>x.remove());
  const r=sel.getBoundingClientRect(); const dd=document.createElement('div'); dd.className='ant-select-dropdown mock-form-dd';
  dd.style.cssText='position:absolute;z-index:2000;background:#fff;border:1px solid #ccc;left:'+(r.left+window.scrollX)+'px;top:'+(r.bottom+window.scrollY)+'px;width:'+Math.max(r.width,300)+'px';
  // danh sách ảo: chỉ vẽ tối đa 8 mục đầu (sau khi lọc) như rc-virtual-list
  const draw=(q)=>{ const list=opts.filter(o=>!q||o.toLowerCase().includes(q.toLowerCase())).slice(0,8);
    dd.innerHTML='<div><div role="listbox" id="'+id+'_list" style="height:0;width:0;overflow:hidden"></div><div class="rc-virtual-list"><div class="rc-virtual-list-holder" style="max-height:256px;overflow-y:auto">'+list.map((o,k)=>'<div class="ant-select-item ant-select-item-option'+(q&&k===0?' ant-select-item-option-active':'')+'" title="'+o+'"><div class="ant-select-item-option-content">'+o+'</div></div>').join('')+'</div></div></div>'; };
  draw(''); document.body.appendChild(dd); inp.setAttribute('aria-expanded','true');
  // Hệ thật 03/12 (ô tìm ProForm): gõ xong → vòng xoay → danh sách vẽ lại HAI lần (mục cũ bị tháo khỏi trang); Enter chọn mục đang tô sáng.
  if(!inp.readOnly){
    inp.oninput=()=>{ const q=inp.value; dd.innerHTML='<div class="ant-spin ant-spin-spinning">…</div>'; setTimeout(()=>draw(q),350); setTimeout(()=>draw(q),700); };
    inp.onkeydown=(ev)=>{ if(ev.key==='Enter'){ const a=dd.querySelector('.ant-select-item-option-active'); if(a) a.click(); } };
  }
  dd.addEventListener('click',(ev)=>{ const o=ev.target.closest('.ant-select-item-option'); if(!o) return; const v=o.getAttribute('title');
    sel.querySelectorAll('.ant-select-selection-placeholder').forEach(x=>x.remove());
    let it=sel.querySelector('.ant-select-selection-item'); if(!it){ it=document.createElement('span'); it.className='ant-select-selection-item'; (sel.querySelector('.ant-select-selection-search')||selr).insertAdjacentElement('afterend',it); }
    it.setAttribute('title',v); it.textContent=v; inp.value=''; dd.classList.add('ant-select-dropdown-hidden'); inp.setAttribute('aria-expanded','false');
    fetch('/__form_set',{method:'POST',body:JSON.stringify({id:id,value:v})}).catch(()=>{});
    if(id==='loaiDon'&&v==='Đơn khác'){ ['thongTinBanAn_soBanAnQd','thongTinBanAn_ngayBanAnQd','thongTinBanAn_maToaXetXu','thongTinBanAn_thuTucGiaiQuyet','thongTinBanAn_loaiQdBa'].forEach(x=>document.querySelector('label[for="'+x+'"]')?.classList.remove('ant-form-item-required')); }
    // Hệ thật 03/12: chọn "Thụ lý mới" → e-QLTA TỰ điền Đơn vị chuyển đến theo loại án (và tự chọn thẩm quyền). Không phải thao tác của Vision.
    if(id==='thongTinChuyenDonVO_trangThaiThuLyDon'&&v==='Thụ lý mới'){ fetch('/__edit_flags').then(r=>r.json()).then(f=>{ if(!f.autoDonVi) return;
      const la=(document.getElementById('thongTinChuyenDonVO_loaiVuAn')?.closest('.ant-select')?.querySelector('.ant-select-selection-item')?.getAttribute('title'))||'';
      const KD='Vụ Giám đốc, kiểm tra về kinh doanh, thương mại, phá sản, lao động, gia đình và người chưa thành niên';
      const dv={'Dân sự':'Vụ Giám đốc, kiểm tra về dân sự','Hình sự':'Vụ Giám đốc kiểm tra về hình sự','Hành chính':'Vụ Giám đốc, kiểm tra về hành chính','Hôn nhân gia đình':KD,'Kinh doanh thương mại':KD}[la];
      const s2=document.getElementById('thongTinChuyenDonVO_maDonViChuyenDenNoiBo')?.closest('.ant-select'); const it2=s2&&s2.querySelector('.ant-select-selection-item');
      if(dv&&it2){ it2.setAttribute('title',dv); it2.textContent=dv; } }).catch(()=>{}); }
  });
});
// Ô tick "Không có thông tin CCCD" (antd Checkbox): tick → ô Số CCCD bị khóa và hết bắt buộc; bỏ tick → ngược lại.
document.addEventListener('change',(e)=>{ const cb=e.target; if(!cb.matches||!cb.matches('.edit-page .ant-checkbox-input')) return; const lb=cb.closest('label.ant-checkbox-wrapper'); if(!lb||!/Không có thông tin CCCD/.test(lb.textContent)) return;
  lb.classList.toggle('ant-checkbox-wrapper-checked',cb.checked); lb.querySelector('.ant-checkbox')?.classList.toggle('ant-checkbox-checked',cb.checked);
  const inp=document.getElementById('nguoiLienQuan_dsNguoiDungDon_0_soCccd'); const l2=document.querySelector('label[for="nguoiLienQuan_dsNguoiDungDon_0_soCccd"]'); if(inp) inp.disabled=cb.checked; if(l2) l2.classList.toggle('ant-form-item-required',!cb.checked); });
// Nút "Lưu thông tin" giả (giống antd Form): ô bắt buộc trống / SĐT có ký tự ngoài chữ số → ô viền đỏ + dòng lỗi dưới ô + toast lỗi;
// đủ → ghi /__saved rồi toast thành công. luuMode=loi_may_chu → chỉ toast "Máy chủ phản hồi chậm" (không rõ đã lưu chưa).
document.addEventListener('click',async(e)=>{
  const b=e.target.closest('.edit-page button'); if(!b||(b.innerText||'').trim()!=='Lưu thông tin') return;
  const page=b.closest('.edit-page'); const f=await (await fetch('/__edit_flags')).json();
  page.querySelectorAll('.mock-err').forEach(x=>x.remove()); page.querySelectorAll('.ant-form-item-has-error').forEach(x=>x.classList.remove('ant-form-item-has-error'));
  if(f.luuMode==='loi_may_chu'){ visionToast('error','Máy chủ phản hồi chậm. Vui lòng thử lại.',3000); return; }
  if(f.luuMode==='can_cong_van'){ visionToast('warning','Vui lòng thêm ít nhất một công văn trước khi lưu',3000); return; } // hệ thật 04/12: đơn kèm CV chưa có công văn
  const errs=[];
  page.querySelectorAll('label.ant-form-item-required[for]').forEach(lb=>{ if(!lb.getClientRects().length) return; const el=document.getElementById(lb.getAttribute('for')); if(!el) return; const sel=el.closest('.ant-select'); const v=sel?Array.from(sel.querySelectorAll('.ant-select-selection-item')).map(x=>x.textContent.trim()).join(''):(el.tagName==='INPUT'||el.tagName==='TEXTAREA')?String(el.value||'').trim():(el.querySelector('input:checked')?'x':''); if(!v) errs.push([lb,'Vui lòng nhập '+String(lb.getAttribute('title')||lb.textContent).trim().toLowerCase()]); });
  page.querySelectorAll('input[id]').forEach(el=>{ if(/(_sdt|soDienThoai\\w*)$/.test(el.id)&&el.value&&!/^\\d+$/.test(el.value)&&el.getClientRects().length){ errs.push([page.querySelector('label[for="'+el.id+'"]')||el,'Số điện thoại không đúng định dạng']); } });
  if(errs.length){ for(const [lb,msg] of errs){ const fi=lb.closest('.ant-form-item'); if(!fi) continue; fi.classList.add('ant-form-item-has-error'); const d=document.createElement('div'); d.className='ant-form-item-explain mock-err'; d.innerHTML='<div class="ant-form-item-explain-error"></div>'; d.firstChild.textContent=msg; (fi.querySelector('.ant-form-item-control')||fi).appendChild(d); } visionToast('error','Vui lòng kiểm tra lại thông tin',2500); return; }
  const v={}; ['thongTinChuyenDonVO_noiChuyenDen','thongTinChuyenDonVO_maDonViChuyenDenNoiBo','thongTinChuyenDonVO_trangThaiDon','thongTinChuyenDonVO_trangThaiThuLyDon','nguoiLienQuan_dsNguoiDungDon_0_gioiTinh','thongTinChiTietDon_diaChiLienLac_maTinh','thongTinChiTietDon_diaChiLienLac_maXa','thongTinBanAn_thuTucGiaiQuyet','loaiDon'].forEach(id=>{ const s2=document.getElementById(id)?.closest('.ant-select'); v[id]=s2?.querySelector('.ant-select-selection-item')?.getAttribute('title')||''; });
  v.thongTinChiTietDon_soDienThoaiNguoiGui=document.getElementById('thongTinChiTietDon_soDienThoaiNguoiGui')?.value||'';
  v.khongCccd=document.getElementById('nguoiLienQuan_dsNguoiDungDon_0_soCccd')?.disabled?'1':'';
  v.__uuid=location.pathname.split('/').pop();
  await fetch('/__saved',{method:'POST',body:JSON.stringify(v)});
  setTimeout(()=>visionToast('success','Cập nhật đơn thành công',2500),300);
});
document.addEventListener('keydown',(e)=>{ if(e.key==='Escape') document.querySelectorAll('.ant-select-dropdown.mock-form-dd').forEach(x=>x.classList.add('ant-select-dropdown-hidden')); });
window.__leaveNow=()=>{ if(window.__fromList) history.back(); else { history.pushState({},'','/qla/quan-ly-don/danh-sach-don'); render(); } };
document.addEventListener('click',async(e)=>{
  const eb=e.target.closest('button[aria-label="Sửa đơn"]');
  if(eb){ const tr=eb.closest('tr[data-row-key]'); if(tr&&tr.closest('.keepalive-cache-div.active')){ window.__fromList=true; history.pushState({},'','/qla/quan-ly-don/them-moi/'+tr.dataset.rowKey); render(); return; } }
  const mr=e.target.closest('.ant-dropdown-trigger,.anticon-more');
  if(mr){ const tr=mr.closest('tr[data-row-key]'); if(tr&&tr.closest('.keepalive-cache-div.active')){ document.querySelectorAll('.ant-dropdown.mock-row-menu').forEach(x=>x.remove()); const dd=document.createElement('div'); dd.className='ant-dropdown mock-row-menu'; dd.dataset.rowKey=tr.dataset.rowKey; dd.innerHTML='<ul class="ant-dropdown-menu"><li class="ant-dropdown-menu-item">Xem</li><li class="ant-dropdown-menu-item">Xóa</li></ul>'; document.body.appendChild(dd); fetch('/__edit_flags').then(r=>r.json()).then(f=>{ if(f.dropdownCloseImmediately) setTimeout(()=>dd.remove(), 15); }).catch(()=>{}); return; } }
  const vx=e.target.closest('.ant-dropdown.mock-row-menu .ant-dropdown-menu-item');
  if(vx){ const dd=vx.closest('.ant-dropdown.mock-row-menu'); const rk=dd&&dd.dataset.rowKey; document.querySelectorAll('.ant-dropdown.mock-row-menu').forEach(x=>x.remove()); if(rk&&(vx.innerText||'').trim()==='Xem'){ window.__fromList=true; history.pushState({},'','/qla/quan-ly-don/chi-tiet/'+rk); render(); } return; }
  const bk=e.target.closest('button[aria-label="Quay lại"]');
  if(bk&&bk.closest('.edit-page')){
    const flags=await (await fetch('/__edit_flags')).json();
    if(flags.errPopup){ document.body.insertAdjacentHTML('beforeend','<div class="ant-modal"><div class="ant-modal-content">Hệ thống vừa gặp lỗi Không kết nối được máy chủ. Bạn có muốn gửi lỗi về hệ thống để bộ phận kỹ thuật xử lý không?<button type="button" onclick="this.parentNode.parentNode.remove()">Gửi lỗi</button><button type="button" onclick="this.parentNode.parentNode.remove()">Bỏ qua</button></div></div>'); }
    if(flags.leaveModal){ document.body.insertAdjacentHTML('beforeend','<div class="ant-modal"><div class="ant-modal-content">Bạn có thay đổi chưa lưu. Rời trang?<button type="button" onclick="this.parentNode.parentNode.remove()">Ở lại</button><button type="button" onclick="this.parentNode.parentNode.remove();window.__leaveNow()">Rời đi</button></div></div>'); return; }
    if(window.__fromList) history.back(); else { history.pushState({},'','/qla/quan-ly-don/danh-sach-don'); render(); }
  }
});
const LIST=\`
<div class="ant-tabs ant-tabs-top"><div role="tablist" class="ant-tabs-nav"><div class="ant-tabs-nav-list" id="tabs"></div></div></div>
<div class="ant-radio-group" aria-label="Lọc trong tab theo trạng thái">
  <label class="ant-radio-wrapper ant-radio-wrapper-checked"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="TAT_CA" checked></span><span>Tất cả</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="CHO_XU_LY"></span><span>Chờ xử lý</span></label>
  <label class="ant-radio-wrapper"><span class="ant-radio"><input class="ant-radio-input" type="radio" name="f" value="LANH_DAO_TRA_LAI"></span><span>Lãnh đạo trả lại</span></label>
</div>
<div class="ant-form mock-filter"><div class="ant-form-item"><div class="ant-form-item-label"><label>Số hiệu đơn</label></div><input class="ant-input" id="f_sohieu" placeholder="Nhập số hiệu"></div><div class="ant-form-item"><div class="ant-form-item-label"><label>Phạm vi tìm kiếm</label></div><div class="ant-select"><span class="ant-select-selection-search"><input role="combobox" readonly></span><span class="ant-select-selection-item" title="Tất cả">Tất cả</span></div></div><div class="ant-form-item"><div class="ant-form-item-label"><label>Loại án</label></div><div class="ant-select" id="f_loaian"><span class="ant-select-selection-search"><input role="combobox" readonly></span><span class="ant-select-selection-placeholder">--- Tất cả ---</span></div></div><div class="ant-form-item"><div class="ant-form-item-label"><label>Số văn bản</label></div><input class="ant-input" id="f_sovb"></div><button type="button" id="f_tim">Tìm kiếm</button><button type="button" id="f_xoa">Xóa bộ lọc</button></div>
<div class="ant-spin ant-spin-spinning" id="spin">Đang tải…</div>
<table class="ant-table-container"><thead><tr><th>STT</th><th>Thông tin người gửi</th><th>Thông tin đơn</th><th>Số đơn</th><th>Thông tin giải quyết</th><th>Xử lý / Sửa</th><th>Thao tác</th></tr></thead>
<tbody class="ant-table-tbody" id="tb"></tbody></table>
<div id="empty" class="ant-empty" style="display:none">Không có dữ liệu</div>
<ul class="ant-pagination"><li class="ant-pagination-prev ant-pagination-disabled" title="Trang trước"><button class="ant-pagination-item-link">‹</button></li>
<li class="ant-pagination-item ant-pagination-item-active" title="1"><a>1</a></li>
<li class="ant-pagination-next ant-pagination-disabled" title="Trang sau"><button class="ant-pagination-item-link">›</button></li>
<li class="ant-pagination-options"><div class="ant-select ant-pagination-options-size-changer"><div class="ant-select-selector"><span class="ant-select-selection-search"><input role="combobox" aria-label="kích thước trang" class="ant-select-selection-search-input" readonly></span><span class="ant-select-selection-item" title="30 / trang">30 / trang</span></div></div></li></ul>\`;
function initList(root){
  let tab='tong-so', radio='TAT_CA', page=1, pageSize=${PAGE_SIZE}, counters={all:0,mine:0,wait:0,doing:0};
  const q=(s)=>root.querySelector(s);
  let loaiAn='';
  const veLoc=()=>{ const sel=q('#f_loaian'); if(!sel) return; sel.querySelectorAll('.ant-select-selection-item,.ant-select-selection-placeholder').forEach(x=>x.remove()); sel.insertAdjacentHTML('beforeend', loaiAn?'<span class="ant-select-selection-item" title="'+loaiAn+'">'+loaiAn+'</span>':'<span class="ant-select-selection-placeholder">--- Tất cả ---</span>'); };
  const TABS=[['tong-so','Tổng số','all'],['don-cua-toi','Đơn của tôi','mine'],['cho-xu-ly','Chờ xử lý','wait'],['dang-xu-ly','Đang xử lý','doing'],['da-xu-ly','Đã xử lý',null]];
  const drawTabs=()=>{ q('#tabs').innerHTML=TABS.map(([k,l,c])=>'<div data-node-key="'+k+'" class="ant-tabs-tab'+(k===tab?' ant-tabs-tab-active':'')+'"><div role="tab" aria-selected="'+(k===tab)+'" class="ant-tabs-tab-btn"><span>'+l+(c&&counters[c]!==null?' ('+counters[c]+')':'')+'</span></div></div>').join(''); };
  async function load(){
    q('#spin').classList.add('ant-spin-spinning');
    const r=await fetch('/qla/api/don?tab='+tab+'&radio='+radio+'&page='+page+'&pageSize='+pageSize+'&loaiAn='+encodeURIComponent(loaiAn)+'&soVb='+encodeURIComponent(q('#f_sovb')?q('#f_sovb').value:''));
    if(r.status===401){ location.href='/sso/login'; return; }
    if(!r.ok){ return; }
    const j=await r.json(); counters=j.counters;
    q('#tb').innerHTML=j.rows.join(''); drawTabs();
    const dt=document.getElementById('decoy-tb'); if(dt) dt.innerHTML=DECOY_ROW+j.rows.slice(0,2).join('');
    q('#empty').style.display=j.rows.length?'none':'block';
    const pages=Math.max(1,Math.ceil(j.total/pageSize));
    q('.ant-pagination-prev').classList.toggle('ant-pagination-disabled', page<=1);
    q('.ant-pagination-item-active').title=String(page); q('.ant-pagination-item-active a').textContent=String(page);
    q('.ant-pagination-next').classList.toggle('ant-pagination-disabled', page>=pages);
    q('#spin').classList.remove('ant-spin-spinning');
  }
  const szSel=q('.ant-pagination-options-size-changer .ant-select-selector');
  if(szSel){
    szSel.addEventListener('click',()=>{
      document.querySelectorAll('.ant-select-dropdown.mock-page-size').forEach(x=>x.remove());
      const dd=document.createElement('div'); dd.className='ant-select-dropdown mock-page-size';
      dd.innerHTML=[30,50,100,500,1000].map(n=>'<div class="ant-select-item ant-select-item-option" title="'+n+' / trang" data-sz="'+n+'"><div class="ant-select-item-option-content">'+n+' / trang</div></div>').join('');
      dd.addEventListener('click',(ev)=>{
        const opt=ev.target.closest('.ant-select-item-option'); if(!opt) return;
        const n=Number(opt.dataset.sz); pageSize=n; page=1;
        const lbl=q('.ant-pagination-options-size-changer .ant-select-selection-item');
        if(lbl){ lbl.title=n+' / trang'; lbl.textContent=n+' / trang'; }
        dd.remove(); load();
      });
      document.body.appendChild(dd);
    });
  }
  q('#tabs').addEventListener('click',(e)=>{ const t=e.target.closest('.ant-tabs-tab'); if(!t||t.dataset.nodeKey===tab) return; tab=t.dataset.nodeKey; page=1; drawTabs(); load(); });
  root.querySelectorAll('label.ant-radio-wrapper').forEach(l=>l.addEventListener('click',()=>{
    const v=l.querySelector('input').value; if(v===radio) return;
    root.querySelectorAll('label.ant-radio-wrapper').forEach(x=>x.classList.remove('ant-radio-wrapper-checked'));
    l.classList.add('ant-radio-wrapper-checked'); radio=v; page=1; load();
  }));
  q('.ant-pagination-prev button').addEventListener('click',()=>{ if(q('.ant-pagination-prev').classList.contains('ant-pagination-disabled')) return; page--; load(); });
  q('.ant-pagination-next button').addEventListener('click',()=>{ if(q('.ant-pagination-next').classList.contains('ant-pagination-disabled')) return; page++; load(); });
  q('#f_xoa').addEventListener('click',()=>{ loaiAn=''; q('#f_sovb').value=''; q('#f_sohieu').value=''; veLoc(); page=1; load(); });
  q('#f_tim').addEventListener('click',()=>{ page=1; load(); });
  // e-QLTA khôi phục "Lần tìm gần nhất" (lưu phía máy chủ) mỗi khi mở lại danh sách.
  fetch('/__list_filter').then(r=>r.json()).then(f=>{ loaiAn=f.loaiAn||''; q('#f_sovb').value=f.soVb||''; veLoc(); drawTabs(); load(); });
}
const VAN_BAN_LIST=\`
<h2>Danh sách văn bản</h2>
<div class="ant-tabs ant-tabs-top"><div role="tablist" class="ant-tabs-nav"><div class="ant-tabs-nav-list" id="vb-tabs"></div></div></div>
<div class="ant-spin ant-spin-spinning" id="vb-spin">Đang tải…</div>
<table class="ant-table-container"><thead><tr><th>STT</th><th>Số / Ký hiệu</th><th>Tên văn bản</th><th>Số lượng đơn</th><th>Ngày tạo</th><th>Người xử lý</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
<tbody class="ant-table-tbody" id="vb-tb"></tbody></table>
<div id="vb-empty" style="display:none">Không có văn bản nào đang chờ ký.</div>\`;
function initVanBan(root){
  let tab=new URLSearchParams(location.search).get('tab')||'tat-ca', counts={tatCa:1093,nhap:4,choDuyet:0,choKy:0,daKy:1086,biTraLai:1,daBanHanh:2};
  const q=(s)=>root.querySelector(s);
  const TABS=[['tat-ca','Tất cả','tatCa'],['nhap','Nháp','nhap'],['cho-duyet','Chờ duyệt','choDuyet'],['cho-ky','Chờ ký','choKy'],['da-ky','Đã ký','daKy'],['bi-tra-lai','Bị trả lại','biTraLai'],['da-ban-hanh','Đã ban hành','daBanHanh']];
  const drawTabs=()=>{ q('#vb-tabs').innerHTML=TABS.map(([k,l,c])=>'<div data-node-key="'+k+'" class="ant-tabs-tab'+(k===tab?' ant-tabs-tab-active':'')+'"><div role="tab" aria-selected="'+(k===tab)+'" class="ant-tabs-tab-btn"><span>'+l+' ('+(counts[c]??0)+')</span></div></div>').join(''); };
  async function load(){
    q('#vb-spin').classList.add('ant-spin-spinning');
    const r=await fetch('/qla/api/van-ban?tab='+tab);
    if(r.status===401){ location.href='/sso/login'; return; }
    if(!r.ok) return;
    const j=await r.json(); counts=j.counters;
    q('#vb-tb').innerHTML=j.rows.join(''); drawTabs();
    q('#vb-empty').style.display=j.rows.length?'none':'block';
    q('#vb-spin').classList.remove('ant-spin-spinning');
  }
  q('#vb-tabs').addEventListener('click',(e)=>{ const t=e.target.closest('.ant-tabs-tab'); if(!t||t.dataset.nodeKey===tab) return; tab=t.dataset.nodeKey; drawTabs(); load(); });
  drawTabs(); load();
}
function visionToast(level,text,ms){ const host=document.querySelector('.ant-message')||Object.assign(document.createElement('div'),{className:'ant-message ant-message-top'}); if(!host.parentNode) document.body.appendChild(host); const n=document.createElement('div'); n.className='ant-message-notice ant-message-notice-'+level; n.innerHTML='<div class="ant-message-notice-content"><div class="ant-message-custom-content ant-message-'+level+'"><span></span></div></div>'; n.querySelector('span').textContent=text; host.appendChild(n); setTimeout(()=>n.remove(),ms||3000); }
setInterval(async()=>{ try { const r=await fetch('/__toast-pop'); const x=await r.json(); (x.items||[]).forEach((n)=>visionToast(n.level,n.text,n.ms)); } catch {} },200);
window.addEventListener('popstate',async()=>{ const f=await (await fetch('/__edit_flags')).json(); if(!f.noHistory) render(); }); render();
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
  setVanBanWaitingCount(n: number): void;
  setEmptyButCounter(n: number): void;
  setCounterMissing(b: boolean): void;
  resetListScenario(): void;
  injectToast(level: string, text: string, ms?: number): void;
  failApi(n: number, status?: number): void;
  setMixedSoHieu(b: boolean): void;
  setDropdownCloseImmediately(b: boolean): void;
  setUuidFixture(uuid: string, html: string): void;
  clearUuidFixtures(): void;
  getWaitingRows(): Array<{ id: string; ma: string }>;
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
  let listDelayMs = 250; let emptyButCounter: number | null = null; let counterMissing = false; let waitingCount = 22; let vanBanWaitingCount = 0;
  let mixedSoHieu = false;
  let editBrokenN = 0; let editExpireOnce = false; let editFailN = 0; let editToastText = ''; let blankAfterEdit = false; let scanBroken = false; let scanCanvas = false; let ocrEmpty = false; let ocrSlowMs = 0; let blankRootN = 0; let ocrFailN = 0; let ocrStaleToast = false; let chonBanAnModal = false; let chonBanAnDaChon = '';
  let editFixture: 'trung' | 'tra-lai' = 'trung'; let editVariant = ''; let luuMode = ''; let listFilter = { loaiAn: '', soVb: '' }; const daLuuIds = new Set<string>(); /* hệ thật: lưu xong (Xử lý = Nội bộ…) đơn rời tab Chờ xử lý */ const saved: Array<Record<string, string>> = []; let autoDonVi = true; let leaveModal = false; let errPopup = false; let errPopupOnLoad = false; let noBackButton = false; let noHistory = false; let dropdownCloseImmediately = false;
  const missingUuids = new Set<string>();
  const uuidFixtures = new Map<string, string>();
  const clicks: Array<{ text: string; aria: string; at: number; modal: boolean }> = [];
  const formSets: Array<{ id: string; value: string }> = [];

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
    if (p === '/__list_filter') { if (url.searchParams.has('loaiAn')) { listFilter = { loaiAn: url.searchParams.get('loaiAn') ?? '', soVb: url.searchParams.get('soVb') ?? '' }; res.end('ok'); return; } res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(listFilter)); return; }
    if (p === '/__da_luu_reset') { daLuuIds.clear(); res.end('ok'); return; }
    if (p === '/__luu_mode') { luuMode = url.searchParams.get('value') ?? ''; res.end('ok'); return; }
    if (p === '/__saved') { if (req.method === 'POST') { let body = ''; for await (const c of req) body += c; try { const x = JSON.parse(body); saved.push(x); if (x.__uuid) daLuuIds.add(String(x.__uuid)); } catch {} res.end('ok'); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(saved.splice(0))); return; }
    if (p === '/__auto_don_vi') { autoDonVi = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__edit_variant') { editVariant = url.searchParams.get('value') ?? ''; res.end('ok'); return; }
    if (p === '/__edit_fixture') { editFixture = url.searchParams.get('value') === 'tra-lai' || url.searchParams.get('fixture') === 'tra-lai' ? 'tra-lai' : 'trung'; res.end('ok'); return; }
    if (p === '/__err_popup') { errPopup = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__err_popup_on_load') { errPopupOnLoad = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__edit_missing') { missingUuids.clear(); for (const id of (url.searchParams.get('uuids') ?? '').split(',').map((s) => s.trim()).filter(Boolean)) missingUuids.add(id); res.end('ok'); return; }
    if (p === '/__leave_modal') { leaveModal = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__no_back_button') { noBackButton = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__no_history') { noHistory = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__clicks') { if (req.method === 'POST') { let body = ''; for await (const c of req) body += c; try { clicks.push(JSON.parse(body)); } catch {} res.end('ok'); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(clicks)); return; }
    if (p === '/__edit_flags') { const oncePopup = errPopupOnLoad; errPopupOnLoad = false; res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ errPopup, errPopupOnLoad: oncePopup, leaveModal, noBackButton, noHistory, dropdownCloseImmediately, scanBroken, scanCanvas, ocrEmpty, ocrSlowMs, ocrStaleToast, chonBanAnModal, autoDonVi, luuMode })); return; }
    if (p === '/__dropdown_close') { dropdownCloseImmediately = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__edit_expire') { editExpireOnce = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__edit_broken') { editBrokenN = Math.max(0, Number(url.searchParams.get('n') ?? 1)); res.end('ok'); return; }
    if (p === '/__edit_fail') { editFailN = Math.max(0, Number(url.searchParams.get('n') ?? 1)); res.end('ok'); return; }
    if (p === '/__edit_toast') { editToastText = url.searchParams.get('text') ?? ''; res.end('ok'); return; }
    if (p === '/__blank_after_edit') { blankAfterEdit = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__scan_broken') { scanBroken = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__blank_root') { blankRootN = Math.max(0, Number(url.searchParams.get('n') ?? 0)); res.end('ok'); return; }
    if (p === '/__ocr_fail_n') { ocrFailN = Math.max(0, Number(url.searchParams.get('n') ?? 0)); res.end('ok'); return; }
    if (p === '/__ocr_fail_take') { const fail = ocrFailN > 0; if (fail) ocrFailN--; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ fail })); return; }
    if (p === '/__ocr_empty') { ocrEmpty = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__chon_ban_an') { chonBanAnModal = url.searchParams.get('value') !== '0'; chonBanAnDaChon = ''; res.end('ok'); return; }
    if (p === '/__chon_ban_an_da_chon') { chonBanAnDaChon = String(url.searchParams.get('i') ?? ''); res.end('ok'); return; }
    if (p === '/__chon_ban_an_ket_qua') { res.end(chonBanAnDaChon); return; }
    if (p === '/__ocr_stale_toast') { ocrStaleToast = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__ocr_slow') { ocrSlowMs = Math.max(0, Number(url.searchParams.get('ms') ?? 0)); res.end('ok'); return; }
    if (p === '/__scan_canvas') { scanCanvas = url.searchParams.get('value') !== '0'; res.end('ok'); return; }
    if (p === '/__clicks_reset') { clicks.length = 0; res.end('ok'); return; }
    if (p === '/__form_set') { if (req.method === 'POST') { let body = ''; for await (const c of req) body += c; try { formSets.push(JSON.parse(body)); } catch {} res.end('ok'); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(formSets.splice(0))); return; }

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

    if (p === '/qla/api/mock-scan.pdf') {
      if (!authed(req)) { res.writeHead(401); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Scan_0009.pdf"', 'cache-control': 'no-store' });
      res.end(Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'));
      return;
    }
    if (p === '/qla/api/mock-scan.png') {
      if (!authed(req)) { res.writeHead(401); res.end(); return; }
      // PNG 1x1 giả, không chứa dữ liệu thật.
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9J6Z0AAAAASUVORK5CYII=', 'base64'));
      return;
    }

    if (p === '/qla/api/don') {
      if (!authed(req)) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return; }
      stats.apiCalls++;
      if (apiFailures-- > 0) { toasts.push({ level: 'error', text: 'Máy chủ phản hồi chậm. Vui lòng thử lại.', ms: 3000 }); res.writeHead(apiFailureStatus, { 'content-type': 'application/json' }); res.end('{"error":"temporary"}'); return; }
      if (expireAt && stats.apiCalls >= expireAt) { sessions.clear(); stats.expiries++; expireAt = 0; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"expired"}'); return; }
      const tab = url.searchParams.get('tab') ?? 'tong-so';
      const radio = url.searchParams.get('radio') ?? 'TAT_CA';
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
      const reqPageSize = Math.max(1, Number(url.searchParams.get('pageSize') ?? PAGE_SIZE));
      const byTab = (d: Don) => tab === 'cho-xu-ly' ? d.status === 'CHO_XU_LY' : tab === 'dang-xu-ly' ? d.status === 'DANG_XU_LY' : tab === 'da-xu-ly' ? false : true;
      const locSan = !!(url.searchParams.get('loaiAn') || url.searchParams.get('soVb'));
      const list = blank || emptyButCounter !== null || locSan ? [] : data.filter((d) => byTab(d) && (radio === 'TAT_CA' || d.status === radio)).filter((d) => tab !== 'cho-xu-ly' || (d.i < waitingCount && !daLuuIds.has(d.id)));
      const slice = list.slice((page - 1) * reqPageSize, page * reqPageSize);
      await new Promise((r) => setTimeout(r, listDelayMs)); // độ trễ mạng giả
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        total: list.length,
        counters: { all: counterMissing ? null : 294318, mine: counterMissing ? null : 4634, wait: counterMissing ? null : (emptyButCounter ?? (blank || locSan ? 0 : data.filter((d) => d.status === 'CHO_XU_LY' && d.i < waitingCount && !daLuuIds.has(d.id)).length)), doing: counterMissing ? null : 8 },
        rows: slice.map((d, k) => renderRow(d, (page - 1) * reqPageSize + k + 1, mixedSoHieu)),
      }));
      return;
    }

    if (p === '/qla/api/van-ban') {
      if (!authed(req)) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return; }
      stats.apiCalls++;
      if (expireAt && stats.apiCalls >= expireAt) { sessions.clear(); stats.expiries++; expireAt = 0; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"expired"}'); return; }
      const tab = url.searchParams.get('tab') ?? 'tat-ca';
      const n = tab === 'cho-ky' ? vanBanWaitingCount : 2;
      const rows = Array.from({ length: n }, (_, k) =>
        `<tr class="ant-table-row" data-row-key="vb-${tab}-${k + 1}"><td>${k + 1}</td><td>${100 + k}/CV-TANDTC</td><td>Văn bản giả ${k + 1}</td><td>1</td><td>25/11/2026</td><td>Thư ký Mẫu</td><td>Chờ ký</td><td></td></tr>`,
      );
      await new Promise((r) => setTimeout(r, listDelayMs));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        counters: { tatCa: 1093, nhap: 4, choDuyet: 0, choKy: vanBanWaitingCount, daKy: 1086, biTraLai: 1, daBanHanh: 2 },
        rows,
      }));
      return;
    }

    if (p === '/qla/api/edit-body') {
      if (!authed(req)) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"unauthorized"}'); return; }
      if (editExpireOnce) { editExpireOnce = false; sessions.clear(); stats.expiries++; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"expired"}'); return; }
      if (editFailN-- > 0) { toasts.push({ level: 'error', text: 'Máy chủ phản hồi chậm. Vui lòng thử lại.', ms: 3000 }); res.writeHead(503, { 'content-type': 'application/json' }); res.end('{"error":"temporary"}'); return; }
      if (editBrokenN-- > 0) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<div>Trang lạ, không có form</div>'); return; }
      if (editToastText) { toasts.push({ level: 'error', text: editToastText, ms: 4000 }); editToastText = ''; await new Promise((r) => setTimeout(r, 600)); }
      if (blankAfterEdit) blank = true;
      const uuid = url.searchParams.get('uuid') ?? '';
      if (missingUuids.has(uuid)) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not_found"}'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      const rawBody0 = uuidFixtures.get(uuid) ?? (editFixture === 'trung' ? editTrung : editTraLai);
      const rawBody = editVariant === 'cho-xu-ly' ? choXuLyVariant(rawBody0) : editVariant === 'thieu' ? thieuVariant(rawBody0, true) : editVariant === 'thieu-gt' ? thieuVariant(rawBody0, false) : editVariant === 'kho' ? thieuVariant(rawBody0, false, true) : editVariant === 'ten-co-quan' ? thieuVariant(rawBody0, true).replace('value="Lê Văn Mẫu A"', 'value="Tòa án nhân dân Tối cao; Cơ quan Điều tra Viện kiểm sát nhân dân Tối cao"') : rawBody0;
      res.end(fixtureBody(rawBody).replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, uuid));
      return;
    }

    if (p.startsWith('/qla/')) {
      if (!authed(req)) return redirect(res, '/sso/login?redirect=' + encodeURIComponent(p));
      if (p === '/qla/callback') return redirect(res, '/qla/');
      // Mô phỏng 30/11: trang /qla/ tải hỏng (tệp JS không về) → trang trắng hoàn toàn
      if (p === '/qla/' && blankRootN > 0) { blankRootN--; return html(res, '<!doctype html><html><head><title>Hệ thống Quản Lý Án</title></head><body></body></html>'); }
      const hide = hideMenu === 'none' ? '' : '<style>aside{display:none}</style>' +
        (hideMenu === 'toggle' ? '<header><button class="ant-layout-sider-trigger" onclick="document.querySelector(\'aside\').style.display=\'block\'">≡</button></header>' : '');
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
        setVanBanWaitingCount: (n) => { vanBanWaitingCount = Math.max(0, Math.min(20, n)); },
        setEmptyButCounter: (n) => { emptyButCounter = n; },
        setCounterMissing: (b) => { counterMissing = b; },
        resetListScenario: () => { blank = false; emptyButCounter = null; counterMissing = false; listDelayMs = 250; waitingCount = 22; mixedSoHieu = false; dropdownCloseImmediately = false; },
        injectToast: (level, text, ms = 3000) => { toasts.push({ level, text, ms }); },
        failApi: (n, status = 503) => { apiFailures = n; apiFailureStatus = status; },
        setMixedSoHieu: (b) => { mixedSoHieu = b; },
        setDropdownCloseImmediately: (b) => { dropdownCloseImmediately = b; },
        setUuidFixture: (uuid, htmlText) => { uuidFixtures.set(uuid, htmlText); },
        clearUuidFixtures: () => { uuidFixtures.clear(); },
        getWaitingRows: () => data.filter((d) => d.status === 'CHO_XU_LY' && d.i < waitingCount).map((d) => ({ id: d.id, ma: d.ma })),
        close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMock(Number(process.env.PORT ?? 5050));
  console.log(`Mock e-QLTA: ${m.base}  (CCCD ${MOCK_USER} / mật khẩu ${MOCK_PASS})`);
}
