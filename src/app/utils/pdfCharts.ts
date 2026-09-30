// ============================================================
// Grafik native jsPDF untuk Laporan Sensus Jemaat (PDF)
// ============================================================
// Semua fungsi di sini menggambar grafik langsung dengan primitif jsPDF
// (rect/triangle/garis) -- BUKAN screenshot dari chart recharts yang ada
// di layar. Alasannya: hasilnya vektor (tajam di segala ukuran cetak),
// tidak perlu dependency tambahan (mis. html2canvas), dan ukuran file PDF
// tetap kecil. Palet warna & gaya SENGAJA disamakan dengan chart recharts
// di layar (lihat `COLORS` di LaporanSensus.tsx) supaya laporan cetak dan
// tampilan aplikasi terasa satu kesatuan.
//
// Konvensi unit: semua ukuran dalam mm (satuan dokumen jsPDF pada
// `new jsPDF({ unit: 'mm' })` yang dipakai LaporanSensus.tsx).

export type ChartDatum = { name: string; value: number };

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const bigint = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255];
}

/** Menggambar satu potongan pie/donat sebagai SATU poligon terisi (pusat ->
 * titik-titik di sepanjang busur -> kembali ke pusat, ditutup otomatis lewat
 * `doc.lines(..., closed=true)`). jsPDF tidak punya primitif "arc terisi",
 * jadi busur diaproksimasi dgn banyak titik lurus -- tapi SEBAGAI SATU path
 * (bukan fan-of-triangles terpisah): mengisi dgn banyak segitiga terpisah
 * meninggalkan garis rambut (hairline seam) di tiap sambungan segitiga saat
 * dirender (terlihat jelas saat di-print/di-zoom). Satu poligon tidak
 * punya sambungan internal, jadi hasilnya benar-benar mulus. */
function drawPieSlice(doc: any, cx: number, cy: number, radius: number, startRad: number, endRad: number, rgb: [number, number, number]) {
  const sweep = endRad - startRad;
  if (sweep <= 0) return;
  const steps = Math.max(2, Math.ceil((sweep * 180) / Math.PI / 2)); // ~1 titik per 2 derajat busur
  const arcPoints: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = startRad + (sweep * i) / steps;
    arcPoints.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
  }
  // doc.lines() butuh segmen RELATIF [dx, dy] dari titik sebelumnya, dimulai
  // dari (cx, cy) -- bukan koordinat absolut.
  const segments: [number, number][] = [];
  let prevX = cx, prevY = cy;
  for (const [px, py] of arcPoints) {
    segments.push([px - prevX, py - prevY]);
    prevX = px; prevY = py;
  }
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.01);
  // style 'FD' (fill+stroke tipis warna sama) menutup celah anti-alias di
  // tepi luar poligon yang kadang masih muncul dgn 'F' saja.
  doc.lines(segments, cx, cy, [1, 1], 'FD', true);
}

/** Grafik batang horizontal (dipakai utk Distribusi Usia -- kategori di
 * sumbu Y, nilai di sumbu X, sama seperti chart recharts `layout="vertical"`
 * di layar). Mengembalikan posisi Y setelah grafik selesai digambar. */
export function pdfHBarChart(doc: any, opts: {
  x: number; y: number; width: number; data: ChartDatum[]; color: string;
  barHeight?: number; gap?: number; labelWidth?: number;
}): number {
  const { x, y, width, data, color, barHeight = 6, gap = 3.5, labelWidth = 40 } = opts;
  const maxValue = Math.max(1, ...data.map(d => d.value));
  const trackX = x + labelWidth;
  const trackWidth = width - labelWidth - 14; // sisakan ruang label angka di ujung kanan
  const rgb = hexToRgb(color);
  let cy = y;

  // Baseline sumbu (garis tipis, warna netral -- resesif, bukan elemen fokus)
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(trackX, cy - 2, trackX, cy + data.length * (barHeight + gap) - gap + 2);

  for (const d of data) {
    const barW = Math.max(0.8, (d.value / maxValue) * trackWidth);

    // Label kategori (kiri)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    const labelLines = doc.splitTextToSize(d.name, labelWidth - 3);
    doc.text(labelLines, x, cy + barHeight / 2 + 1.3, { align: 'left' });

    // Batang
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.roundedRect(trackX, cy, barW, barHeight, 0.9, 0.9, 'F');

    // Nilai (kanan batang)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text(String(d.value), trackX + barW + 2, cy + barHeight / 2 + 1.3);

    cy += barHeight + gap;
  }
  return cy - gap;
}

/** Grafik batang berkelompok vertikal (dipakai utk Perbandingan Sektor:
 * Laki-laki vs Perempuan per sektor). Menyertakan legenda di atas grafik.
 * Mengembalikan posisi Y setelah grafik+legenda selesai digambar. */
export function pdfGroupedVBarChart(doc: any, opts: {
  x: number; y: number; width: number; height: number;
  categories: string[];
  series: { label: string; color: string; values: number[] }[];
}): number {
  const { x, y, width, height, categories, series } = opts;
  let cy = y;

  // Legenda
  doc.setFontSize(7.5);
  let lx = x;
  for (const s of series) {
    const rgb = hexToRgb(s.color);
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.roundedRect(lx, cy, 3, 3, 0.6, 0.6, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(s.label, lx + 4.2, cy + 2.6);
    lx += 4.2 + doc.getTextWidth(s.label) + 7;
  }
  cy += 7;

  const chartH = height;
  const baselineY = cy + chartH;
  const maxValue = Math.max(1, ...series.flatMap(s => s.values));

  // Baseline
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(x, baselineY, x + width, baselineY);

  const slotWidth = width / categories.length;
  const barGap = 1.2;
  const barWidth = (slotWidth - 8 - barGap * (series.length - 1)) / series.length;

  categories.forEach((cat, ci) => {
    const slotX = x + ci * slotWidth + 4;
    series.forEach((s, si) => {
      const val = s.values[ci] || 0;
      const barH = (val / maxValue) * (chartH - 6);
      const barX = slotX + si * (barWidth + barGap);
      const barY = baselineY - barH;
      const rgb = hexToRgb(s.color);
      doc.setFillColor(rgb[0], rgb[1], rgb[2]);
      if (barH > 0) doc.roundedRect(barX, barY, barWidth, barH, 0.7, 0.7, 'F');

      // Nilai di atas batang
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(15, 23, 42);
      doc.text(String(val), barX + barWidth / 2, barY - 1.3, { align: 'center' });
    });

    // Label kategori di bawah baseline
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(cat, slotX + (slotWidth - 8) / 2, baselineY + 4.5, { align: 'center' });
  });

  return baselineY + 8;
}

/** Grafik donat (pie dgn lubang tengah) + legenda di sampingnya. Warna
 * kategori ditetapkan tetap berdasarkan urutan data asli (bukan berdasar
 * urutan setelah entri bernilai 0 disaring) -- identitas kategori selalu
 * dapat warna yang sama, konsisten dgn chart recharts di layar. */
export function pdfDonutChart(doc: any, opts: {
  cx: number; cy: number; radius: number; data: ChartDatum[]; colors: string[];
  legendX: number; legendY: number; legendWidth?: number;
  centerLabel?: string; centerValue?: string;
}): number {
  const { cx, cy, radius, data, colors, legendX, legendWidth = 62 } = opts;
  let legendY = opts.legendY;
  const total = data.reduce((s, d) => s + d.value, 0);

  let angle = -Math.PI / 2; // mulai dari jam 12, sama seperti recharts
  data.forEach((d, i) => {
    if (d.value <= 0 || total <= 0) return;
    const sweep = (d.value / total) * Math.PI * 2;
    drawPieSlice(doc, cx, cy, radius, angle, angle + sweep, hexToRgb(colors[i % colors.length]));
    angle += sweep;
  });

  // Lubang donat (warna latar kartu -- putih)
  doc.setFillColor(255, 255, 255);
  doc.circle(cx, cy, radius * 0.55, 'F');

  if (opts.centerValue) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(opts.centerValue, cx, cy + 1.2, { align: 'center' });
  }
  if (opts.centerLabel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(opts.centerLabel, cx, cy + 4.6, { align: 'center' });
  }

  // Legenda: swatch + label + nilai + persentase
  data.forEach((d, i) => {
    const pct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0';
    const rgb = hexToRgb(colors[i % colors.length]);
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.roundedRect(legendX, legendY - 2.6, 3, 3, 0.6, 0.6, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(51, 65, 85);
    const labelLines = doc.splitTextToSize(d.name, legendWidth - 22);
    doc.text(labelLines, legendX + 4.2, legendY);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${d.value} (${pct}%)`, legendX + legendWidth, legendY, { align: 'right' });

    legendY += 5.4 * Math.max(1, labelLines.length);
  });

  return Math.max(cy + radius + 4, legendY);
}
