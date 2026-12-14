import type { SaleLine, SalePayment, SaleTotals } from '@pos-dz/shared';
import type { Locale } from '../i18n/LanguageContext';
import { formatCurrency } from '../format';

/**
 * La plupart des imprimantes thermiques ESC/POS n'ont pas de jeu de caractères arabe
 * correctement formé (liaison des lettres, RTL). La solution fiable est de dessiner le ticket
 * sur un canvas (qui gère nativement `direction: rtl` et le shaping via le moteur de rendu texte
 * du navigateur/Electron) puis d'imprimer le résultat comme une image raster — voir
 * escpos-raster.ts. Ça unifie aussi le rendu FR/AR sur une même image, plus fidèle au branding.
 */

const DOTS_PER_MM_203DPI = 8; // imprimantes thermiques standard 203 dpi ≈ 8 dots/mm

export interface ReceiptRenderInput {
  widthMm: 80 | 58;
  header: string;
  /** Logo du commerce (data URL) — dessiné en haut du ticket, en noir et blanc. */
  logoUrl?: string;
  footer?: string;
  saleNumber: string;
  dateLabel: string;
  lines: SaleLine[];
  shares?: SalePayment[];
  totals: SaleTotals;
  locale: Locale;
}

const RECEIPT_LABELS: Record<Locale, { ticket: string; total: string; stampDuty: string }> = {
  fr: { ticket: 'Ticket', total: 'Total', stampDuty: 'Dont timbre fiscal' },
  ar: { ticket: 'التذكرة', total: 'الإجمالي', stampDuty: 'منها الطابع الجبائي' },
};

export async function renderReceiptToImageData(input: ReceiptRenderInput): Promise<ImageData> {
  const formatDZD = (cents: number) => formatCurrency(cents, input.locale);
  const labels = RECEIPT_LABELS[input.locale];
  const widthDots = input.widthMm * DOTS_PER_MM_203DPI; // 576 (80mm) ou 464 (58mm)
  const paddingX = 16;
  const lineHeight = 28;
  const logo = input.logoUrl ? await loadLogo(input.logoUrl) : null;
  let logoW = 0;
  let logoH = 0;
  if (logo) {
    const scale = Math.min((widthDots * 0.6) / logo.width, 140 / logo.height);
    logoW = Math.round(logo.width * scale);
    logoH = Math.round(logo.height * scale);
  }
  const estimatedHeight =
    (logo ? logoH + 16 : 0) + 220 + (input.shares?.length ?? 0) * lineHeight + input.lines.length * lineHeight * 2 + (input.footer ? 60 : 0);

  // Le canvas ne va chercher une police @font-face qu'une fois `document.fonts` confirmé chargé —
  // sans ce await, le premier ticket imprimé après le chargement de la page retombe sur le
  // fallback sans-serif tant que Tajawal n'est pas prêt.
  if (input.locale === 'ar') {
    await Promise.all([document.fonts.load('400 16px Tajawal'), document.fonts.load('700 16px Tajawal')]);
  }

  const canvas = document.createElement('canvas');
  canvas.width = widthDots;
  canvas.height = estimatedHeight;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';

  let y = 30;

  if (logo) {
    ctx.drawImage(logo, Math.round((canvas.width - logoW) / 2), 10, logoW, logoH);
    y = 10 + logoH + 36;
  }

  // En arabe, le bord "début de ligne" (où s'alignent libellés et noms d'article) est à droite du
  // ticket ; le montant, toujours en chiffres latins, reste à l'opposé — voir formatCurrency.
  const isRtl = input.locale === 'ar';
  const startX = isRtl ? canvas.width - paddingX : paddingX;
  const endX = isRtl ? paddingX : canvas.width - paddingX;
  const startAlign: CanvasTextAlign = isRtl ? 'right' : 'left';
  const endAlign: CanvasTextAlign = isRtl ? 'left' : 'right';
  // Les libellés et le texte article en arabe utilisent Tajawal (chargée ci-dessus) ; le fallback
  // générique reste pour le français, dont les noms d'article latins n'ont pas besoin d'auto-hébergement ici.
  const family = isRtl ? '"Tajawal", sans-serif' : 'sans-serif';

  ctx.textAlign = 'center';
  ctx.font = `bold 26px ${family}`;
  ctx.fillText(input.header, canvas.width / 2, y);
  y += 34;

  ctx.font = `16px ${family}`;
  ctx.fillText(`${labels.ticket} ${input.saleNumber}`, canvas.width / 2, y);
  y += 20;
  ctx.fillText(input.dateLabel, canvas.width / 2, y);
  y += 20;

  drawRule(ctx, canvas.width, y, paddingX);
  y += 20;

  for (const line of input.lines) {
    ctx.textAlign = startAlign;
    ctx.font = '17px sans-serif';
    ctx.fillText(`${line.name.fr} × ${line.quantity}`, startX, y);
    ctx.textAlign = endAlign;
    ctx.fillText(formatDZD(line.lineTotalCents), endX, y);
    y += lineHeight;

    if (line.name.ar) {
      ctx.save();
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.font = '17px "Tajawal", sans-serif';
      ctx.fillText(line.name.ar, canvas.width - paddingX, y);
      ctx.restore();
      y += lineHeight;
    }
  }

  drawRule(ctx, canvas.width, y, paddingX);
  y += 26;

  ctx.font = `bold 22px ${family}`;
  ctx.textAlign = startAlign;
  ctx.fillText(labels.total, startX, y);
  ctx.textAlign = endAlign;
  ctx.fillText(formatDZD(input.totals.grandTotalCents), endX, y);
  y += 26;

  if (input.totals.stampDutyCents > 0) {
    ctx.font = `15px ${family}`;
    ctx.textAlign = startAlign;
    ctx.fillText(labels.stampDuty, startX, y);
    ctx.textAlign = endAlign;
    ctx.fillText(formatDZD(input.totals.stampDutyCents), endX, y);
    y += 24;
  }

  input.shares?.forEach((part, i) => {
    ctx.font = `17px ${family}`;
    ctx.textAlign = startAlign;
    const method = part.method === 'cash' ? (input.locale === 'ar' ? 'نقدا' : 'Espèces') : 'CIB';
    ctx.fillText(`${i + 1} · ${method}`, startX, y);
    ctx.textAlign = endAlign;
    ctx.fillText(formatDZD(part.amountCents), endX, y);
    y += lineHeight;
  });

  if (input.footer) {
    y += 16;
    ctx.textAlign = 'center';
    ctx.font = `14px ${family}`;
    wrapText(ctx, input.footer, canvas.width / 2, y, canvas.width - paddingX * 2, 18);
  }

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Charge le logo ; en cas d'échec le ticket s'imprime simplement sans logo. */
function loadLogo(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.width > 0 && img.height > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRule(ctx: CanvasRenderingContext2D, width: number, y: number, paddingX: number) {
  ctx.beginPath();
  ctx.moveTo(paddingX, y);
  ctx.lineTo(width - paddingX, y);
  ctx.strokeStyle = '#000000';
  ctx.stroke();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  const words = text.split(' ');
  let line = '';
  for (const word of words) {
    const testLine = line ? `${line} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, y);
      line = word;
      y += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) ctx.fillText(line, x, y);
}
