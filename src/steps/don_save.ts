import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { WorkError, type StepFn } from '../engine/types';
import { PHIEN_BAN_BO_DOC } from './don_read';

const safeUrl = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };

/** Ghi hồ sơ đã đọc của một đơn thành file JSON CỤC BỘ (data/runs/<runId>/don/<uuid>.json). Không gửi đi đâu. */
export const luu_ho_so: StepFn = async (ctx, params) => {
  const don = ctx.vars.don; const lq = ctx.vars.lienQuan;
  if (!don || !don.urlDonId) throw new WorkError('no_don', 'Chưa có dữ liệu đơn để lưu hồ sơ (cần read_don trước).', undefined, 'error');
  const dir = path.join(dirs.runs, ctx.runId, 'don'); fs.mkdirSync(dir, { recursive: true });
  const canhBao = [...(don.canhBao ?? []), ...(lq?.canhBao ?? [])];
  const record = {
    meta: { docLuc: new Date().toISOString(), runId: ctx.runId, flowId: ctx.flowId, url: safeUrl(ctx.page.url()), phienBanBoDoc: PHIEN_BAN_BO_DOC },
    don, lienQuan: { banAn: lq?.banAn ?? [], ketQuaGiaiQuyet: lq?.ketQuaGiaiQuyet ?? [], don: lq?.don ?? [] }, canhBao,
    thongBaoHeThongGapKhiDoc: ctx.watcher.recentNotices?.() ?? [],
  };
  fs.writeFileSync(path.join(dir, `${don.urlDonId}.json`), JSON.stringify(record, null, 2));
  // Sổ ca: bản lưu chung theo mã đơn (data/cases/<uuid>.json) để lần sau bỏ qua đơn đã lấy; dùng để học quy tắc.
  if (params.soCa) {
    fs.mkdirSync(dirs.cases, { recursive: true });
    fs.writeFileSync(path.join(dirs.cases, `${don.urlDonId}.json`), JSON.stringify({ ...record, soCa: { tab: ctx.vars.openedDon?.tab ?? null, laySauTuRun: ctx.runId } }, null, 2));
  }
  // tóm tắt KHÔNG chứa họ tên/địa chỉ: dùng cho tab Kết quả
  const sumFile = path.join(dirs.runs, ctx.runId, 'don-summary.json');
  let sum: any[] = []; try { sum = JSON.parse(fs.readFileSync(sumFile, 'utf8')); } catch { sum = []; }
  sum = sum.filter((x) => x.urlDonId !== don.urlDonId);
  sum.push({ urlDonId: don.urlDonId, maDon: don.tieuDe.maDon, loaiForm: don.loaiForm, soNguoiDungDon: don.nguoiDungDon.length, soDonLienQuan: record.lienQuan.don.length, soBanAnLienQuan: record.lienQuan.banAn.length, soKetQuaGiaiQuyet: record.lienQuan.ketQuaGiaiQuyet.length, soCanhBao: canhBao.length, daXuLy: don.thanhTienTrinh.daXuLy });
  fs.writeFileSync(sumFile, JSON.stringify(sum, null, 2));
  const msg = `Đã lưu hồ sơ đơn ${don.tieuDe.maDon} (${don.loaiForm}): ${record.lienQuan.don.length} đơn liên quan, ${canhBao.length} cảnh báo.`;
  ctx.log.info(msg); return { message: msg };
};
