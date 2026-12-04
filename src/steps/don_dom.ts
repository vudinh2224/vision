/**
 * Mã chạy TRONG trình duyệt, viết dạng chuỗi JS thuần (không qua tsx) để tránh lỗi "__name is not defined".
 * Chỉ ĐỌC DOM của trang sửa đơn đang xem (.don-edit-page; dự phòng .keepalive-cache-div.active có chứa form, rồi body).
 * Trả về dữ liệu thô; việc phân tích làm ở phía Node.
 */
export interface RawField { tag: string; type: string; value: string; shown: string | null; checked: boolean; radios: Array<{ value: string; checked: boolean; label: string; labelChecked: boolean }> | null }
export interface RawCell { text: string; links: string[]; buttons: string[]; tags: string[]; radioChecked: boolean | null }
export interface RawRow { key: string | null; cells: RawCell[] }
export interface RawTable { header: string[]; rows: RawRow[]; heading: string | null; hasNextPage: boolean }
export interface RawPage {
  title: string; saved: string[]; buocXong?: boolean | null; fields: Record<string, RawField>; radiosByName: Record<string, RawField['radios']>;
  hanKhangNghi: string | null; tables: RawTable[];
  banScan?: { coKhungXem: boolean; soPhanTu: number; coThongBaoKhongTaiDuoc: boolean };
}

export const PAGE_DUMP_JS = `(() => {
  // Trang sửa đơn THẬT nằm trong .don-edit-page (KHÔNG nằm trong .keepalive-cache-div.active, div đó rỗng ở fixture thật).
  let root = document.querySelector('.don-edit-page');
  if (!root) { const a = document.querySelector('.keepalive-cache-div.active'); root = a && a.querySelector('[id^="thongTin"]') ? a : document.body; }
  const txt = (e) => (e ? (e.innerText || e.textContent || '') : '').replace(/[\\u00a0]/g, ' ').trim();
  const flat = (e) => txt(e).replace(/\\s+/g, ' ');
  const fields = {};
  root.querySelectorAll('[id^="thongTin"],[id^="nguoiLienQuan"],#loaiDon,#loaiDonChuyen').forEach((e) => {
    if (fields[e.id]) return;
    const sel = e.closest('.ant-select');
    const item = sel ? sel.querySelector('.ant-select-selection-item') : null;
    const isDiv = e.tagName === 'DIV';
    fields[e.id] = {
      tag: e.tagName.toLowerCase(), type: e.type || '', value: isDiv ? '' : String(e.value == null ? '' : e.value),
      shown: item ? String(item.getAttribute('title') || item.textContent || '').trim() : null, checked: e.checked === true,
      radios: isDiv ? Array.from(e.querySelectorAll('input[type=radio]')).map((r) => ({ value: r.value, checked: r.checked, label: flat(r.closest('label')), labelChecked: /checked/.test((r.closest('label') || {}).className || '') })) : null,
    };
  });
  const radiosByName = {};
  root.querySelectorAll('input[type=radio][name]').forEach((r) => {
    (radiosByName[r.name] = radiosByName[r.name] || []).push({ value: r.value, checked: r.checked, label: flat(r.closest('label')), labelChecked: /checked/.test((r.closest('label') || {}).className || '') });
  });
  const titleEl = root.querySelector('.ant-page-header-heading-title') || root.querySelector('.app-page-container-title-with-back') || document.querySelector('.ant-page-header-heading-title');
  const saved = Array.from(root.querySelectorAll('.htd-buoc__phu')).map((e) => flat(e));
  // Bước "Thêm mới và xử lý đơn" đã HOÀN THÀNH (chấm --xong). Đơn chờ xử lý vẫn hiện tóm tắt mặc định (vd "Nội bộ · Đơn đủ điều kiện · Không", hệ thật 02/12) nhưng chấm là --dang-lam.
  const coThanhTienTrinh = !!root.querySelector('.htd-buoc'); const buocXong = coThanhTienTrinh ? !!root.querySelector('.htd-buoc__cham--xong') : null;
  let han = null;
  Array.from(root.querySelectorAll('*')).forEach((e) => { if (han === null && e.children.length === 0 && /^Hạn kháng nghị\\s*:/.test((e.textContent || '').trim())) han = (e.textContent || '').trim(); });
  const headings = Array.from(root.querySelectorAll('*')).filter((e) => e.children.length <= 2 && /^(Nguyên đơn\\/Người khởi kiện|Bị đơn\\/Người bị kiện|Người có quyền lợi, nghĩa vụ liên quan)/.test(flat(e)) && flat(e).length < 90);
  const tables = Array.from(root.querySelectorAll('.ant-table-wrapper')).map((w) => {
    const header = Array.from(w.querySelectorAll('thead th')).map((x) => flat(x));
    const rows = Array.from(w.querySelectorAll('tbody tr.ant-table-row')).map((tr) => ({
      key: tr.getAttribute('data-row-key'),
      cells: Array.from(tr.querySelectorAll(':scope > td')).map((td) => ({
        text: txt(td), links: Array.from(td.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') || ''),
        buttons: Array.from(td.querySelectorAll('button')).map((b) => flat(b)).filter(Boolean),
        tags: Array.from(td.querySelectorAll('.ant-tag')).map((t) => flat(t)),
        radioChecked: td.querySelector('input[type=radio]') ? td.querySelector('input[type=radio]').checked : null,
      })),
    }));
    let heading = null;
    headings.forEach((h) => { if (h.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING) heading = flat(h).replace(/Thêm mới$/, '').trim(); });
    const holder = w.parentElement || w;
    const nextLi = holder.querySelector('li.ant-pagination-next:not(.ant-pagination-disabled)');
    return { header, rows, heading, hasNextPage: !!nextLi };
  });
  const pdfEls = root.querySelectorAll('iframe, embed, object, canvas, [class*="pdf" i]');
  const msgTxt = txt(document.querySelector('.ant-message'));
  const banScan = {
    coKhungXem: pdfEls.length > 0,
    soPhanTu: pdfEls.length,
    coThongBaoKhongTaiDuoc: /Không thể tải file/i.test(txt(root)) || /Không thể tải file/i.test(msgTxt),
  };
  return { title: flat(titleEl), saved, buocXong, fields, radiosByName, hanKhangNghi: han, tables, banScan };
})()`;
