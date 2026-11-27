export function formatDonLabel(
  soHieuDon: string | null | undefined,
  urlDonId: string | null | undefined,
): string {
  const so = (soHieuDon ?? '').trim() || 'không số hiệu';
  const uid8 = (urlDonId ?? '').trim().slice(0, 8);
  return uid8 ? `${so} [${uid8}]` : so;
}

export function donLabel(
  don: { thongTinChung?: { soHieuDon?: string | null } | null; urlDonId?: string | null } | null | undefined,
): string {
  return formatDonLabel(don?.thongTinChung?.soHieuDon, don?.urlDonId);
}
