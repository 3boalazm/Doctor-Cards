/** Renders the booking ticket to a PNG (canvas), so the patient can keep it in their photos. Client-only. */
export type TicketData = {
  code: string; doctorName: string; specialty: string; patientName: string; place: string;
  dateLabel: string; timeLabel: string; fee: string; followUp: string; insurance: string; clinicPhone: string;
  profileUrl: string; locale: 'ar' | 'en';
};

const LABELS = {
  ar: { title: 'تذكرة حجز', doctor: 'الطبيب', from: 'من', to: 'إلى', date: 'اليوم', time: 'الميعاد', fee: 'الكشف', followUp: 'الإعادة', insurance: 'التأمين', phone: 'تليفون العيادة', note: 'طلب حجز — العيادة هتأكد معاك الميعاد.', scan: 'امسح الكود لفتح صفحة الطبيب' },
  en: { title: 'Visit ticket', doctor: 'Doctor', from: 'From', to: 'To', date: 'Day', time: 'Time', fee: 'Consultation', followUp: 'Follow-up', insurance: 'Insurance', phone: 'Clinic phone', note: 'Booking request — the clinic will confirm your time.', scan: 'Scan to open the doctor’s page' },
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let out = text; while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
  return `${out}…`;
}

export async function renderTicketPng(data: TicketData, fonts: { body: string; display: string }): Promise<Blob> {
  const L = LABELS[data.locale];
  const rtl = data.locale === 'ar';
  const W = 1080, H = 1720, P = 72;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  await document.fonts?.ready;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  const start = rtl ? W - P : P; // text anchor on the reading side
  const align: CanvasTextAlign = rtl ? 'right' : 'left';
  const col = (i: number) => rtl ? W - P - i * ((W - 2 * P) / 3) : P + i * ((W - 2 * P) / 3);

  ctx.fillStyle = '#e8e2d4'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fffbf2'; roundRect(ctx, 36, 36, W - 72, H - 72, 48); ctx.fill();
  ctx.save(); roundRect(ctx, 36, 36, W - 72, H - 72, 48); ctx.clip();
  ctx.fillStyle = '#c2410c'; ctx.fillRect(36, 36, W - 72, 150); ctx.restore();

  ctx.textBaseline = 'middle'; ctx.fillStyle = '#fffbf2';
  ctx.textAlign = align; ctx.font = `800 48px ${fonts.display}`; ctx.fillText(L.title, start, 111);
  ctx.textAlign = rtl ? 'left' : 'right'; ctx.font = `700 36px ${fonts.body}`; ctx.fillText(data.code, rtl ? P : W - P, 111);

  ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  const label = (text: string, x: number, y: number) => { ctx.fillStyle = '#7a7266'; ctx.font = `500 30px ${fonts.body}`; ctx.fillText(text, x, y); };
  const value = (text: string, x: number, y: number, size = 40, max = 280) => {
    ctx.fillStyle = '#1e1a14'; ctx.font = `700 ${size}px ${fonts.body}`;
    // Latin-only values (phones, fees like "1500", codes) are drawn LTR so "+20 100…" never reads backwards.
    const latin = !/[\u0600-\u06ff]/.test(text);
    if (latin && rtl) { ctx.save(); ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.fillText(fit(ctx, text, max), x, y); ctx.restore(); return; }
    ctx.fillText(fit(ctx, text, max), x, y);
  };

  label(L.doctor, start, 268);
  ctx.fillStyle = '#1e1a14'; ctx.font = `800 64px ${fonts.display}`; ctx.fillText(fit(ctx, data.doctorName, W - 2 * P), start, 352);
  ctx.fillStyle = '#7a7266'; ctx.font = `500 34px ${fonts.body}`; ctx.fillText(fit(ctx, data.specialty, W - 2 * P), start, 408);

  // route: patient → clinic
  label(L.from, start, 512);
  ctx.textAlign = rtl ? 'left' : 'right'; label(L.to, rtl ? P : W - P, 512); ctx.textAlign = align;
  ctx.fillStyle = '#1e1a14'; ctx.font = `800 54px ${fonts.display}`;
  ctx.textAlign = align; ctx.fillText(fit(ctx, data.patientName, 380), start, 584);
  ctx.textAlign = rtl ? 'left' : 'right'; ctx.fillText(fit(ctx, data.place, 380), rtl ? P : W - P, 584);
  ctx.textAlign = align;
  ctx.strokeStyle = '#c9bfae'; ctx.lineWidth = 4; ctx.setLineDash([14, 12]);
  ctx.beginPath(); ctx.moveTo(P, 640); ctx.lineTo(W - P, 640); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#c2410c'; ctx.beginPath(); ctx.arc(W / 2, 640, 14, 0, Math.PI * 2); ctx.fill();

  const rows: [string, string][][] = [
    [[L.date, data.dateLabel], [L.time, data.timeLabel], [L.fee, data.fee || '—']],
    [[L.followUp, data.followUp || '—'], [L.insurance, data.insurance || '—'], [L.phone, data.clinicPhone || '—']],
  ];
  rows.forEach((row, r) => row.forEach(([k, v], i) => { label(k, col(i), 740 + r * 150); value(v, col(i), 796 + r * 150, v.length > 12 ? 30 : 38, (W - 2 * P) / 3 - 16); }));

  // stub
  const stubY = 1110;
  ctx.strokeStyle = '#c9bfae'; ctx.setLineDash([14, 12]); ctx.beginPath(); ctx.moveTo(60, stubY); ctx.lineTo(W - 60, stubY); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#e8e2d4'; ctx.beginPath(); ctx.arc(36, stubY, 26, 0, Math.PI * 2); ctx.arc(W - 36, stubY, 26, 0, Math.PI * 2); ctx.fill();
  const { default: QR } = await import('qrcode');
  const qr = new Image(); qr.src = await QR.toDataURL(data.profileUrl, { margin: 1, width: 360, errorCorrectionLevel: 'M', color: { dark: '#1e1a14', light: '#fffbf2' } });
  await qr.decode();
  const qrX = rtl ? P : W - P - 300;
  ctx.drawImage(qr, qrX, stubY + 70, 300, 300);
  const textX = rtl ? W - P : P;
  ctx.save(); ctx.direction = 'ltr'; ctx.textAlign = rtl ? 'right' : 'left'; ctx.fillStyle = '#1e1a14'; ctx.font = `700 56px ${fonts.body}`; ctx.fillText(data.code, textX, stubY + 150); ctx.restore(); ctx.textAlign = align;
  ctx.fillStyle = '#5d564b'; ctx.font = `500 32px ${fonts.body}`;
  const wrap = (text: string, y: number, max: number) => {
    const words = text.split(' '); let line = ''; let yy = y;
    for (const word of words) { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > max && line) { ctx.fillText(line, textX, yy); line = word; yy += 46; } else line = next; }
    if (line) ctx.fillText(line, textX, yy); return yy;
  };
  const after = wrap(L.note, stubY + 220, W - 2 * P - 340);
  wrap(L.scan, after + 62, W - 2 * P - 340);
  ctx.fillStyle = '#b3a995'; ctx.font = `700 26px ${fonts.body}`; ctx.textAlign = 'center'; ctx.fillText('DOCTOR CARDS', W / 2, H - 80);

  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png'));
}
