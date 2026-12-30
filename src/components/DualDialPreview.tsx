// src/components/DualDialPreview.tsx
//
// Renders the two-page "Dual-Dial Pop-up" dial FACE: a folding greeting card
// (vertical center crease, landscape when unfolded) carrying two dials — a
// Summer dial filling the left half, a Winter dial filling the right half.
//
// Each half is a genuine horizontal dial computed for a half-sized page
// (H wide × W/2 tall) and then rotated 90° (left counter-clockwise, right
// clockwise). Because the child page IS the half (just transposed), rotating it
// fills the half exactly with NO scaling — so the projection stays valid (hour
// angles are never distorted). The gnomon is auto-sized to the half, so its
// height and the page-2 net agree. Numbers are left alone and rotate with the
// dial (each half reads upright when you turn the card that way). Gnomon
// position comes from the shared config so it moves both dials together.
//
// Both dials are emitted as <g> groups inside ONE <svg> (via SundialPreview's
// renderAsGroup mode) so the DOM-scraping export/print path reads a single SVG.

import React, { useEffect } from 'react';
import { Sun, Minimize2, Maximize2 } from 'lucide-react';
import SundialPreview, { type Props as SundialProps } from './SundialPreview';
import { getAnalemmaPointsProjected } from '../utils/sundialMath';

interface DualDialPreviewProps {
  config: SundialProps;   // the shared previewConfig (gnomon auto-sized to the half)
  pageWidthMm: number;    // full (landscape) card width in mm
  pageHeightMm: number;   // full card height in mm
  /**
   * Manual gnomon offset from the auto-centered position, in mm (0 in auto mode).
   * Applied to both dials along the noon axis, so a manual move shifts both
   * gnomons together (toward/away from the crease after the 90° turn).
   */
  gnomonOffset?: number;
  /** Reports the distance between the two gnomon feet (mm) so the parent can size
   *  the page-2 cube net (its base diagonal = this distance). */
  onGnomonSeparationChange?: (mm: number) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

const DualDialPreview: React.FC<DualDialPreviewProps> = ({
  config,
  pageWidthMm: W,
  pageHeightMm: H,
  gnomonOffset = 0,
  onGnomonSeparationChange,
  isFullscreen = false,
  onToggleFullscreen,
}) => {
  // Each half is laid out on a page that, once rotated 90°, becomes the half:
  // pre-rotation width = H, height = W/2.
  const halfPreW = H;
  const halfPreH = W / 2;

  // Each dial is rendered at ~this fraction of the full-page dial's linear scale
  // (half-page auto-gnomon basis W/2 vs full-page basis H). Hour-label and
  // decoration text are scaled by it so they read equivalently smaller.
  const fontReduction = H > 0 ? W / (2 * H) : 1;

  // Auto vertical gnomon position: center the noon analemma within the half's
  // (pre-rotation) height, using the half-sized gnomon from the config. Both
  // halves share it, so the feet sit at matching, mirrored positions.
  const noonPoints = getAnalemmaPointsProjected({
    lat: config.lat,
    lng: config.lng,
    tzMeridian: config.tzMeridian,
    hour: 12,
    styleHeight: config.gnomonHeight,
    dialInclination: 0,
    dialDeclination: 0,
  });
  const ys = noonPoints.map(p => p.y);
  const centerY = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
  const autoVPos = Math.round(halfPreH / 2 - centerY);

  // Distance between the two mirrored gnomon feet (both at card y=0). Each foot's
  // card-x = ±(W/4 − fy), so the separation is |W/2 − 2·fy|. Reported to the
  // parent to size the page-2 cube net (base diagonal = this distance).
  const isNorthFacing =
    (config.dialOrientation ?? ((config.originalLatitude ?? config.lat) >= 0 ? 'North' : 'South')) === 'North';
  const footChildY = (autoVPos + gnomonOffset) - halfPreH / 2;
  const gnomonSeparationMm = Math.abs(W / 2 - 2 * (isNorthFacing ? -footChildY : footChildY));
  useEffect(() => {
    onGnomonSeparationChange?.(gnomonSeparationMm);
  }, [gnomonSeparationMm, onGnomonSeparationChange]);

  // Decoration: keep the user's full text block, but tint the {half-year} line
  // blue (it resolves per the half's date range: Summer - Fall / Winter - Spring).
  const dualTextBlock = (config.dialTextBlock ?? '').replace(
    /^([^\n]*\{half-year\}[^\n]*)$/im,
    line => (/^\s*\[[a-z]+\]/i.test(line) ? line : `[blue]${line}`),
  );

  // Shared per-half overrides. Each gnomon foot shows a popup triangle marker.
  const halfOverride: Partial<SundialProps> = {
    pageSize: 'Custom',
    // Force Portrait so SundialPreview uses these dimensions verbatim. Its page
    // logic swaps width/height for Landscape, which would corrupt the half page
    // (the card itself is Landscape, so the config would otherwise swap them).
    orientation: 'Portrait',
    customWidth: halfPreW,   // H  → becomes the half's height after the 90° turn
    customHeight: halfPreH,  // W/2 → becomes the half's width after the 90° turn
    dialInclination: 0,
    dialDeclination: 0,
    gnomonHorizontalPosition: undefined, // centered → feet mirror across the crease
    gnomonPosition: autoVPos + gnomonOffset,
    gnomonType: 'popup',
    gnomonGlueLabel: true, // the net's triangle tab glues onto this popup triangle

    // No per-dial border or inset: the faces run all the way to the crease so the
    // two dials touch (no gap). One border is drawn around the whole card below.
    borderStyle: 'none',
    borderMargin: 0,
    // Scale text down to match the reduced dial size.
    fontSize: (config.fontSize ?? 20) * fontReduction,
    dialTextBlockFontSize: (config.dialTextBlockFontSize ?? 14) * fontReduction,
    // Full text block, with the {half-year} line tinted blue (computed above).
    dialTextBlock: dualTextBlock,
    // Push the dateline labels inboard so they clear the card clip below (the
    // halves run to the card edge at borderMargin 0, so without this the labels
    // land in the clipped-away outer margin band and vanish).
    datelineLabelInsetMm: (config.borderMargin ?? 0.25) * 25.4,
  };

  const leftConfig: SundialProps = { ...config, ...halfOverride, dateRange: 'SummerToFall' };
  const rightConfig: SundialProps = { ...config, ...halfOverride, dateRange: 'WinterToSpring' };

  // Parent owns the outer scaling; match SundialPreview's small-page upscaling.
  const minDim = Math.min(W, H);
  const parentSF = minDim > 0 && minDim < 200 ? 200 / minDim : 1;
  const Wv = W * parentSF;
  const Hv = H * parentSF;

  // Left rotates CCW, right CW (mirror). No scaling — the child page already has
  // the half's dimensions, so rotation alone fills the half without distortion.
  const leftPlacement = `translate(${-W / 4},0) rotate(-90)`;
  const rightPlacement = `translate(${W / 4},0) rotate(90)`;

  // One border around both dials, inset by the configured border margin. The
  // dials are clipped to this rect so they keep an outer margin but still touch
  // at the crease (x = 0, which is inside the rect).
  const borderMm = (config.borderMargin ?? 0.25) * 25.4;
  const innerX = -W / 2 + borderMm;
  const innerY = -H / 2 + borderMm;
  const innerW = W - 2 * borderMm;
  const innerH = H - 2 * borderMm;
  // Site credit inside the card's bottom-left corner, at the halves' date-line label size.
  const creditFontSize = ((config.fontSize ?? 20) * fontReduction * 0.3528) / 3;
  const creditPad = creditFontSize * 0.6;

  // Location-shadow animation: each half is only valid for its own half-year, so
  // show the shadow on the half whose season contains the current shadow date.
  // (SummerToFall vs WinterToSpring are complementary, so exactly one is valid.)
  const geoLat = config.originalLatitude ?? config.lat;
  const isNorthern = geoLat >= 0;
  const shadowDay = config.locationShadowDateTime?.dayOfYear;
  const shadowInSummerHalf =
    shadowDay == null
      ? false
      : isNorthern
        ? shadowDay >= 172 && shadowDay <= 355     // summer→winter solstice
        : shadowDay >= 355 || shadowDay <= 172;    // southern wrap-around

  return (
    <div className="card" style={{ width: '100%', margin: 0 }}>
      <div className="card-header sundial-preview-header">
        <h3 className="card-title">
          <Sun color="#2563eb" size={20} style={{ marginRight: 6 }} /> Sundial Preview (Dual-Dial Pop-up)
        </h3>
        {onToggleFullscreen && (
          <button
            onClick={onToggleFullscreen}
            className="preview-fullscreen-btn"
            title={isFullscreen ? 'Exit fullscreen' : 'Expand preview'}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        )}
      </div>
      <div
        className="sundial-preview-svg-host"
        style={{ width: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'visible' }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={`-${Wv / 2} -${Hv / 2} ${Wv} ${Hv}`}
          style={{ display: 'block', border: '1px solid #ccc', background: 'transparent', width: '100%', height: '100%', objectFit: 'contain' }}
          preserveAspectRatio="xMidYMid meet"
        >
          <rect
            x={-Wv / 2}
            y={-Hv / 2}
            width={Wv}
            height={Hv}
            fill={config.showBackground ? config.backgroundColor : '#fff'}
          />
          <g transform={`scale(${parentSF})`}>
            <defs>
              <clipPath id="dual-card-clip">
                <rect x={innerX} y={innerY} width={innerW} height={innerH} />
              </clipPath>
            </defs>
            {/* Both dials clipped to the single card rect: they abut at the crease
                with no gap, and keep the outer margin. */}
            <g clipPath="url(#dual-card-clip)">
              <SundialPreview
                config={leftConfig}
                renderAsGroup
                idSuffix="L"
                placementTransform={leftPlacement}
                allowLocationShadow={shadowInSummerHalf}
              />
              <SundialPreview
                config={rightConfig}
                renderAsGroup
                idSuffix="R"
                placementTransform={rightPlacement}
                allowLocationShadow={!shadowInSummerHalf}
              />
            </g>
            {/* Center crease — valley fold (half as dark) */}
            <line x1={0} y1={innerY} x2={0} y2={innerY + innerH} stroke="#999" strokeOpacity={0.5} strokeWidth={0.3} strokeDasharray="2,2" />
            {/* One border surrounding both dials */}
            <rect x={innerX} y={innerY} width={innerW} height={innerH} fill="none" stroke="black" strokeWidth={0.5} />
            <text
              x={innerX + creditPad}
              y={innerY + innerH - creditPad}
              fontSize={creditFontSize}
              fill="black"
              style={{ pointerEvents: 'none', userSelect: 'none', fontFamily: config.fontFamily ?? 'sans-serif' }}
            >
              PrecisionSundial.com
            </text>
            {/* Latitude and longitude, numbers only, in the bottom-right corner in the same type */}
            <text
              x={innerX + innerW - creditPad}
              y={innerY + innerH - creditPad}
              fontSize={creditFontSize}
              fill="black"
              textAnchor="end"
              style={{ pointerEvents: 'none', userSelect: 'none', fontFamily: config.fontFamily ?? 'sans-serif' }}
            >
              {`${geoLat.toFixed(2)}, ${config.lng.toFixed(2)}`}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
};

export default DualDialPreview;
