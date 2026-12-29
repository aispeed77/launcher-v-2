import { Copy, Download, Check, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatKsh } from '../../shared/types.ts';
import type { VoucherCardTheme } from '../../shared/types.ts';
import { ExaltLogoMark } from './ExaltLogo.tsx';

export interface VoucherCardProps {
  code: string;
  rewardType: 'wallet' | 'points' | 'both';
  walletAmountUsd: number;
  pointsAmount: number;
  maxUses: number;
  usedCount?: number;
  expiresAt?: string;
  note?: string;
  theme?: VoucherCardTheme;
  active?: boolean;
  showActions?: boolean;
}

interface ThemePalette {
  label: string;
  bgClass: string;
  accentHex: string;
  accentMuted: string;
  accentSoft: string;
  surfaceStart: string;
  surfaceMid: string;
  surfaceEnd: string;
  borderHex: string;
  rimHex: string;
  textAccentClass: string;
  codeBgClass: string;
  tileBg: string;
}

export const VOUCHER_THEMES: Record<VoucherCardTheme, ThemePalette> = {
  lime: {
    label: 'Acid Lime',
    bgClass: 'from-[#121912] via-[#0B100D] to-[#070908]',
    accentHex: '#B8FF2C',
    accentMuted: 'rgba(184, 255, 44, 0.55)',
    accentSoft: 'rgba(184, 255, 44, 0.16)',
    surfaceStart: '#131B13',
    surfaceMid: '#0B100C',
    surfaceEnd: '#060807',
    borderHex: 'rgba(184, 255, 44, 0.38)',
    rimHex: 'rgba(218, 255, 130, 0.55)',
    textAccentClass: 'text-[#B8FF2C]',
    codeBgClass: 'bg-[#070A08]/80 border-[#B8FF2C]/35',
    tileBg: '#090E0A',
  },
  gold: {
    label: 'Obsidian Gold',
    bgClass: 'from-[#1D170E] via-[#100D08] to-[#080705]',
    accentHex: '#F5C451',
    accentMuted: 'rgba(245, 196, 81, 0.55)',
    accentSoft: 'rgba(245, 196, 81, 0.16)',
    surfaceStart: '#1E180F',
    surfaceMid: '#100D09',
    surfaceEnd: '#070604',
    borderHex: 'rgba(245, 196, 81, 0.38)',
    rimHex: 'rgba(255, 224, 148, 0.55)',
    textAccentClass: 'text-[#F5C451]',
    codeBgClass: 'bg-[#0A0805]/80 border-[#F5C451]/35',
    tileBg: '#120E08',
  },
  graphite: {
    label: 'Titanium',
    bgClass: 'from-[#171E29] via-[#0E131B] to-[#070A0F]',
    accentHex: '#8CC8FF',
    accentMuted: 'rgba(140, 200, 255, 0.55)',
    accentSoft: 'rgba(140, 200, 255, 0.16)',
    surfaceStart: '#18202B',
    surfaceMid: '#0F141C',
    surfaceEnd: '#070A0E',
    borderHex: 'rgba(140, 200, 255, 0.36)',
    rimHex: 'rgba(196, 226, 255, 0.55)',
    textAccentClass: 'text-[#8CC8FF]',
    codeBgClass: 'bg-[#080B10]/80 border-[#8CC8FF]/35',
    tileBg: '#0B0F16',
  },
  ember: {
    label: 'Creator Ember',
    bgClass: 'from-[#221310] via-[#120B0A] to-[#080606]',
    accentHex: '#FF7A45',
    accentMuted: 'rgba(255, 122, 69, 0.55)',
    accentSoft: 'rgba(255, 122, 69, 0.16)',
    surfaceStart: '#231411',
    surfaceMid: '#130C0A',
    surfaceEnd: '#080605',
    borderHex: 'rgba(255, 122, 69, 0.38)',
    rimHex: 'rgba(255, 178, 146, 0.55)',
    textAccentClass: 'text-[#FF7A45]',
    codeBgClass: 'bg-[#0A0706]/80 border-[#FF7A45]/35',
    tileBg: '#150B09',
  },
};

function computeBarcodeBars(seed: string): number[] {
  const input = seed || 'EXLT-0000';
  const bars: number[] = [];
  for (let i = 0; i < 28; i++) {
    const ch = input.charCodeAt(i % input.length);
    const val = ((ch * 31 + i * 17) % 4) + 1;
    bars.push(val === 4 ? 3 : val);
  }
  return bars;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCanvasLogoMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  accent: string,
  tileBg: string
) {
  const s = size / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  roundRect(ctx, 0, 0, 64, 64, 14);
  ctx.fillStyle = tileBg;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(32, 32, 16.5, 0, Math.PI * 2);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 9;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.fillRect(31, 27.5, 21, 9);

  ctx.fillStyle = tileBg;
  ctx.fillRect(46, 24.5, 7, 3);
  ctx.restore();
}

function drawCanvasWatermarkG(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  accent: string
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = 0.055;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.strokeStyle = accent;
  ctx.lineWidth = radius * 0.52;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(-radius * 0.08, -radius * 0.27, radius * 1.32, radius * 0.54);
  ctx.restore();
}

export function downloadVoucherCardPng(props: VoucherCardProps) {
  const palette = VOUCHER_THEMES[props.theme || 'lime'];
  const w = 1200;
  const h = 680;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clip everything to sleek rounded card
  ctx.save();
  roundRect(ctx, 0, 0, w, h, 38);
  ctx.clip();

  // Studio metallic base gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, palette.surfaceStart);
  bg.addColorStop(0.55, palette.surfaceMid);
  bg.addColorStop(1, palette.surfaceEnd);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Soft upper-right ambient radial light
  const glow = ctx.createRadialGradient(w * 0.82, h * 0.14, 10, w * 0.82, h * 0.14, 580);
  glow.addColorStop(0, palette.accentSoft);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Subtle lower-left fill light
  const glow2 = ctx.createRadialGradient(w * 0.1, h * 0.9, 10, w * 0.1, h * 0.9, 440);
  glow2.addColorStop(0, 'rgba(255,255,255,0.035)');
  glow2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Security micro diagonal lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1.5;
  for (let i = -h; i < w + h; i += 34) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 220, h);
    ctx.stroke();
  }
  ctx.restore();

  // Oversized embossed watermark EXALT "G"
  drawCanvasWatermarkG(ctx, w - 170, 210, 190, palette.accentHex);

  // Metallic top edge highlight strip
  const rimGrad = ctx.createLinearGradient(80, 0, w - 80, 0);
  rimGrad.addColorStop(0, 'rgba(255,255,255,0)');
  rimGrad.addColorStop(0.5, palette.rimHex);
  rimGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, w, 4);

  // Left vertical metallic edge bar
  ctx.fillStyle = palette.accentHex;
  ctx.fillRect(0, 68, 6, 92);

  // Crisp outer stroke
  roundRect(ctx, 2, 2, w - 4, h - 4, 36);
  ctx.strokeStyle = palette.borderHex;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Top-left official EXALT logo mark + lockup
  drawCanvasLogoMark(ctx, 72, 66, 78, palette.accentHex, palette.tileBg);

  ctx.fillStyle = '#F1F3F5';
  ctx.font = 'bold 52px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText('EXALT', 170, 108);

  ctx.fillStyle = palette.accentHex;
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('OFFICIAL DIGITAL GIFT CARD', 170, 136);

  // Top-right authenticity / expiry panel
  const statusLabel = props.active === false ? 'DISABLED' : 'VERIFIED · ACTIVE';
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.accentHex;
  ctx.font = '600 17px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(statusLabel, w - 72, 98);
  ctx.fillStyle = 'rgba(255,255,255,0.58)';
  ctx.font = '500 17px system-ui, sans-serif';
  ctx.fillText(
    props.expiresAt ? `Valid until ${props.expiresAt}` : 'No expiration date',
    w - 72,
    128
  );
  ctx.textAlign = 'left';

  // Fine hairline divider
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.fillRect(72, 184, w - 144, 1.5);

  // Reward headline value in KSh
  const showUsd = props.rewardType !== 'points' && props.walletAmountUsd > 0;
  const showPts = props.rewardType !== 'wallet' && props.pointsAmount > 0;
  const headlineValue = showUsd ? formatKsh(props.walletAmountUsd) : showPts ? `${props.pointsAmount.toLocaleString()} PTS` : 'KSh 0';

  ctx.fillStyle = '#98A2B3';
  ctx.font = '500 20px system-ui, sans-serif';
  ctx.fillText(
    showUsd && showPts ? 'WALLET CREDIT & BONUS POINTS' : showUsd ? 'WALLET CREDIT (KENYAN SHILLINGS)' : 'EXALT POINTS REWARD',
    72,
    248
  );

  ctx.fillStyle = '#F1F3F5';
  ctx.font = 'bold 98px "Barlow Condensed", system-ui, -apple-system, sans-serif';
  ctx.fillText(headlineValue, 72, 342);

  if (showUsd && showPts) {
    ctx.fillStyle = palette.accentHex;
    ctx.font = '600 28px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`+ ${props.pointsAmount.toLocaleString()} EXALT POINTS`, 72, 388);
  }

  if (props.note?.trim()) {
    ctx.fillStyle = '#C7CFD9';
    ctx.font = '400 22px system-ui, sans-serif';
    ctx.fillText(props.note.trim().slice(0, 62), 72, showUsd && showPts ? 426 : 396);
  }

  // Recessed Redeem Code box + authentic mini barcode
  const boxY = 468;
  const boxH = 122;
  roundRect(ctx, 72, boxY, w - 144, boxH, 20);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
  ctx.fill();
  ctx.strokeStyle = palette.borderHex;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner subtle left accent stripe inside code box
  ctx.fillStyle = palette.accentHex;
  roundRect(ctx, 72, boxY + 22, 5, boxH - 44, 3);
  ctx.fill();

  const displayCode = props.code.trim() || 'EXLT-XXXX-XXXX-XXXX';
  ctx.fillStyle = '#98A2B3';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('REDEEM CODE', 106, boxY + 40);

  ctx.fillStyle = palette.accentHex;
  ctx.font = 'bold 44px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(displayCode, 106, boxY + 90);

  // Barcode right side
  const bars = computeBarcodeBars(displayCode);
  let bx = w - 270;
  ctx.fillStyle = 'rgba(241, 243, 245, 0.8)';
  for (let i = 0; i < bars.length; i++) {
    const bw = bars[i] * 1.9;
    if (i % 2 === 0) {
      ctx.fillRect(bx, boxY + 24, bw, 46);
    }
    bx += bw + 1.8;
  }
  const remaining = Math.max(0, props.maxUses - (props.usedCount || 0));
  ctx.textAlign = 'right';
  ctx.fillStyle = '#98A2B3';
  ctx.font = '500 15px ui-monospace, monospace';
  ctx.fillText(`${remaining} / ${props.maxUses} uses left`, w - 104, boxY + 96);
  ctx.textAlign = 'left';

  // Footer strip
  ctx.fillStyle = 'rgba(255,255,255,0.48)';
  ctx.font = '400 18px system-ui, sans-serif';
  ctx.fillText('Redeem online:  EXALT  →  Wallet  →  Redeem Voucher Code', 72, 638);
  ctx.textAlign = 'right';
  ctx.fillStyle = palette.accentMuted;
  ctx.font = '600 16px ui-monospace, monospace';
  ctx.fillText('EXALT PC PLATFORM', w - 72, 638);

  ctx.restore();

  const link = document.createElement('a');
  link.download = `${displayCode.replace(/[^A-Z0-9-]/g, '')}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function VoucherCard(props: VoucherCardProps) {
  const [copied, setCopied] = useState(false);
  const themeKey: VoucherCardTheme = props.theme || 'lime';
  const palette = VOUCHER_THEMES[themeKey];

  const showUsd = props.rewardType !== 'points' && props.walletAmountUsd > 0;
  const showPts = props.rewardType !== 'wallet' && props.pointsAmount > 0;
  const displayCode = props.code.trim() || 'EXLT-XXXX-XXXX-XXXX';
  const remaining = Math.max(0, props.maxUses - (props.usedCount || 0));
  const bars = useMemo(() => computeBarcodeBars(displayCode), [displayCode]);

  function handleCopy() {
    if (!props.code.trim()) return;
    void navigator.clipboard?.writeText(props.code.trim());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="space-y-3">
      <div
        className={`relative overflow-hidden rounded-2xl border bg-gradient-to-br p-6 shadow-2xl shadow-black/50 sm:p-7 ${palette.bgClass}`}
        style={{ borderColor: palette.borderHex }}
      >
        {/* Top metallic sheen rim */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
          style={{
            background: `linear-gradient(90deg, transparent 0%, ${palette.rimHex} 50%, transparent 100%)`,
          }}
        />

        {/* Left edge authenticity notch */}
        <div
          className="pointer-events-none absolute left-0 top-9 h-14 w-[3px]"
          style={{ backgroundColor: palette.accentHex }}
        />

        {/* Fine diagonal security lines */}
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.045]"
          aria-hidden="true"
        >
          <defs>
            <pattern id={`gcard-grid-${themeKey}`} width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
              <line x1="0" y1="0" x2="0" y2="24" stroke="#FFFFFF" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#gcard-grid-${themeKey})`} />
        </svg>

        {/* Ambient radial sheen */}
        <div
          className="pointer-events-none absolute -right-14 -top-14 h-56 w-56 rounded-full blur-3xl"
          style={{ backgroundColor: palette.accentSoft }}
        />

        {/* Oversized watermark official EXALT "G" */}
        <svg
          viewBox="0 0 120 120"
          className="pointer-events-none absolute -right-6 top-2 h-48 w-48 opacity-[0.055]"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="60" cy="60" r="34" stroke={palette.accentHex} strokeWidth="18" />
          <rect x="57" y="51" width="46" height="18" fill={palette.accentHex} />
        </svg>

        <div className="relative flex flex-col gap-5">
          {/* Header Row: Official Logo Lockup + Authenticity Readout */}
          <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
            <div className="flex items-center gap-3">
              <ExaltLogoMark size={40} accent={palette.accentHex} tileBg={palette.tileBg} />
              <div>
                <p className="font-display text-2xl font-bold leading-none tracking-[0.09em] text-[#F1F3F5]">
                  EXALT
                </p>
                <p className={`mt-1 text-[10px] font-semibold uppercase tracking-[0.16em] ${palette.textAccentClass}`}>
                  Official Digital Gift Card
                </p>
              </div>
            </div>
            <div className="text-right text-[11px]">
              <p className={`inline-flex items-center gap-1 font-mono text-[10px] font-semibold tracking-wider ${palette.textAccentClass}`}>
                <ShieldCheck className="h-3 w-3" />
                <span>{props.active === false ? 'DISABLED' : 'ACTIVE'}</span>
              </p>
              <p className="mt-1 tabular-nums text-[#98A2B3]">
                {props.expiresAt ? `Exp. ${props.expiresAt}` : 'No expiry'}
              </p>
            </div>
          </div>

          {/* Primary Value Readout */}
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#98A2B3]">
              {showUsd && showPts
                ? 'Wallet Credit & Bonus Points'
                : showUsd
                ? 'Wallet Credit · Kenyan Shillings'
                : showPts
                ? 'EXALT Points Reward'
                : 'Enter a reward value'}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="font-display text-5xl font-bold leading-none tracking-tight tabular-nums text-[#F1F3F5]">
                {showUsd ? formatKsh(props.walletAmountUsd) : showPts ? `${props.pointsAmount.toLocaleString()} pts` : 'KSh 0'}
              </p>
              {showUsd && showPts && (
                <span className={`font-mono text-sm font-semibold tabular-nums ${palette.textAccentClass}`}>
                  + {props.pointsAmount.toLocaleString()} pts
                </span>
              )}
            </div>
            {props.note?.trim() && (
              <p className="mt-2 text-xs text-[#C7CFD9]">{props.note.trim()}</p>
            )}
          </div>

          {/* Recessed Redeem Code Box + Mini Barcode */}
          <div
            className={`relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-xl border px-4 py-3 ${palette.codeBgClass}`}
          >
            <div
              className="absolute inset-y-2.5 left-0 w-[3px] rounded-r"
              style={{ backgroundColor: palette.accentHex }}
            />
            <div className="min-w-0 pl-1.5">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#98A2B3]">
                Redeem code
              </p>
              <p className={`mt-0.5 truncate font-mono text-base font-bold tracking-wider sm:text-lg ${palette.textAccentClass}`}>
                {displayCode}
              </p>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              <div className="flex h-6 items-end gap-[1.5px] opacity-80" aria-hidden="true">
                {bars.slice(0, 20).map((b, idx) => (
                  <span
                    key={idx}
                    className={idx % 2 === 0 ? 'bg-[#F1F3F5]' : 'bg-transparent'}
                    style={{ width: `${Math.max(1.5, b * 1.4)}px`, height: '100%' }}
                  />
                ))}
              </div>
              <p className="font-mono text-[10px] tabular-nums text-[#98A2B3]">
                {remaining} / {props.maxUses} uses left
              </p>
            </div>
          </div>

          {/* Bottom Micro Footer */}
          <div className="flex items-center justify-between gap-2 text-[10px] text-[#667085]">
            <span>Redeem at EXALT → Wallet → Redeem Voucher</span>
            <span className="font-mono tracking-wider text-[#98A2B3]">EXALT.APP</span>
          </div>
        </div>
      </div>

      {props.showActions !== false && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!props.code.trim()}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#090B0E] px-3.5 py-2.5 text-xs font-medium text-[#F1F3F5] transition-colors hover:border-white/30 disabled:opacity-40 whitespace-nowrap"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#B8FF2C]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Code copied' : 'Copy code'}</span>
          </button>
          <button
            type="button"
            onClick={() => downloadVoucherCardPng({ ...props, code: displayCode })}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2.5 text-xs font-semibold text-[#090B0E] transition-opacity hover:opacity-90 whitespace-nowrap"
            style={{ backgroundColor: palette.accentHex }}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download PNG card</span>
          </button>
        </div>
      )}
    </div>
  );
}
