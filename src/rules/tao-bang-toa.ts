/**
 * Lệnh `npm run tao-bang-toa`: đọc data/cases/*.json, trích xuất cặp
 * (toaRaBanAn → donViChuyenDenToaKhac) từ các ca có kết quả "Tòa khác",
 * gợi ý data/rules/toa-cap-tren.de-xuat.json để Phong xem xét bổ sung vào bảng user.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dirs, files } from '../paths';
import { chuanHoaTenToa, lamSachTenToa } from './toa';
import type { CaRecord } from './types';

const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

function main(): void {
  const casesDir = dirs.cases;
  if (!fs.existsSync(casesDir)) {
    console.error(`Thư mục sổ ca không tồn tại: ${casesDir}`);
    process.exit(1);
  }

  const files_list = fs.readdirSync(casesDir).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  const bang = new Map<string, { toa_nhan: Set<string>; files: string[] }>();
  let soCaCoKetQua = 0;
  let soCaKhongToa = 0;

  for (const fname of files_list) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(casesDir, fname), 'utf8'));
    } catch {
      continue;
    }
    const record = parsed as CaRecord;
    const don = record?.don;
    const noiChuyenDen = (don?.xuLy?.noiChuyenDen ?? '').trim();
    if (fold(noiChuyenDen) !== 'toa khac') continue;
    const toaNhan = (don?.xuLy?.donViChuyenDenToaKhac ?? '').trim();

    // Lấy tên tòa ra bản án sơ thẩm
    const toaRaBanAn =
      (don?.banAn?.toaXetXu ?? '').trim() ||
      (record?.lienQuan?.banAn ?? []).find((b) => b?.deNghiXemXet === true)?.toaRaBanAn?.trim() ||
      '';

    if (!toaRaBanAn || !toaNhan) {
      soCaKhongToa++;
      continue;
    }
    soCaCoKetQua++;
    const keyNorm = chuanHoaTenToa(toaRaBanAn);
    if (!bang.has(keyNorm)) bang.set(keyNorm, { toa_nhan: new Set(), files: [] });
    bang.get(keyNorm)!.toa_nhan.add(toaNhan.trim());
    bang.get(keyNorm)!.files.push(fname);
  }

  const bangObj: Record<string, string> = {};
  const mauThuanList: Array<{ toa_cap_duoi: string; toa_nhan: string[] }> = [];

  for (const [normKey, info] of [...bang.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'))) {
    const toaNhanList = [...info.toa_nhan];
    // Lấy tên gốc (đẹp nhất = có nhiều chữ hoa đầu nhất)
    const tenGoc = lamSachTenToa(normKey.replace(/\b\w/g, (c) => c.toUpperCase()));
    if (toaNhanList.length > 1) {
      mauThuanList.push({ toa_cap_duoi: tenGoc, toa_nhan: toaNhanList });
      // Vẫn ghi vào bảng nhưng để rỗng
      bangObj[normKey] = '';
    } else {
      bangObj[normKey] = toaNhanList[0];
    }
  }

  const result = {
    phienBan: `de-xuat-${new Date().toISOString().slice(0, 10)}`,
    ghiChu: `Sinh tự động từ ${soCaCoKetQua} ca có kết quả Tòa khác (${soCaKhongToa} ca thiếu tên tòa bị bỏ qua). Phong xem xét rồi copy vào data/rules/toa-cap-tren.user.json.`,
    bang: bangObj,
  };

  const outPath = files.toaCapTrenDeXuat;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');

  console.log(`\n=== KẾT QUẢ GỢI Ý BẢNG TÒA CẤP TRÊN ===`);
  console.log(`Ca có kết quả "Tòa khác": ${soCaCoKetQua}`);
  console.log(`Ca thiếu tên tòa (bỏ qua): ${soCaKhongToa}`);
  console.log(`Số cặp trong bảng gợi ý  : ${Object.keys(bangObj).length}`);
  console.log(`Xuất ra: ${outPath}`);

  if (mauThuanList.length > 0) {
    console.log(`\n!!! CẶP MÂU THUẪN (cùng tòa cấp dưới, nhiều tòa nhận khác nhau) — cần Phong xác nhận:`);
    for (const m of mauThuanList) {
      console.log(`  - ${m.toa_cap_duoi} → ${m.toa_nhan.join(' | ')}`);
    }
  } else {
    console.log(`Không có cặp mâu thuẫn.`);
  }
}

main();
