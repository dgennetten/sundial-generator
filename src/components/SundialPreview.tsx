import React from 'react';
import type { JSX, MutableRefObject } from 'react';
import { getAnalemmaPointsProjected, getSolarDeclination, solarLongitudeDate, getEquationOfTime } from '../utils/sundialMath';
import { calculateShadowAtTime } from '../utils/shadowProjection';
import type { CorrectionFlags } from '../utils/sundialMath';
import type { DeclinationLine } from './DeclinationLineOptions';
import type { LineStyle } from './LineSettings';
import type { HourlineInterval } from './hourlineUtils';
import { Sun, Maximize2, Minimize2 } from 'lucide-react';
import GnomonSVG from './GnomonSVG';
import GnomonShadowSVG from './GnomonShadowSVG';
import type { LocationDateTime, ShadowFrameUpdater } from '../utils/gnomonShadowUtils';
import { log } from '../utils/logger';
import { DIAL_LABELS } from './WelcomeDialog';
import type { Language } from './WelcomeDialog';
import { DEFAULT_PAGE_BACKGROUND_COLOR } from '../utils/pageBackground';

const pageSizeMap = {
  Letter: { width: 8.5 * 25.4, height: 11 * 25.4 },
  A4: { width: 210, height: 297 },
  '11x17': { width: 11 * 25.4, height: 17 * 25.4 },
  '10x15cm Postcard': { width: 100, height: 150 },
};

type DialShape = 'Rectangle' | 'Oval';

export type Props = {
  lat: number;
  lng: number;
  originalLat?: number; // Original geographic latitude for hemisphere detection
  tzMeridian: number;
  scale: number;
  gnomonHeight: number;
  gnomonType: 'crosshair' | 'popup' | 'popup-with-brace' | 'crosshair-with-north' | 'crosshair-with-height' | 'glued-popup-base' | 'dual-dial-popup';
  startHour: number;
  stopHour: number;
  use24Hour: boolean;
  orientation: 'Landscape' | 'Portrait';
  pageSize: 'A4' | 'Letter' | '11x17' | '10x15cm Postcard' | 'Custom';
  customWidth?: number;
  customHeight?: number;
  dateRange: 'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf';
  hourlineIntervals?: HourlineInterval[];
  declinationLines?: DeclinationLine[];
  lineStyles?: LineStyle[];
  labelWinterSide?: boolean;
  labelSummerSide?: boolean;
  labelOffset?: number;
  fontFamily?: string;
  fontSize?: number;
  useDST?: boolean;
  dialShape?: DialShape;
  borderStyle?: string;
  borderMargin?: number; // in inches
  gnomonPosition?: number;
  gnomonHorizontalPosition?: number; // mm from left; undefined = center
  showBackground?: boolean;
  backgroundColor?: string;
  dialTextBlock?: string;
  dialTextBlockFontSize?: number;
  dialTextBlockFontFamily?: string;
  sundialNotesMode?: string;
  sundialNotesPositionMode?: 'auto' | 'manual';
  sundialNotesOffset?: number;
  sundialNotesOffsetHorizontal?: number;
  locationName?: string;
  inclineType?: string;
  tiltAngle?: number;
  declinationType?: string;
  declinationDegrees?: number;
  declinationNoonmarks?: boolean;
  /** Half-year modes only: dotted noon trace for days outside the selected range */
  showFullYearOnNoon?: boolean;
  /** Full-Year only: draw each analemma's winter→summer and summer→winter branches
   *  in different line styles (per-interval secondStyleId) so overlapping dates read apart. */
  differentiateHalfYears?: boolean;
  originalLatitude?: number;
  dialInclination?: number;   // dial tilt from horizontal, degrees (0 = flat, 90 = vertical)
  dialDeclination?: number;   // dial rotation from poleward, degrees (+West / −East)
  dialOrientation?: 'North' | 'South';
  showBelowHorizonHourLines?: boolean;
  showBelowHorizonDateLines?: boolean;
  showDatelineLabels?: boolean;
  datelineLabelLocation?: 'edge' | 'noonmark';
  language?: string;
  correctionFlags?: CorrectionFlags;
  locationShadowPreview?: boolean;
  locationShadowDateTime?: LocationDateTime;
  /** True while the location shadow is actively sweeping (animation on, not paused). The shadow
      then animates imperatively (see GnomonShadowSVG) so the dial isn't re-rendered per frame. */
  locationShadowAnimating?: boolean;
  /** Registry the imperative shadow updater registers into; the animation loop drives it. */
  shadowUpdaters?: MutableRefObject<Set<ShadowFrameUpdater>>;
  /** Show a "GLUE" label on the popup gnomon triangle (dual dial). */
  gnomonGlueLabel?: boolean;
  /** Extra inboard inset (mm) for the dateline-label column only, so the dual
      dial's labels clear the parent card clip without moving the dial lines. */
  datelineLabelInsetMm?: number;
};
// Note: App now prefers passing a single `config` prop. To keep JSX happy where only `config` is provided,
// we use a union props type here and normalize to a single `p` object.

type SundialPreviewProps = ({ config: Props } | Props) & {
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  // Embedded "render-as-group" controls (used by DualDialPreview).
  renderAsGroup?: boolean;
  placementTransform?: string;
  idSuffix?: string;
  extraLabelRotationDeg?: number;
  /** Override the gnomon-type gate on the location-shadow preview (the dual dial
      uses a crosshair placeholder but should still show the animated shadow). */
  allowLocationShadow?: boolean;
};

const SundialPreview = React.memo((props: SundialPreviewProps) => {
  const p: Props = (props as { config?: Props }).config ?? (props as Props);
  const isFullscreen = (props as { isFullscreen?: boolean }).isFullscreen ?? false;
  const onToggleFullscreen = (props as { onToggleFullscreen?: () => void }).onToggleFullscreen;
  // Embedded "render-as-group" mode: emit an inner <g> (placed by placementTransform)
  // instead of the card+<svg> shell, so DualDialPreview can compose two dials in
  // one SVG. idSuffix disambiguates otherwise-colliding element ids between the
  // two instances; extraLabelRotationDeg keeps labels upright under the half's
  // extra rotation applied by the parent.
  const renderAsGroup = (props as { renderAsGroup?: boolean }).renderAsGroup ?? false;
  const placementTransform = (props as { placementTransform?: string }).placementTransform;
  const idSuffix = (props as { idSuffix?: string }).idSuffix ?? '';
  const extraLabelRotationDeg = (props as { extraLabelRotationDeg?: number }).extraLabelRotationDeg ?? 0;
  const allowLocationShadow = (props as { allowLocationShadow?: boolean }).allowLocationShadow;
  // Extra inboard inset (mm) for the dateline-label column only. The dual-dial
  // parent clips the card to an inset rect; with the halves at borderMargin 0 the
  // labels would sit in that clipped-away outer band. This pushes just the labels
  // inside the clip without moving the dial lines (so the crease stays gapless).
  const datelineLabelInsetMm = p.datelineLabelInsetMm ?? 0;
  const {
    lat,
    lng,
    tzMeridian,
    scale,
    gnomonHeight,
    gnomonType,
    startHour,
    stopHour,
    use24Hour,
    orientation,
    pageSize,
    customWidth,
    customHeight,
    dateRange,
    hourlineIntervals = [],
    declinationLines = [],
    lineStyles = [],
    labelWinterSide = true,
    labelSummerSide = true,
    labelOffset = 6, // now in mm
    fontFamily = 'sans-serif',
    fontSize = 20, // in pt
    useDST = true,
    dialShape = 'Oval',
    borderStyle = 'default-hairline',
    borderMargin = 0.25, // in inches
    gnomonPosition = 0,
    gnomonHorizontalPosition,
    showBackground = true,
    backgroundColor = DEFAULT_PAGE_BACKGROUND_COLOR,
    dialTextBlock = '',
    dialTextBlockFontSize = 14,
    dialTextBlockFontFamily = 'sans-serif',
    sundialNotesMode = 'northPoint',
    sundialNotesPositionMode = 'auto',
    sundialNotesOffset = 0,
    sundialNotesOffsetHorizontal = 0,
    locationName = '',
    inclineType = 'Horizontal',
    tiltAngle = 0,
    declinationType = 'North',
    declinationDegrees = 0,
    declinationNoonmarks = true,
    showFullYearOnNoon = false,
    differentiateHalfYears = false,
    originalLatitude,
    dialInclination = 0,
    dialDeclination = 0,
    dialOrientation,
    showBelowHorizonHourLines = false,
    showBelowHorizonDateLines = false,
    showDatelineLabels = false,
    datelineLabelLocation = 'edge',
    language = 'en',
    correctionFlags,
    locationShadowPreview = false,
    locationShadowDateTime,
    locationShadowAnimating = false,
    shadowUpdaters,
    gnomonGlueLabel = false,
  } = p;

  // Compute effective parameters based on correction flags.
  // Latitude OFF → polar dial orientation (straight parallel hour lines).
  // Longitude OFF → no longitude offset (noon stays centered on time-zone meridian).
  // EoT OFF       → equation of time bypassed (no analemma figure-8 shape).
  // Declination OFF → date/declination lines hidden.
  const correctionLatitude    = !correctionFlags || correctionFlags.latitude    !== false;
  const correctionLongitude   = !correctionFlags || correctionFlags.longitude   !== false;
  const correctionEoT         = !correctionFlags || correctionFlags.equationOfTime !== false;
  const correctionDeclination = !correctionFlags || correctionFlags.solarDeclination !== false;
  const correctionRefraction  = correctionFlags?.refraction === true;
  // Declination Drift OFF (default): date lines use a single fixed declination for the whole
  // day. ON: each date line is redrawn from its calendar date with the Sun's declination
  // evaluated per hour, so the equinox splits into two crossing curves.
  const correctionDeclinationDrift = correctionFlags?.declinationDrift === true;
  // Current-Year Anchoring ON (default): date-line declinations use this specific year.
  // OFF: average each declination over the 4-year leap cycle so a printed dial stays accurate
  // across all four years (the equinox/solstice instants slew ~±¾ day over the cycle).
  const correctionCurrentYear = !correctionFlags || correctionFlags.currentYearAnchoring !== false;

  const geoLat = originalLatitude ?? lat;
  const isGeoNorthern = geoLat >= 0;
  // Use dialOrientation if provided, otherwise default based on hemisphere
  const effectiveDialOrientation = dialOrientation ?? (isGeoNorthern ? 'North' : 'South');

  // Effective values when correction flags are applied.
  // Latitude OFF → polar dial: incline the dial face to match the geographic latitude.
  const effectiveLng           = correctionLongitude ? lng : tzMeridian;
  const effectiveDialInclination = correctionLatitude ? dialInclination : Math.abs(geoLat);
  // EoT OFF: pass eotMinutes=0 to getAnalemmaPointsProjected so all days use solar time.
  const eotMinutesOverride: number | undefined = correctionEoT ? undefined : 0;
  const applyRefraction = correctionRefraction ? true : undefined;
  // Declination OFF: suppress all date lines.
  const effectiveDeclinationLines = correctionDeclination ? declinationLines : [];

  // Calculate custom page size in mm
  const getCustomPageSize = () => {
    if (pageSize !== 'Custom' || !customWidth || !customHeight) return null;
    // customWidth and customHeight are already stored in millimeters
    return {
      width: customWidth,
      height: customHeight
    };
  };

  const customPageSize = getCustomPageSize();
  let { width, height } = customPageSize || (pageSize !== 'Custom' ? pageSizeMap[pageSize as keyof typeof pageSizeMap] : pageSizeMap.Letter);
  if (orientation === 'Landscape') {
    [width, height] = [height, width];
  }

  // Invalid dimensions (e.g. Custom 0×0) make viewBox scale Infinity/NaN and the preview SVG renders blank
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    const fb = pageSizeMap.Letter;
    width = fb.width;
    height = fb.height;
    if (orientation === 'Landscape') {
      [width, height] = [height, width];
    }
  }

  // Convert border margin from inches to mm (moved up to avoid initialization error)
  const borderMarginMm = borderMargin * 25.4;

  // Calculate normalized viewBox for consistent preview scaling
  // Use a minimum viewBox size to prevent tiny pages from appearing too zoomed in
  const minViewBoxSize = 200; // mm


  // Scale up small pages while maintaining aspect ratio
  let viewBoxWidth = width;
  let viewBoxHeight = height;
  let viewBoxScaleFactor = 1;

  const minPageDim = Math.min(width, height);
  // In render-as-group mode the parent (DualDialPreview) owns all scaling, so emit
  // at raw mm scale (factor 1) and skip the small-page upscaling.
  if (!renderAsGroup && minPageDim > 0 && minPageDim < minViewBoxSize) {
    viewBoxScaleFactor = minViewBoxSize / minPageDim;
    viewBoxWidth = width * viewBoxScaleFactor;
    viewBoxHeight = height * viewBoxScaleFactor;
  }

  // Calculate noon analemma vertical center (moved up to avoid initialization error)
  const noonHour = 12;
  let noonPoints = getAnalemmaPointsProjected({
    lat,
    lng: effectiveLng,
    tzMeridian,
    hour: noonHour,
    styleHeight: gnomonHeight,
    dialInclination: effectiveDialInclination,
    dialDeclination,
    eotMinutes: eotMinutesOverride,
  });
  // Filter noonPoints by date range
  // WinterToSpring (UI: Winter - Spring), SummerToFall (UI: Summer - Fall)
  const isNorthernHemisphere = isGeoNorthern;
  if (dateRange === 'WinterToSpring' && isNorthernHemisphere) {
    // Split into two segments and combine for y-centering (only for Northern Hemisphere wrap-around)
    const [seg1, seg2] = splitWinterToSpring(noonPoints);
    noonPoints = [...seg1, ...seg2];
  } else {
    noonPoints = noonPoints.filter(p => isDayInRange(p.day, dateRange));
  }
  // Removed noonYCenter as it was unused

  // Helper to check if a day is in the date range (handles wrap-around)
  function isDayInRange(day: number, dateRange: 'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf'): boolean {
    if (dateRange === 'FullYear') return true;

    const isNorthernHemisphere = isGeoNorthern;
    const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
    const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

    if (dateRange === 'SummerToFall') {
      if (isNorthernHemisphere) {
        // Normal range: summer (172) to winter (355)
        return day >= summerSolsticeDay && day <= winterSolsticeDay;
      } else {
        // Wrap-around: summer (355) to winter (172) next year
        return day >= summerSolsticeDay || day <= winterSolsticeDay;
      }
    }

    if (dateRange === 'WinterToSpring') {
      if (isNorthernHemisphere) {
        // Wrap-around: winter (355) to summer (172) next year
        return day >= winterSolsticeDay || day <= summerSolsticeDay;
      } else {
        // Normal range: winter (172) to summer (355)
        return day >= winterSolsticeDay && day <= summerSolsticeDay;
      }
    }

    return true;
  }

  // Check whether a date string (e.g., 'Today' or 'March 12') falls within selected dateRange
  function isDateStringInRange(dateStr: string): boolean {
    if (dateRange === 'FullYear') return true;
    if (!dateStr || dateStr === '1st of the Month' || dateStr === '1st and 15th' || dateStr === 'Cross-Quarter Days' || dateStr === 'Equinox' || dateStr === 'Summer Solstice' || dateStr === 'Winter Solstice') return true;
    if (dateStr === 'Today') {
      const today = new Date();
      const startOfYear = new Date(today.getFullYear(), 0, 1);
      const dayOfYear = Math.floor((today.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      return isDayInRange(dayOfYear, dateRange);
    }
    const parsed = new Date(dateStr + ' 2000');
    if (isNaN(parsed.getTime())) return true; // Unknown format: do not block
    const start = new Date(parsed.getFullYear(), 0, 0);
    const day = Math.floor((parsed.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    return isDayInRange(day, dateRange);
  }

  // Helper to split points for Winter - Spring (formerly WinterToSummer)
  function splitWinterToSpring(points: { day: number; x: number; y: number }[]): [{ day: number; x: number; y: number }[], { day: number; x: number; y: number }[]] {
    // Determine solstice days based on hemisphere
    const isNorthernHemisphere = isGeoNorthern;
    const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
    const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

    const seg1 = points.filter((p: { day: number; x: number; y: number }) => p.day >= winterSolsticeDay);
    const seg2 = points.filter((p: { day: number; x: number; y: number }) => p.day <= summerSolsticeDay);
    return [seg1, seg2];
  }

  // Helper to split points for Summer - Fall (formerly SummerToWinter); handles southern hemisphere wrap-around
  function splitSummerToFall(points: { day: number; x: number; y: number }[]): [{ day: number; x: number; y: number }[], { day: number; x: number; y: number }[]] {
    // Determine solstice days based on hemisphere
    const isNorthernHemisphere = isGeoNorthern;
    const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
    const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

    if (isNorthernHemisphere) {
      // Northern hemisphere: normal range, no splitting needed
      // This should not be called for northern hemisphere, but handle it gracefully
      return [points.filter(p => p.day >= summerSolsticeDay && p.day <= winterSolsticeDay), []];
    } else {
      // Southern hemisphere: summer (355) to winter (172) - needs splitting
      const seg1 = points.filter((p: { day: number; x: number; y: number }) => p.day >= summerSolsticeDay);
      const seg2 = points.filter((p: { day: number; x: number; y: number }) => p.day <= winterSolsticeDay);
      return [seg1, seg2];
    }
  }

  // Helper to get interval step in hours
  function getIntervalStep(intervalName: string): number {
    switch (intervalName) {
      case 'Hour': return 1;
      case 'Half-hour': return 0.5;
      case 'Quarter-hour': return 0.25;
      case 'Noon hour': return 1; // only used for priority; drawing is only at 12
      case '5-minute': return 1 / 12; // 5 minutes = 1/12 hour
      case '2-minute': return 1 / 30; // 2 minutes = 1/30 hour
      default: return 1;
    }
  }

  // Helper to get interval priority (lower number = higher priority)
  function getIntervalPriority(intervalName: string): number {
    switch (intervalName) {
      case 'Noon hour': return 0; // noon line uses its own style when active
      case 'Hour': return 1;
      case 'Half-hour': return 2;
      case 'Quarter-hour': return 3;
      case '5-minute': return 4;
      case '2-minute': return 5;
      default: return 5;
    }
  }

  // Helper to check if a time slot is covered by a higher priority interval
  function isTimeSlotCovered(time: number, currentIntervalName: string, activeIntervals: HourlineInterval[]): boolean {
    const currentIntervalPriority = getIntervalPriority(currentIntervalName);
    return activeIntervals.some(activeInterval => {
      if (!activeInterval.active) return false;
      const activePriority = getIntervalPriority(activeInterval.name);
      if (activePriority >= currentIntervalPriority) return false;
      // Noon hour only draws at 12, so it only "covers" that slot
      if (activeInterval.name === 'Noon hour') return time === 12;
      const activeStep = getIntervalStep(activeInterval.name);
      return Math.abs(time % activeStep) < 0.001;
    });
  }

  // Helper to format hour for display
  // When DST is enabled and isSummerSolstice is true, add 1 hour to show DST time
  function formatHour(hour: number, isSummerSolstice: boolean = false): string {
    let adjustedHour = hour;

    // Only adjust summer solstice labels for DST
    if (isSummerSolstice && useDST) {
      adjustedHour = hour + 1;
    }

    if (use24Hour) {
      return Math.round(adjustedHour).toString();
    } else {
      const h = Math.round(adjustedHour);
      if (h === 0) return '12';
      if (h > 12) return (h - 12).toString();
      return h.toString();
    }
  }

  // Helper to get stroke width from style
  function getStrokeWidth(width: string | undefined): number {
    if (!width) return 1;
    if (width === 'hairline') return 1;
    if (width.endsWith('mm')) return parseFloat(width) * 3.78 || 1; // 1mm ≈ 3.78px
    if (width.endsWith('px')) return parseFloat(width) || 1;
    return 1;
  }

  // Helper to get stroke dasharray and linecap for style
  function getStrokeDashProps(style: LineStyle | undefined): { dasharray?: string; linecap?: 'round' | 'inherit' | 'butt' | 'square' | undefined } {
    if (!style) return {};
    if (style.style === 'dashed') {
      return { dasharray: '6,4', linecap: undefined };
    }
    if (style.style === 'dotted') {
      const dotWidth = getStrokeWidth(style.width);
      const gap = 4 * dotWidth;
      return { dasharray: `${dotWidth},${gap}`, linecap: 'round' };
    }
    if (style.style === 'calculated') {
      // Calculated styles are handled differently in rendering, not via dasharray
      return { linecap: undefined };
    }
    return { linecap: undefined };
  }

  // Helper to create 5/2 day dash segments for hourlines
  function create5Day2GapSegments(points: { day: number; x: number; y: number }[]): { day: number; x: number; y: number }[][] {
    if (points.length === 0) return [];

    // Sort points by day
    const sortedPoints = [...points].sort((a, b) => a.day - b.day);
    const segments: { day: number; x: number; y: number }[][] = [];

    // Create segments with 6 day-points (enclosing 5 days) followed by 2-day gaps
    // This creates 26 segments from solstice to solstice (182 days / 7 = 26)
    const startDay = sortedPoints[0].day;
    const endDay = sortedPoints[sortedPoints.length - 1].day;

    // Start from the first day and create 7-day cycles (6 day-points + 1 gap day, then 1 more gap day)
    for (let cycleStart = startDay; cycleStart <= endDay; cycleStart += 7) {
      const segmentPoints: { day: number; x: number; y: number }[] = [];

      // Collect 6 consecutive day-points starting from cycleStart (enclosing 5 days)
      for (let dayOffset = 0; dayOffset < 6; dayOffset++) {
        const targetDay = cycleStart + dayOffset;
        if (targetDay > endDay) break;

        // Find the point closest to this target day
        const point = sortedPoints.find(p => Math.abs(p.day - targetDay) < 0.5);
        if (point) {
          segmentPoints.push(point);
        }
      }

      // Only add segments with at least 2 points to form a line
      if (segmentPoints.length >= 2) {
        segments.push(segmentPoints);
      }
    }
    return segments;
  }

  // Helper to create 2/5 day dash segments for hourlines
  function create2Day5GapSegments(points: { day: number; x: number; y: number }[]): { day: number; x: number; y: number }[][] {
    if (points.length === 0) return [];

    // Sort points by day
    const sortedPoints = [...points].sort((a, b) => a.day - b.day);
    const segments: { day: number; x: number; y: number }[][] = [];

    // Create segments with 3 day-points (enclosing 2 days) followed by 5-day gaps
    // This creates 26 segments from solstice to solstice (182 days / 7 = 26)
    const startDay = sortedPoints[0].day;
    const endDay = sortedPoints[sortedPoints.length - 1].day;

    // Start from the first day and create 7-day cycles (3 day-points + 4 gap days)
    for (let cycleStart = startDay; cycleStart <= endDay; cycleStart += 7) {
      const segmentPoints: { day: number; x: number; y: number }[] = [];

      // Collect 3 consecutive day-points starting from cycleStart (enclosing 2 days)
      for (let dayOffset = 0; dayOffset < 3; dayOffset++) {
        const targetDay = cycleStart + dayOffset;
        if (targetDay > endDay) break;

        // Find the point closest to this target day
        const point = sortedPoints.find(p => Math.abs(p.day - targetDay) < 0.5);
        if (point) {
          segmentPoints.push(point);
        }
      }

      // Only add segments with at least 2 points to form a line
      if (segmentPoints.length >= 2) {
        segments.push(segmentPoints);
      }
    }
    return segments;
  }

  function create2Day2GapSegments(points: { day: number; x: number; y: number }[]): { day: number; x: number; y: number }[][] {
    if (points.length === 0) return [];

    // Sort points by day
    const sortedPoints = [...points].sort((a, b) => a.day - b.day);
    const segments: { day: number; x: number; y: number }[][] = [];

    // Create segments with 3 day-points (enclosing 2 days) followed by 2-day gaps
    // This creates 4-day cycles (3 day-points + 1 gap day, then 1 more gap day)
    const startDay = sortedPoints[0].day;
    const endDay = sortedPoints[sortedPoints.length - 1].day;

    // Start from the first day and create 4-day cycles (3 day-points + 1 gap day, then 1 more gap day)
    for (let cycleStart = startDay; cycleStart <= endDay; cycleStart += 4) {
      const segmentPoints: { day: number; x: number; y: number }[] = [];

      // Collect 3 consecutive day-points starting from cycleStart (enclosing 2 days)
      for (let dayOffset = 0; dayOffset < 3; dayOffset++) {
        const targetDay = cycleStart + dayOffset;
        if (targetDay > endDay) break;

        // Find the point closest to this target day
        const point = sortedPoints.find(p => Math.abs(p.day - targetDay) < 0.5);
        if (point) {
          segmentPoints.push(point);
        }
      }

      // Only add segments with at least 2 points to form a line
      if (segmentPoints.length >= 2) {
        segments.push(segmentPoints);
      }
    }

    return segments;
  }

  // Returns the total civil-time correction (EoT + longitude offset) in hours for the day
  // in the shown date range whose solar declination best matches decl.
  // The analemma uses getSolarPosition which applies this same correction, so subtracting
  // it from any hour h gives the true solar time needed to align dot/dash patterns with
  // the civil-time hour line crossings.
  function getAlignmentTotalCorr(decl: number): number {
    // Build the set of days to search based on the active date range and hemisphere.
    // For FullYear, use the winter-spring half so the phase matches its analemma arc.
    const useWinterSpring = dateRange === 'WinterToSpring' || dateRange === 'FullYear';
    const searchDays: number[] = [];
    if (useWinterSpring) {
      if (isGeoNorthern) {
        for (let d = 355; d <= 365; d++) searchDays.push(d);
        for (let d = 1; d <= 172; d++) searchDays.push(d);
      } else {
        for (let d = 172; d <= 355; d++) searchDays.push(d);
      }
    } else { // SummerToFall
      if (isGeoNorthern) {
        for (let d = 172; d <= 355; d++) searchDays.push(d);
      } else {
        for (let d = 355; d <= 365; d++) searchDays.push(d);
        for (let d = 1; d <= 172; d++) searchDays.push(d);
      }
    }

    // Find the day whose solar declination best matches decl.
    let bestDay = searchDays[0] ?? 1;
    let bestDiff = Infinity;
    for (const day of searchDays) {
      const diff = Math.abs(getSolarDeclination(day) - decl);
      if (diff < bestDiff) { bestDiff = diff; bestDay = day; }
    }

    const eotMinutes = correctionEoT ? getEquationOfTime(bestDay) : 0;
    const longCorrMinutes = correctionLongitude ? 4 * (lng - tzMeridian) : 0;
    return (eotMinutes + longCorrMinutes) / 60;
  }

  // Solar declination at dial hour `h` for a date line. With Declination Drift on and a date
  // context supplied, the Sun's declination is evaluated at that instant; otherwise the fixed
  // daily value is used. Shared by every date-line renderer so the whole family responds to
  // the correction uniformly.
  //
  // The dial hour h is LOCAL APPARENT solar time (calculateShadowAtTime uses
  // hourAngle = 15·(h−12), so h=12 is the Sun on the meridian). The declination model, though,
  // is anchored to 12:00 UT, so h must be converted to its UT instant before sampling —
  // otherwise the intra-day drift is mistimed by the observer's distance from Greenwich
  // (≈10.5 h in Hawaii), which pushes the equinox-day zero-crossing right off the daylit dial.
  //   LAST = UT + lng/15 + EoT   ⇒   UT = h − lng/15 − EoT
  // Solar declination for a CALENDAR date, honoring Current-Year Anchoring. With anchoring on
  // (default) it's just this year's value; with it off the declination is averaged over the
  // 4-year leap cycle (year … year+3), so a fixed calendar date — which lands on a slightly
  // different declination each year as the equinox/solstice instants slew — settles on a
  // cycle-representative value. Longitude-anchored lines (equinox/solstice/cross-quarter) get
  // their declination from solar longitude and are already year-stable, so they don't use this.
  function sampleDecl(fractionalDayOfYear: number, year: number): number {
    if (correctionCurrentYear) return getSolarDeclination(fractionalDayOfYear, year);
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += getSolarDeclination(fractionalDayOfYear, year + k);
    return sum / 4;
  }

  function declAtHour(baseDecl: number, h: number, dateCtx?: { dayOfYear: number; year: number }): number {
    if (!(correctionDeclinationDrift && dateCtx)) return baseDecl;
    const eotHours = getEquationOfTime(dateCtx.dayOfYear, dateCtx.year) / 60;
    const utHour = h - lng / 15 - eotHours;
    return sampleDecl(dateCtx.dayOfYear + (utHour - 12) / 24, dateCtx.year);
  }

  // Convert a fractional, 12:00-UT-referenced day-of-year (as returned by solarLongitudeDate
  // for the equinoxes, solstices and cross-quarter days) into the integer calendar day at the
  // dial's location. Regular "Month Day" lines already carry an integer calendar day, so this
  // brings the astronomically-anchored lines onto the same footing before declAtHour samples
  // them — keeping the whole family's drift timing consistent for the observer's longitude.
  function toLocalCalendarDay(fractionalDayOfYear: number): number {
    return Math.round(fractionalDayOfYear + lng / 15 / 24);
  }

  // Helper to create dots at 2-minute intervals for declination lines

  function create2MinuteDots(decl: number, style: LineStyle | undefined, dateCtx?: { dayOfYear: number; year: number }): JSX.Element[] {
    if (!style) return [];

    const dots: JSX.Element[] = [];
    const dotWidth = getStrokeWidth(style.width);

    // Account for the transform applied to the sundial content group (same as clipPathData)
    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);
    const left = -width / 2 + borderMarginMm - transformX;
    const top = -height / 2 + borderMarginMm - transformY;
    const right = width / 2 - borderMarginMm - transformX;
    const bottom = height / 2 - borderMarginMm - transformY;

    const altLimit = showBelowHorizonDateLines ? -45 * Math.PI / 180 : 0;

    // Phase-shift the loop so dots land on the civil-time hour line intersections.
    const dotInterval = 2 / 60;
    const totalCorrHours = getAlignmentTotalCorr(decl);
    const phaseShift = ((totalCorrHours % dotInterval) + dotInterval) % dotInterval;
    const firstH = phaseShift + Math.ceil((startHour - phaseShift) / dotInterval) * dotInterval;

    for (let h = firstH; h <= stopHour; h += dotInterval) {
      // Same altitude filtering as dash segments
      const { altitude, coords } = calculateShadowAtTime(lat, declAtHour(decl, h, dateCtx), h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);
      if (altitude > altLimit) {
        if (!coords) continue;
        const x = scale * coords.x;
        const y = scale * coords.y;

        // Check if point is within the proper border bounds
        if (x >= left && x <= right && y >= top && y <= bottom) {
          dots.push(
            <line
              key={`declination-2min-dot-${decl}-${h}`}
              x1={x}
              y1={y}
              x2={x}
              y2={y}
              stroke={style.color || 'black'}
              strokeWidth={dotWidth}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        }
      }
    }

    return dots;
  }

  // Helper to create 5-minute dots for declination lines
  function create5MinuteDots(decl: number, style: LineStyle | undefined, dateCtx?: { dayOfYear: number; year: number }): JSX.Element[] {
    if (!style) return [];

    const dots: JSX.Element[] = [];
    const dotWidth = getStrokeWidth(style.width);

    // Account for the transform applied to the sundial content group (same as clipPathData)
    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);
    const left = -width / 2 + borderMarginMm - transformX;
    const top = -height / 2 + borderMarginMm - transformY;
    const right = width / 2 - borderMarginMm - transformX;
    const bottom = height / 2 - borderMarginMm - transformY;

    const altLimit = showBelowHorizonDateLines ? -45 * Math.PI / 180 : 0;

    // Phase-shift the loop so dots land on the civil-time hour line intersections.
    const dotInterval = 5 / 60;
    const totalCorrHours = getAlignmentTotalCorr(decl);
    const phaseShift = ((totalCorrHours % dotInterval) + dotInterval) % dotInterval;
    const firstH = phaseShift + Math.ceil((startHour - phaseShift) / dotInterval) * dotInterval;

    for (let h = firstH; h <= stopHour; h += dotInterval) {
      // Same altitude filtering as other calculated styles
      const { altitude, coords } = calculateShadowAtTime(lat, declAtHour(decl, h, dateCtx), h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);
      if (altitude > altLimit) {
        if (!coords) continue;
        const x = scale * coords.x;
        const y = scale * coords.y;

        // Check if point is within the proper border bounds
        if (x >= left && x <= right && y >= top && y <= bottom) {
          dots.push(
            <line
              key={`declination-5min-dot-${decl}-${h}`}
              x1={x}
              y1={y}
              x2={x}
              y2={y}
              stroke={style.color || 'black'}
              strokeWidth={dotWidth}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        }
      }
    }

    return dots;
  }

  // Helper to create 2/2 minute dash segments for declination lines
  function create2MinuteDashSegments(decl: number, style: LineStyle | undefined, dateCtx?: { dayOfYear: number; year: number }): JSX.Element[] {
    if (!style) return [];

    const segments: JSX.Element[] = [];
    const strokeWidth = getStrokeWidth(style.width);

    // Discrete 2-minute segments with 2-minute gaps (avoid connecting across gaps/out-of-bounds)
    let segmentIndex = 0;

    // Maintain continuity only within valid, in-bounds neighbors
    let previousPoint: { x: number; y: number } | null = null;

    const ALT_LIMIT = showBelowHorizonDateLines ? -45 * Math.PI / 180 : 0;

    // Precompute bounds once (same logic as dots)
    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);
    const left = -width / 2 + borderMarginMm - transformX;
    const top = -height / 2 + borderMarginMm - transformY;
    const right = width / 2 - borderMarginMm - transformX;
    const bottom = height / 2 - borderMarginMm - transformY;

    // Phase-shift the loop so dash boundaries align with civil-time hour line intersections.
    // Use a global index keyed to totalCorrHours so the dash-on/off parity is consistent
    // across all declination lines (integer hour crossings are always at even indices).
    const dotInterval = 2 / 60;
    const totalCorrHours = getAlignmentTotalCorr(decl);
    const phaseShift = ((totalCorrHours % dotInterval) + dotInterval) % dotInterval;
    const firstH = phaseShift + Math.ceil((startHour - phaseShift) / dotInterval) * dotInterval;

    for (let h = firstH; h <= stopHour; h += dotInterval) {
      const { altitude, coords } = calculateShadowAtTime(lat, declAtHour(decl, h, dateCtx), h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);

      // If altitude is below threshold, break continuity
      if (altitude <= ALT_LIMIT) {
        previousPoint = null;
        continue;
      }

      if (!coords) { previousPoint = null; continue; }

      const currentPoint = { x: scale * coords.x, y: scale * coords.y };

      // Out-of-bounds points break continuity to prevent stray long segments
      if (!(currentPoint.x >= left && currentPoint.x <= right && currentPoint.y >= top && currentPoint.y <= bottom)) {
        previousPoint = null;
        continue;
      }

      // Global index keyed to totalCorrHours: integer hours H satisfy H/dotInterval = H*30
      // (always even), so parity is 0 (gap) at every hour crossing on every declination line.
      const globalIndex = Math.round((h - totalCorrHours) / dotInterval);
      const cyclePosition = ((globalIndex % 2) + 2) % 2;
      if (previousPoint && cyclePosition === 1) {
        // Guard against accidental long connections across numerical jumps
        const dx = currentPoint.x - previousPoint.x;
        const dy = currentPoint.y - previousPoint.y;
        const maxSegLen = Math.hypot(width, height) * 0.2; // conservative cap
        if ((dx * dx + dy * dy) <= (maxSegLen * maxSegLen)) {
          segments.push(
            <line
              key={`declination-2min-dash-${decl}-${segmentIndex}`}
              x1={previousPoint.x}
              y1={previousPoint.y}
              x2={currentPoint.x}
              y2={currentPoint.y}
              stroke={style.color || 'black'}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
          segmentIndex++;
        }
      }

      previousPoint = currentPoint;
    }

    return segments;
  }

  // Helper to create 5/5 minute dash segments for declination lines
  function create5MinuteDashSegments(decl: number, style: LineStyle | undefined, dateCtx?: { dayOfYear: number; year: number }): JSX.Element[] {
    if (!style) return [];

    const segments: JSX.Element[] = [];
    const strokeWidth = getStrokeWidth(style.width);

    let segmentIndex = 0;
    let previousPoint: { x: number; y: number } | null = null;

    const ALT_LIMIT = showBelowHorizonDateLines ? -45 * Math.PI / 180 : 0;

    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);
    const left = -width / 2 + borderMarginMm - transformX;
    const top = -height / 2 + borderMarginMm - transformY;
    const right = width / 2 - borderMarginMm - transformX;
    const bottom = height / 2 - borderMarginMm - transformY;

    const dotInterval = 5 / 60;
    const totalCorrHours = getAlignmentTotalCorr(decl);
    const phaseShift = ((totalCorrHours % dotInterval) + dotInterval) % dotInterval;
    const firstH = phaseShift + Math.ceil((startHour - phaseShift) / dotInterval) * dotInterval;

    for (let h = firstH; h <= stopHour; h += dotInterval) {
      const { altitude, coords } = calculateShadowAtTime(lat, declAtHour(decl, h, dateCtx), h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);

      if (altitude <= ALT_LIMIT) {
        previousPoint = null;
        continue;
      }

      if (!coords) { previousPoint = null; continue; }

      const currentPoint = { x: scale * coords.x, y: scale * coords.y };

      if (!(currentPoint.x >= left && currentPoint.x <= right && currentPoint.y >= top && currentPoint.y <= bottom)) {
        previousPoint = null;
        continue;
      }

      const globalIndex = Math.round((h - totalCorrHours) / dotInterval);
      const cyclePosition = ((globalIndex % 2) + 2) % 2;
      if (previousPoint && cyclePosition === 1) {
        const dx = currentPoint.x - previousPoint.x;
        const dy = currentPoint.y - previousPoint.y;
        const maxSegLen = Math.hypot(width, height) * 0.2;
        if ((dx * dx + dy * dy) <= (maxSegLen * maxSegLen)) {
          segments.push(
            <line
              key={`declination-5min-dash-${decl}-${segmentIndex}`}
              x1={previousPoint.x}
              y1={previousPoint.y}
              x2={currentPoint.x}
              y2={currentPoint.y}
              stroke={style.color || 'black'}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
          segmentIndex++;
        }
      }

      previousPoint = currentPoint;
    }

    return segments;
  }

  // Helper to compute normal at a point on the analemma
  function getNormalAtPoint(points: { x: number; y: number }[], idx: number): { nx: number; ny: number } {
    // Use central difference if possible, else forward/backward
    let dx, dy;
    if (idx > 0 && idx < points.length - 1) {
      dx = points[idx + 1].x - points[idx - 1].x;
      dy = points[idx + 1].y - points[idx - 1].y;
    } else if (idx < points.length - 1) {
      dx = points[idx + 1].x - points[idx].x;
      dy = points[idx + 1].y - points[idx].y;
    } else if (idx > 0) {
      dx = points[idx].x - points[idx - 1].x;
      dy = points[idx].y - points[idx - 1].y;
    } else {
      dx = 1; dy = 0;
    }
    // Normal is (-dy, dx)
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    return { nx: -dy / len, ny: dx / len };
  }

  // Build an SVG path from a series of points, breaking on genuine horizon-crossing
  // gaps. For analemma points (with .day field), uses day-based detection: a gap of
  // more than 1 day means the sun was below the horizon for those intermediate days.
  // For other paths (declination lines without .day), falls back to distance threshold.
  // Boundary clipping is handled by the SVG clipPath on the parent group.
  function clipPathData(points: { day?: number; x: number; y: number }[]): string | null {
    if (points.length < 2) return null;

    const dialDiagonal = Math.sqrt(width * width + height * height);
    const maxSegLen = dialDiagonal * 3;

    const segments: string[] = [];
    let current: { day?: number; x: number; y: number }[] = [];

    const flush = () => {
      if (current.length > 1) {
        segments.push(
          current.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(' ')
        );
      }
      current = [];
    };

    for (let i = 0; i < points.length; i++) {
      const p = points[i];

      if (current.length > 0) {
        const prev = current[current.length - 1];

        if (p.day !== undefined && prev.day !== undefined) {
          const dayGap = p.day - prev.day;
          if (dayGap > 1) {
            // Inner horizon gap: break the path
            flush();
          } else if (dayGap <= 0) {
            // Year-wrap (closing duplicate): use distance check so a large year-end
            // gap (many months below horizon) doesn't create a spurious crossing line.
            const dx = p.x - prev.x;
            const dy = p.y - prev.y;
            if (Math.sqrt(dx * dx + dy * dy) > maxSegLen) {
              const first = current[0];
              if (Math.sqrt((p.x - first.x) ** 2 + (p.y - first.y) ** 2) < maxSegLen * 0.2) {
                current.push(p);
                continue;
              }
              flush();
            }
          }
          // dayGap === 1: adjacent days, fall through to push
        } else {
          // No day info (declination lines): distance-based fallback
          const dx = p.x - prev.x;
          const dy = p.y - prev.y;
          if (Math.sqrt(dx * dx + dy * dy) > maxSegLen) {
            const first = current[0];
            if (Math.sqrt((p.x - first.x) ** 2 + (p.y - first.y) ** 2) < maxSegLen * 0.2) {
              current.push(p);
              continue;
            }
            flush();
          }
        }
      }

      current.push(p);
    }

    flush();

    if (segments.length === 0) return null;
    return segments.join(' ');
  }

  // Join segments for a Full Year analemma. Points are day-ordered (1→365)
  // so the last point is naturally adjacent to the first — no Z close needed.
  // Using Z would draw a visible line from the path end to the sub-path start,
  // which creates artifacts when the loop wraps around a dial corner.
  function joinSegmentsForClosedLoop(segments: string[]): string {
    if (segments.length === 0) return '';
    return segments.join(' ');
  }

  // Convert labelOffset from mm to px
  const labelOffsetPx = labelOffset * 3.78;

  function getOutwardOffset(
    pt: { x: number; y: number },
    nx: number, ny: number,
    allPoints: { x: number; y: number }[]
  ): number {
    if (allPoints.length === 0) return labelOffsetPx;
    const cx = allPoints.reduce((sum, p) => sum + p.x, 0) / allPoints.length;
    const cy = allPoints.reduce((sum, p) => sum + p.y, 0) / allPoints.length;
    const ptX = scale * pt.x;
    const ptY = scale * pt.y;
    const cxS = scale * cx;
    const cyS = scale * cy;
    const dPos = (ptX + nx * labelOffsetPx - cxS) ** 2 + (ptY + ny * labelOffsetPx - cyS) ** 2;
    const dNeg = (ptX - nx * labelOffsetPx - cxS) ** 2 + (ptY - ny * labelOffsetPx - cyS) ** 2;
    return dPos > dNeg ? labelOffsetPx : -labelOffsetPx;
  }

  // Convert fontSize from pt to mm for SVG (1 pt = 25.4/72 mm = 0.3528 mm)
  const fontSizeMm = fontSize * 0.3528;
  const dialTextBlockFontSizeMm = dialTextBlockFontSize * 0.3528;

  // Helper function to check if a text element is within the border bounds
  function isTextWithinBounds(x: number, y: number): boolean {
    // Account for the transform applied to the sundial content group
    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);

    const left = -width / 2 + borderMarginMm - transformX;
    const top = -height / 2 + borderMarginMm - transformY;
    const right = width / 2 - borderMarginMm - transformX;
    const bottom = height / 2 - borderMarginMm - transformY;

    // Add some padding for text size (approximate text bounds)
    const textPadding = fontSizeMm / 2;

    return x >= (left + textPadding) &&
      x <= (right - textPadding) &&
      y >= (top + textPadding) &&
      y <= (bottom - textPadding);
  }

  // Improved hour label placement
  const hourLabelElements: JSX.Element[] = [];
  if (hourlineIntervals) {
    hourlineIntervals.forEach((interval) => {
      if (interval.name !== 'Hour') return;
      const style = lineStyles.find(s => s.id === interval.styleId || s.name === interval.styleId);
      if (!style) return;
      const step = getIntervalStep(interval.name);
      for (let h = startHour; h <= stopHour; h += step) {
        // Skip if a higher priority interval is already drawing at this time
        const skipSlot = isTimeSlotCovered(h, interval.name, hourlineIntervals);
        const placeNoonLabel = h === 12 && hourlineIntervals.some(i => i.active && i.name === 'Noon hour');
        if (skipSlot && !placeNoonLabel) continue;
        let points = getAnalemmaPointsProjected({
          lat,
          lng: effectiveLng,
          tzMeridian,
          hour: h,
          styleHeight: gnomonHeight,
          dialInclination: effectiveDialInclination,
          dialDeclination,
          showBelowHorizon: showBelowHorizonHourLines,
          eotMinutes: eotMinutesOverride,
          applyRefraction,
        });
        if (!showBelowHorizonHourLines) {
          points = points.filter(p => p.aboveHorizon !== false);
          // Eliminate labels for clipped (partial) hour lines
          if (points.length > 0) {
            const firstDay = points[0].day ?? 0;
            const lastDay = points[points.length - 1].day ?? 0;
            if (firstDay > 2 || lastDay < 364) continue;
          }
        }
        // Label anchor points always use full EoT so labels don't shift when EoT is toggled.
        const labelPoints = eotMinutesOverride !== undefined
          ? getAnalemmaPointsProjected({
              lat, lng: effectiveLng, tzMeridian, hour: h,
              styleHeight: gnomonHeight, dialInclination: effectiveDialInclination,
              dialDeclination, showBelowHorizon: showBelowHorizonHourLines,
              applyRefraction,
            }).filter(p => showBelowHorizonHourLines || p.aboveHorizon !== false)
          : points;
        const labelPtForDay = (targetDay: number) => {
          let best = labelPoints[0];
          for (const p of labelPoints) {
            if (Math.abs(p.day - targetDay) < Math.abs(best.day - targetDay)) best = p;
          }
          return best ?? { x: 0, y: 0 };
        };
        // Normal direction also comes from labelPoints so it stays stable when EoT is toggled.
        const getLabelNormalAtDay = (targetDay: number) => {
          let bestIdx = 0;
          let minDiff = Infinity;
          for (let i = 0; i < labelPoints.length; i++) {
            const diff = Math.abs(labelPoints[i].day - targetDay);
            if (diff < minDiff) { minDiff = diff; bestIdx = i; }
          }
          return getNormalAtPoint(labelPoints, bestIdx);
        };
        // When EoT is bypassed, shift the collapsed arc so its mean x matches the full-analemma
        // mean x — this way toggling EoT only changes shape (arc ↔ figure-8), not position.
        if (eotMinutesOverride !== undefined && labelPoints.length > 0 && points.length > 0) {
          const fullMeanX = labelPoints.reduce((s, p) => s + p.x, 0) / labelPoints.length;
          const noEotMeanX = points.reduce((s, p) => s + p.x, 0) / points.length;
          const shiftX = fullMeanX - noEotMeanX;
          if (Math.abs(shiftX) > 0.001) {
            points = points.map(p => ({ ...p, x: p.x + shiftX }));
          }
        }
        // Filter points by date range
        const isNorthernHemisphere = isGeoNorthern;
        const needsSplitting = (dateRange === 'WinterToSpring' && isNorthernHemisphere) ||
          (dateRange === 'SummerToFall' && !isNorthernHemisphere);

        if (needsSplitting) {
          let segments: [{ day: number; x: number; y: number }[], { day: number; x: number; y: number }[]];

          if (dateRange === 'WinterToSpring') {
            segments = splitWinterToSpring(points);
          } else {
            // dateRange === 'SummerToFall' && !isNorthernHemisphere
            segments = splitSummerToFall(points);
          }

          const [seg1, seg2] = segments;
          // Sort segments by day
          const sortedSeg1 = [...seg1].sort((a, b) => a.day - b.day);
          const sortedSeg2 = [...seg2].sort((a, b) => a.day - b.day);
          // Determine solstice days based on hemisphere
          const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
          const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

          // Determine which segment contains which solstice
          let winterSegment: { day: number; x: number; y: number }[] = [];
          let summerSegment: { day: number; x: number; y: number }[] = [];

          if (dateRange === 'WinterToSpring') {
            // For WinterToSpring: seg1 has winter solstice, seg2 has summer solstice
            winterSegment = sortedSeg1;
            summerSegment = sortedSeg2;
          } else {
            // For SummerToFall (southern hemisphere): seg1 has summer solstice, seg2 has winter solstice
            winterSegment = sortedSeg2;
            summerSegment = sortedSeg1;
          }

          // If labelWinterSide, place at winter solstice
          if (labelWinterSide && winterSegment.length > 0) {
            const { nx, ny } = getLabelNormalAtDay(winterSolsticeDay);
            const labelPt = labelPtForDay(winterSolsticeDay);
            const offset = getOutwardOffset(labelPt, nx, ny, labelPoints);
            const x = scale * labelPt.x + nx * offset;
            const y = scale * labelPt.y + ny * offset;
            // Only add label if it's within the border bounds
            if (isTextWithinBounds(x, y)) {
              hourLabelElements.push(
                <text
                  key={`label-${h}-${winterSolsticeDay}`}
                  x={x}
                  y={y}
                  fontSize={fontSizeMm}
                  fill="black"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
                >
                  {formatHour(h, false)}
                </text>
              );
            }
          }

          // If labelSummerSide, place at summer solstice
          if (labelSummerSide && summerSegment.length > 0) {
            const { nx, ny } = getLabelNormalAtDay(summerSolsticeDay);
            const labelPt = labelPtForDay(summerSolsticeDay);
            const offset = getOutwardOffset(labelPt, nx, ny, labelPoints);
            const x = scale * labelPt.x + nx * offset;
            const y = scale * labelPt.y + ny * offset;
            // Only add label if it's within the border bounds
            if (isTextWithinBounds(x, y)) {
              hourLabelElements.push(
                <text
                  key={`label-${h}-${summerSolsticeDay}`}
                  x={x}
                  y={y}
                  fontSize={fontSizeMm}
                  fill="black"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
                >
                  {formatHour(h, true)}
                </text>
              );
            }
          }
        } else if (dateRange === 'SummerToFall') {
          // Only one segment: summer to winter solstice
          points = points.filter((p: { day: number }) => isDayInRange(p.day, dateRange));
          if (points.length === 0) continue;

          // Determine solstice days based on hemisphere
          const isNorthernHemisphere = isGeoNorthern;
          const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
          const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

          // If labelSummerSide, place at start (summer solstice)
          if (labelSummerSide) {
            const { nx, ny } = getLabelNormalAtDay(summerSolsticeDay);
            const labelPt = labelPtForDay(summerSolsticeDay);
            const offset = getOutwardOffset(labelPt, nx, ny, labelPoints);
            const x = scale * labelPt.x + nx * offset;
            const y = scale * labelPt.y + ny * offset;
            // Only add label if it's within the border bounds
            if (isTextWithinBounds(x, y)) {
              hourLabelElements.push(
                <text
                  key={`label-${h}-${summerSolsticeDay}`}
                  x={x}
                  y={y}
                  fontSize={fontSizeMm}
                  fill="black"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
                >
                  {formatHour(h, true)}
                </text>
              );
            }
          }
          // If labelWinterSide, place at end (winter solstice)
          if (labelWinterSide) {
            const { nx, ny } = getLabelNormalAtDay(winterSolsticeDay);
            const labelPt = labelPtForDay(winterSolsticeDay);
            const offset = getOutwardOffset(labelPt, nx, ny, labelPoints);
            const x = scale * labelPt.x + nx * offset;
            const y = scale * labelPt.y + ny * offset;
            // Only add label if it's within the border bounds
            if (isTextWithinBounds(x, y)) {
              hourLabelElements.push(
                <text
                  key={`label-${h}-${winterSolsticeDay}`}
                  x={x}
                  y={y}
                  fontSize={fontSizeMm}
                  fill="black"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
                >
                  {formatHour(h, false)}
                </text>
              );
            }
          }
        } else {
          points = points.filter((p: { day: number }) => isDayInRange(p.day, dateRange));
          if (points.length === 0) continue;

          // Determine solstice days based on hemisphere
          const isNorthernHemisphere = isGeoNorthern;
          const summerSolsticeDay = isNorthernHemisphere ? 172 : 355;
          const winterSolsticeDay = isNorthernHemisphere ? 355 : 172;

          // Find solstice points
          const solsticeDays = [];
          if (labelSummerSide) solsticeDays.push(summerSolsticeDay); // Summer solstice
          if (labelWinterSide) solsticeDays.push(winterSolsticeDay); // Winter solstice
          solsticeDays.forEach((solsticeDay) => {
            let idx = points.findIndex(p => p.day === solsticeDay);
            if (idx === -1) {
              // If not found, find closest
              let minDist = 9999, minIdx = 0;
              for (let i = 0; i < points.length; ++i) {
                const d = Math.abs(points[i].day - solsticeDay);
                if (d < minDist) { minDist = d; minIdx = i; }
              }
              idx = minIdx;
            }
            const isSummer = solsticeDay === summerSolsticeDay;
            const { nx, ny } = getLabelNormalAtDay(solsticeDay);
            const labelPt = labelPtForDay(solsticeDay);
            const offset = getOutwardOffset(labelPt, nx, ny, labelPoints);
            const x = scale * labelPt.x + nx * offset;
            const y = scale * labelPt.y + ny * offset;
            // Only add label if it's within the border bounds
            if (isTextWithinBounds(x, y)) {
              hourLabelElements.push(
                <text
                  key={`label-${h}-${solsticeDay}`}
                  x={x}
                  y={y}
                  fontSize={fontSizeMm}
                  fill="black"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
                >
                  {formatHour(h, isSummer)}
                </text>
              );
            }
          });
        }
      }
    });
  }

  // Draw hourlines for each active interval
  const hourlineElements = hourlineIntervals
    .filter(interval => interval.active)
    .flatMap((interval) => {
      const style = lineStyles.find(s => s.id === interval.styleId || s.name === interval.styleId);
      if (!style) return [];
      const step = getIntervalStep(interval.name);
      const hoursToDraw = interval.name === 'Noon hour'
        ? (12 >= startHour && 12 <= stopHour ? [12] : [])
        : (() => { const arr: number[] = []; for (let h = startHour; h <= stopHour; h += step) arr.push(h); return arr; })();
      const elements: JSX.Element[] = [];
      for (const h of hoursToDraw) {
        // Skip if a higher priority interval is already drawing at this time
        if (isTimeSlotCovered(h, interval.name, hourlineIntervals)) continue;
        const basePoints = getAnalemmaPointsProjected({
          lat,
          lng: effectiveLng,
          tzMeridian,
          hour: h,
          styleHeight: gnomonHeight,
          dialInclination: effectiveDialInclination,
          dialDeclination,
          showBelowHorizon: showBelowHorizonHourLines,
          eotMinutes: eotMinutesOverride,
          applyRefraction,
        });

        // Full-year "differentiate half-years": render the winter→summer branch and the
        // summer→winter branch as separate paths in different styles. Each branch reuses the
        // partial-range renderer below (WinterToSpring / SummerToFall), which already handles
        // the year-boundary wrap for whichever half wraps in this hemisphere.
        const secondStyle = interval.secondStyleId
          ? lineStyles.find(s => s.id === interval.secondStyleId || s.name === interval.secondStyleId)
          : undefined;
        const twoLineFullYear = dateRange === 'FullYear' && differentiateHalfYears && !!secondStyle;

        const renderRange = (
          effRange: 'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf',
          rangeStyle: typeof style,
          sfx: string,
        ): void => {
          if (!rangeStyle) return;
          // Local shadows so the range-rendering body below reads unchanged across both passes.
          const style = rangeStyle;
          const dateRange = effRange;
          let points = [...basePoints];
          // Filter points by date range
          const isNorthernHemisphere = isGeoNorthern;
          const needsSplitting = (dateRange === 'WinterToSpring' && isNorthernHemisphere) ||
            (dateRange === 'SummerToFall' && !isNorthernHemisphere);

        if (needsSplitting) {
          let segments: [{ day: number; x: number; y: number }[], { day: number; x: number; y: number }[]];

          if (dateRange === 'WinterToSpring') {
            segments = splitWinterToSpring(points);
          } else {
            // dateRange === 'SummerToFall' && !isNorthernHemisphere
            segments = splitSummerToFall(points);
          }

          const [seg1, seg2] = segments;
          const sortedSeg1 = [...seg1].sort((a, b) => a.day - b.day);
          const sortedSeg2 = [...seg2].sort((a, b) => a.day - b.day);
          const yearBoundaryBridge =
            seg1.length > 0 && seg2.length > 0
              ? (() => {
                  const lastP = sortedSeg1[sortedSeg1.length - 1];
                  const firstP = sortedSeg2[0];
                  if (
                    lastP &&
                    firstP &&
                    typeof lastP.day === 'number' &&
                    typeof firstP.day === 'number' &&
                    lastP.day >= 364 &&
                    firstP.day <= 2
                  ) {
                    return clipPathData([lastP, firstP]);
                  }
                  return null;
                })()
              : null;

          [seg1, seg2].forEach((segment, idx) => {
            if (segment.length === 0) return;

            const sortedByDay = [...segment].sort((a, b) => a.day - b.day);
            // For solid / strokeDasharray hour lines: prepend seg1's last point onto seg2 so
            // clipPathData draws Dec 31 → Jan 1 along the analemma (no one-day gap).
            // Do NOT prepend for calculated dash builders — they re-sort by day and would
            // place day ~365 after the summer range, producing a spurious chord on PDF.
            const orderedForSolidPath =
              idx === 1 && seg1.length > 0
                ? [sortedSeg1[sortedSeg1.length - 1], ...sortedByDay]
                : sortedByDay;

            // Handle calculated styles differently
            if (style.style === 'calculated' && style.calculatedType === 'hourline-5-2-day-dash') {
              // Create 5-day segments with 2-day gaps
              const dashSegments = create5Day2GapSegments(sortedByDay);
              dashSegments.forEach((segment, segIdx) => {
                const pathData = clipPathData(segment);
                if (pathData) {
                  elements.push(
                    <g key={`hourline-5-2-dash-${h}-${interval.id}-seg${idx}-dash-${segIdx}-${style.calculatedType}${sfx}`}>
                      <path
                        d={pathData}
                        stroke={style.color || 'black'}
                        fill="none"
                        strokeWidth={getStrokeWidth(style.width)}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                }
              });
            } else if (style.style === 'calculated' && style.calculatedType === 'hourline-2-5-day-dash') {
              // Create 2-day segments with 5-day gaps
              const dashSegments = create2Day5GapSegments(sortedByDay);
              dashSegments.forEach((segment, segIdx) => {
                const pathData = clipPathData(segment);
                if (pathData) {
                  elements.push(
                    <g key={`hourline-2-5-dash-${h}-${interval.id}-seg${idx}-dash-${segIdx}-${style.calculatedType}${sfx}`}>
                      <path
                        d={pathData}
                        stroke={style.color || 'black'}
                        fill="none"
                        strokeWidth={getStrokeWidth(style.width)}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                }
              });
            } else if (style.style === 'calculated' && style.calculatedType === 'hourline-2-2-day-dash') {
              // Create 2-day segments with 2-day gaps
              const dashSegments = create2Day2GapSegments(sortedByDay);
              dashSegments.forEach((segment, segIdx) => {
                const pathData = clipPathData(segment);
                if (pathData) {
                  elements.push(
                    <g key={`hourline-2-2-dash-${h}-${interval.id}-seg${idx}-dash-${segIdx}-${style.calculatedType}${sfx}`}>
                      <path
                        d={pathData}
                        stroke={style.color || 'black'}
                        fill="none"
                        strokeWidth={getStrokeWidth(style.width)}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                }
              });
            } else {
              // Regular rendering for non-calculated styles
              const pathData = clipPathData(orderedForSolidPath);
              if (pathData) {
                elements.push(
                  <g key={`${h}-${interval.id}-seg${idx}${sfx}`}>
                    <path
                      d={pathData}
                      stroke={style.color || 'black'}
                      fill="none"
                      strokeWidth={getStrokeWidth(style.width)}
                      strokeDasharray={getStrokeDashProps(style).dasharray}
                      strokeLinecap={getStrokeDashProps(style).linecap}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              }
            }
          });

          if (
            yearBoundaryBridge &&
            style.style === 'calculated' &&
            (style.calculatedType === 'hourline-5-2-day-dash' ||
              style.calculatedType === 'hourline-2-5-day-dash' ||
              style.calculatedType === 'hourline-2-2-day-dash')
          ) {
            elements.push(
              <g key={`${h}-${interval.id}-year-bridge${sfx}`}>
                <path
                  d={yearBoundaryBridge}
                  stroke={style.color || 'black'}
                  fill="none"
                  strokeWidth={getStrokeWidth(style.width)}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          }
        } else {
          points = points.filter((p: { day: number }) => isDayInRange(p.day, dateRange));
          if (points.length === 0) return;

          // For full-year, sort strictly by day to ensure smooth loop and one vertex per day
          if (dateRange === 'FullYear') {
            points = [...points].sort((a, b) => (a.day ?? 0) - (b.day ?? 0));
            // Close the year-loop only when the analemma spans the full year (no large gap).
            // A partial analemma must NOT be closed or it draws a spurious straight line.
            if (points.length > 1) {
              const firstDay = points[0].day ?? 0;
              const lastDay = points[points.length - 1].day ?? 0;
              if (firstDay <= 2 && lastDay >= 364) {
                points = [...points, { ...points[0] }];
              }
            }
          }

          // Handle calculated styles differently
          if (style.style === 'calculated' && style.calculatedType === 'hourline-5-2-day-dash') {
            // Create 5-day segments with 2-day gaps
            const dashSegments = create5Day2GapSegments(points);
            dashSegments.forEach((segment, segIdx) => {
              const pathData = clipPathData(segment);
              if (pathData) {
                elements.push(
                  <g key={`${h}-${interval.id}-dash-${segIdx}${sfx}`}>
                    <path
                      d={pathData}
                      stroke={style.color || 'black'}
                      fill="none"
                      strokeWidth={getStrokeWidth(style.width)}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              }
            });
          } else if (style.style === 'calculated' && style.calculatedType === 'hourline-2-5-day-dash') {
            // Create 2-day segments with 5-day gaps
            const dashSegments = create2Day5GapSegments(points);
            dashSegments.forEach((segment, segIdx) => {
              const pathData = clipPathData(segment);
              if (pathData) {
                elements.push(
                  <g key={`${h}-${interval.id}-2-5-dash-${segIdx}${sfx}`}>
                    <path
                      d={pathData}
                      stroke={style.color || 'black'}
                      fill="none"
                      strokeWidth={getStrokeWidth(style.width)}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              }
            });
          } else if (style.style === 'calculated' && style.calculatedType === 'hourline-2-2-day-dash') {
            // Create 2-day segments with 2-day gaps
            const dashSegments = create2Day2GapSegments(points);
            dashSegments.forEach((segment, segIdx) => {
              const pathData = clipPathData(segment);
              if (pathData) {
                elements.push(
                  <g key={`${h}-${interval.id}-2-2-dash-${segIdx}${sfx}`}>
                    <path
                      d={pathData}
                      stroke={style.color || 'black'}
                      fill="none"
                      strokeWidth={getStrokeWidth(style.width)}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              }
            });
          } else {
            // Regular rendering for non-calculated styles
            const pathData = clipPathData(points);
            if (pathData) {
              let dOut = pathData;
              if (dateRange === 'FullYear') {
                const segments = pathData.split(/(?=M\s)/); // split on each 'M'
                dOut = joinSegmentsForClosedLoop(segments.filter(Boolean));
              }
              elements.push(
                <g key={`${h}-${interval.id}${sfx}`}>
                  <path
                    d={dOut}
                    stroke={style.color || 'black'}
                    fill="none"
                    strokeWidth={getStrokeWidth(style.width)}
                    strokeDasharray={getStrokeDashProps(style).dasharray}
                    strokeLinecap={getStrokeDashProps(style).linecap}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            }
          }
        }
        }; // end renderRange

        if (twoLineFullYear) {
          renderRange('WinterToSpring', style, '-asc');
          renderRange('SummerToFall', secondStyle, '-desc');
        } else {
          renderRange(dateRange, style, '');
        }
      }
      return elements;
    });

  /** Split noon complement points into contiguous day-index runs for separate paths */
  function splitContiguousDayRuns(
    pts: { day: number; x: number; y: number }[]
  ): { day: number; x: number; y: number }[][] {
    if (pts.length === 0) return [];
    const sorted = [...pts].sort((a, b) => a.day - b.day);
    const runs: { day: number; x: number; y: number }[][] = [];
    let run = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].day;
      const d = sorted[i].day;
      if (d === prev + 1) {
        run.push(sorted[i]);
      } else {
        runs.push(run);
        run = [sorted[i]];
      }
    }
    runs.push(run);
    return runs;
  }

  const noonComplementElements: JSX.Element[] = [];
  if (
    showFullYearOnNoon &&
    dateRange !== 'FullYear' &&
    startHour <= 12 &&
    stopHour >= 12
  ) {
    const hourInterval = hourlineIntervals.find((i) => i.active && i.name === 'Hour');
    const complementStyle =
      (hourInterval &&
        lineStyles.find((s) => s.id === hourInterval.styleId || s.name === hourInterval.styleId)) ||
      lineStyles.find((s) => s.id === '0.5mm-black');
    if (complementStyle) {
      const fullNoon = getAnalemmaPointsProjected({
        lat,
        lng: effectiveLng,
        tzMeridian,
        hour: 12,
        styleHeight: gnomonHeight,
        dialInclination: effectiveDialInclination,
        dialDeclination,
        eotMinutes: eotMinutesOverride,
      });
      const complementPts = fullNoon
        .filter((p) => !isDayInRange(p.day, dateRange))
        .sort((a, b) => a.day - b.day);
      const runs = splitContiguousDayRuns(complementPts);
      runs.forEach((run, ri) => {
        const pathData = clipPathData(run);
        if (pathData) {
          noonComplementElements.push(
            <g key={`noon-off-half-${ri}`}>
              <path
                d={pathData}
                stroke={complementStyle.color || '#374151'}
                fill="none"
                strokeWidth={getStrokeWidth('hairline')}
                vectorEffect="non-scaling-stroke"
                opacity={0.9}
              />
            </g>
          );
        }
      });
    }
  }

  // Helper to get declination for a declination line
  function getDeclinationForLine(line: DeclinationLine): number | null {
    if (line.date === 'Equinox') return 0;
    if (line.date === 'Summer Solstice') return 23.44;
    if (line.date === 'Winter Solstice') return -23.44;
    if (line.date === '1st of the Month') {
      // This is handled separately in getMonthBoundaryDeclinations
      return null;
    }
    if (line.date === '1st and 15th') {
      // This is handled separately in getFirstAndFifteenthDeclinations
      return null;
    }
    if (line.date === 'Cross-Quarter Days') {
      // This is handled separately in getCrossQuarterDeclinations
      return null;
    }
    if (line.date === 'Today') {
      const today = new Date();
      const startOfYear = new Date(today.getFullYear(), 0, 1);
      const dayOfYear = Math.floor((today.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      return sampleDecl(dayOfYear, today.getFullYear());
    }
    // Parse arbitrary "Month Day" strings via the shared resolver, so the fixed declination
    // is evaluated on the same upcoming-year day-of-year the Declination Drift path uses.
    // (Previously this anchored the day count to the year 2000 — a leap year — which pushed
    // every post-February date one day past the drift path, so toggling drift shifted the
    // whole set by a day.)
    const ctx = resolveLineDateContext(line);
    if (ctx) {
      const decl = sampleDecl(ctx.dayOfYear, ctx.year);
      if (line.date && line.id && !line.fixed) {
        log.debug(`User declination line: ${line.date} => day ${ctx.dayOfYear}, decl ${decl}`);
      }
      return decl;
    }
    return null;
  }

  // Helper to get month boundary declinations within the date range
  // This function generates declination lines for the first day of each month
  // that falls within the selected date range (FullYear, SummerToFall, or WinterToSpring)
  function getMonthBoundaryDeclinations(): { day: number; decl: number; month: string }[] {
    const monthBoundaries: { day: number; decl: number; month: string }[] = [];

    // Month start days (approximate, for a non-leap year)
    const monthStarts = [
      { month: 'January', day: 1 },
      { month: 'February', day: 32 },
      { month: 'March', day: 60 },
      { month: 'April', day: 91 },
      { month: 'May', day: 121 },
      { month: 'June', day: 152 },
      { month: 'July', day: 182 },
      { month: 'August', day: 213 },
      { month: 'September', day: 244 },
      { month: 'October', day: 274 },
      { month: 'November', day: 305 },
      { month: 'December', day: 335 }
    ];

    // Use the helper function for consistent filtering (handles hemisphere correctly)
    for (const monthStart of monthStarts) {
      if (isDayInRange(monthStart.day, dateRange)) {
        monthBoundaries.push({
          day: monthStart.day,
          decl: sampleDecl(monthStart.day, driftYear),
          month: monthStart.month
        });
      }
    }

    return monthBoundaries;
  }

  // Helper to get the four cross-quarter-day declinations, dated to the upcoming year.
  // Cross-quarter days sit midway (in solar ecliptic longitude) between each solstice
  // and equinox, at longitudes 315° (Imbolc), 45° (Beltane), 135° (Lughnasadh) and
  // 225° (Samhain). Rather than a fixed nominal date, we locate the exact calendar day
  // the Sun reaches each longitude in the coming 12 months and use that day's solar
  // declination, so the lines are correct for the upcoming year.
  function getCrossQuarterDeclinations(): { name: string; day: number; year: number; decl: number }[] {
    const targets = [
      { name: 'Imbolc', lon: 315 },
      { name: 'Beltane', lon: 45 },
      { name: 'Lughnasadh', lon: 135 },
      { name: 'Samhain', lon: 225 },
    ];
    return targets.map(t => {
      const { dayOfYear, year, decl } = solarLongitudeDate(t.lon);
      return { name: t.name, day: dayOfYear, year, decl };
    });
  }

  // Helper to get 1st and 15th declinations within the date range
  // This function generates declination lines for the 1st and 15th day of each month
  // that falls within the selected date range (FullYear, SummerToFall, or WinterToSpring)
  function getFirstAndFifteenthDeclinations(): { day: number; decl: number; month: string; dayOfMonth: number }[] {
    const firstAndFifteenthDays: { day: number; decl: number; month: string; dayOfMonth: number }[] = [];

    // Month start days (approximate, for a non-leap year)
    const monthStarts = [
      { month: 'January', day: 1 },
      { month: 'February', day: 32 },
      { month: 'March', day: 60 },
      { month: 'April', day: 91 },
      { month: 'May', day: 121 },
      { month: 'June', day: 152 },
      { month: 'July', day: 182 },
      { month: 'August', day: 213 },
      { month: 'September', day: 244 },
      { month: 'October', day: 274 },
      { month: 'November', day: 305 },
      { month: 'December', day: 335 }
    ];

    for (const monthStart of monthStarts) {
      // 1st of the month
      const firstDay = monthStart.day;
      // 15th of the month (14 days later)
      const fifteenthDay = monthStart.day + 14;

      // Check if 1st is in range (use helper function for consistent filtering)
      if (isDayInRange(firstDay, dateRange)) {
        firstAndFifteenthDays.push({
          day: firstDay,
          decl: sampleDecl(firstDay, driftYear),
          month: monthStart.month,
          dayOfMonth: 1
        });
      }

      // Check if 15th is in range (use helper function for consistent filtering)
      if (isDayInRange(fifteenthDay, dateRange)) {
        firstAndFifteenthDays.push({
          day: fifteenthDay,
          decl: sampleDecl(fifteenthDay, driftYear),
          month: monthStart.month,
          dayOfMonth: 15
        });
      }
    }

    return firstAndFifteenthDays;
  }

  // Helper function to find the best intersection point of declination line with noon analemma
  function findDeclinationAnalemmaIntersection(decl: number): { x: number; y: number } | null {
    // Get the noon analemma points (hour = 12)
    // Use the same parameters as the declination lines (original lat, Horizontal orientation)
    const noonAnalemmaPoints = getAnalemmaPointsProjected({
      lat,
      lng: effectiveLng,
      tzMeridian,
      hour: 12,
      styleHeight: gnomonHeight,
      dialInclination: effectiveDialInclination,
      dialDeclination,
      eotMinutes: eotMinutesOverride,
      applyRefraction,
    });

    // Filter points by date range
    const isNorthernHemisphere = isGeoNorthern;
    let filteredPoints = noonAnalemmaPoints;
    if (dateRange === 'WinterToSpring' && isNorthernHemisphere) {
      const [seg1, seg2] = splitWinterToSpring(filteredPoints);
      filteredPoints = [...seg1, ...seg2];
    } else {
      filteredPoints = filteredPoints.filter((p: { day: number }) => isDayInRange(p.day, dateRange));
    }

    log.debug(`Finding intersection for declination ${decl.toFixed(2)}°, filtered points: ${filteredPoints.length}`);

    // Find the point with the closest declination match
    let bestPoint: { x: number; y: number } | null = null;
    let smallestDifference = Infinity;

    for (const point of filteredPoints) {
      const pointDeclination = getSolarDeclination(point.day);
      const difference = Math.abs(pointDeclination - decl);

      if (difference < smallestDifference) {
        smallestDifference = difference;
        bestPoint = { x: point.x, y: point.y };
      }
    }

    log.debug(`Best match for declination ${decl.toFixed(2)}°: difference = ${smallestDifference.toFixed(2)}°`);

    // Only return the point if it's reasonably close (within 5 degrees)
    if (bestPoint && smallestDifference < 5.0) {
      return bestPoint;
    }

    log.debug(`No suitable intersection found for declination ${decl.toFixed(2)}° (tolerance: 5.0°)`);
    return null;
  }

  // Helper function to render a single declination line
  function renderDeclinationLine(decl: number, style: LineStyle | undefined, key: string, dateCtx?: { dayOfYear: number; year: number }) {
    const maxRadius = Math.sqrt(width * width + height * height);
    const useDrift = correctionDeclinationDrift && !!dateCtx;

    // Handle calculated 2-minute dot style
    if (style?.style === 'calculated' && style?.calculatedType === 'declination-2min-dot') {
      return create2MinuteDots(decl, style, dateCtx);
    }

    // Handle calculated 5-minute dot style
    if (style?.style === 'calculated' && style?.calculatedType === 'declination-5min-dot') {
      return create5MinuteDots(decl, style, dateCtx);
    }

    // Handle calculated 2-minute dash style
    if (style?.style === 'calculated' && style?.calculatedType === 'declination-2min-dash') {
      return create2MinuteDashSegments(decl, style, dateCtx);
    }

    // Handle calculated 5-minute dash style
    if (style?.style === 'calculated' && style?.calculatedType === 'declination-5min-dash') {
      return create5MinuteDashSegments(decl, style, dateCtx);
    }

    if (decl === 0 && !useDrift) {
      // Equinox: draw a straight line for all hours, but clip to maxRadius
      const points = [];
      for (let h = startHour; h <= stopHour; h += 1 / 60) {
        const { altitude, coords } = calculateShadowAtTime(lat, decl, h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);
        if (!showBelowHorizonDateLines && altitude <= 0) continue;
        if (!coords) continue;
        const x = scale * coords.x;
        const y = scale * coords.y;
        if (Math.sqrt(x * x + y * y) <= maxRadius) {
          points.push({ x, y });
        }
      }
      if (points.length < 2) return null;
      const pathData = clipPathData(points);
      if (!pathData) return null;
      return (
        <path
          key={key}
          d={pathData}
          stroke={style?.color || 'black'}
          fill="none"
          strokeWidth={getStrokeWidth(style?.width)}
          strokeDasharray={style?.style === 'dashed' ? '6,4' : undefined}
          vectorEffect="non-scaling-stroke"
        />
      );
    }

    // For each hour, compute the shadow tip for this declination
    const segments: { x: number; y: number }[][] = [];
    let currentSegment: { x: number; y: number }[] = [];
    for (let h = startHour; h <= stopHour; h += 1 / 60) { // one-minute increments for smooth, complete arcs
      const { altitude, coords } = calculateShadowAtTime(lat, declAtHour(decl, h, dateCtx), h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);
      if (altitude > 0 || showBelowHorizonDateLines) {
        if (coords && Math.sqrt((scale * coords.x) ** 2 + (scale * coords.y) ** 2) <= maxRadius) {
          currentSegment.push({ x: scale * coords.x, y: scale * coords.y });
        } else if (currentSegment.length > 0) {
          segments.push(currentSegment);
          currentSegment = [];
        }
      } else if (currentSegment.length > 0) {
        segments.push(currentSegment);
        currentSegment = [];
      }
    }
    if (currentSegment.length > 0) segments.push(currentSegment);
    return segments.map((segment, segIdx) => {
      if (segment.length < 2) {
        // Debug log for short segments
        if (segment.length === 1) {
          log.debug('Short declination segment (1 point):', segment[0]);
        }
        return null;
      }
      const pathData = clipPathData(segment);
      if (!pathData) return null;
      return (
        <path
          key={`${key}-${segIdx}`}
          d={pathData}
          stroke={style?.color || 'black'}
          fill="none"
          strokeWidth={getStrokeWidth(style?.width)}
          strokeDasharray={style?.style === 'dashed' ? '6,4' : undefined}
          vectorEffect="non-scaling-stroke"
        />
      );
    });
  }

  // Parse a "Month Day" string (e.g. "Jul 4") into a month index + day, or null.
  function parseMonthDay(s: string): { monthIndex: number; day: number } | null {
    const m = /^([A-Za-z]+)\s+(\d{1,2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const mi = months.indexOf(m[1].slice(0, 3).toLowerCase());
    const day = parseInt(m[2], 10);
    if (mi < 0 || day < 1 || day > 31) return null;
    return { monthIndex: mi, day };
  }

  // Resolve a date line to a concrete { dayOfYear, year } for the upcoming year. Shared by
  // both the fixed-declination path (getDeclinationForLine) and the Declination Drift path
  // (getDateContextForLine) so the two agree on which calendar day a line represents.
  // Returns null for keyword rows that expand elsewhere and supply their own date context.
  //
  // Day-of-year is computed in UTC so a Daylight Saving transition between Jan 1 and the
  // target date can't shave an hour off the span and round the day down.
  function resolveLineDateContext(line: DeclinationLine): { dayOfYear: number; year: number } | null {
    const date = line.date;
    if (!date || date === 'Equinox' || date === '1st of the Month' || date === '1st and 15th' || date === 'Cross-Quarter Days') return null;
    if (date === 'Summer Solstice') { const r = solarLongitudeDate(90); return { dayOfYear: toLocalCalendarDay(r.dayOfYear), year: r.year }; }
    if (date === 'Winter Solstice') { const r = solarLongitudeDate(270); return { dayOfYear: toLocalCalendarDay(r.dayOfYear), year: r.year }; }
    let year: number;
    let monthIndex: number;
    let day: number;
    if (date === 'Today') {
      const t = new Date();
      year = t.getFullYear(); monthIndex = t.getMonth(); day = t.getDate();
    } else {
      const parsed = parseMonthDay(date);
      if (!parsed) return null;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      year = today.getFullYear();
      monthIndex = parsed.monthIndex; day = parsed.day;
      // Roll to next year if the date has already passed, matching the drift resolution.
      if (new Date(year, monthIndex, day).getTime() < today.getTime()) year += 1;
    }
    const dayOfYear = Math.floor((Date.UTC(year, monthIndex, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
    return { dayOfYear, year };
  }

  // Date context for the Declination Drift correction: null when drift is off (leaving the
  // fixed-declination path untouched), otherwise the shared upcoming-year resolution.
  function getDateContextForLine(line: DeclinationLine): { dayOfYear: number; year: number } | null {
    if (!correctionDeclinationDrift) return null;
    return resolveLineDateContext(line);
  }

  // Draw declination lines
  if (effectiveDeclinationLines.length > 0) {

    log.debug('Declination lines to render:', effectiveDeclinationLines.map(l => ({ date: l.date, active: l.active, styleId: l.styleId, id: l.id, decl: getDeclinationForLine(l) })));
  }

  const driftYear = new Date().getFullYear();

  const declinationLineElements = effectiveDeclinationLines.flatMap((line, idx) => {
    if (!line.active) return [];
    if (!isDateStringInRange(line.date)) return [];

    const style = lineStyles.find(s => s.id === line.styleId || s.name === line.styleId);


    // Handle 1st of the Month as a special case
    if (line.date === '1st of the Month') {
      const monthBoundaries = getMonthBoundaryDeclinations();

      return monthBoundaries.flatMap((boundary, boundaryIdx) => {
        const elements = renderDeclinationLine(boundary.decl, style, `${line.id || line.date || idx}-${boundary.month}-${boundaryIdx}`, { dayOfYear: boundary.day, year: driftYear });
        return elements || [];
      });
    }

    // Handle 1st and 15th as a special case
    if (line.date === '1st and 15th') {
      const firstAndFifteenthDays = getFirstAndFifteenthDeclinations();

      return firstAndFifteenthDays.flatMap((day, dayIdx) => {
        const elements = renderDeclinationLine(day.decl, style, `${line.id || line.date || idx}-${day.month}-${day.dayOfMonth}-${dayIdx}`, { dayOfYear: day.day, year: driftYear });
        return elements || [];
      });
    }

    // Handle Cross-Quarter Days as a special case: expand into the four cross-quarter
    // date lines, each at its exact declination for the upcoming year. With Declination
    // Drift on, each of the four distinct dates carries its own drift, so the two matched
    // pairs (Imbolc/Samhain, Beltane/Lughnasadh) separate into crossing curves.
    if (line.date === 'Cross-Quarter Days') {
      return getCrossQuarterDeclinations()
        .filter(cq => isDayInRange(cq.day, dateRange))
        .flatMap(cq => renderDeclinationLine(cq.decl, style, `${line.id || line.date || idx}-${cq.name}`, { dayOfYear: toLocalCalendarDay(cq.day), year: cq.year }) || []);
    }

    // Handle Equinox: the fixed model draws one straight decl=0 line. With Declination Drift
    // on, it splits into the vernal and autumnal traces — each dated to the upcoming year —
    // which cross near solar noon. Each half-year range shows only the equinox it contains.
    if (line.date === 'Equinox') {
      if (!correctionDeclinationDrift) {
        return renderDeclinationLine(0, style, `${line.id || line.date || idx}`) || [];
      }
      const equinoxes = [solarLongitudeDate(0), solarLongitudeDate(180)]; // vernal, autumnal
      return equinoxes
        .filter(e => isDayInRange(e.dayOfYear, dateRange))
        .flatMap((e, i) => renderDeclinationLine(e.decl, style, `${line.id || line.date || idx}-eq${i}`, { dayOfYear: toLocalCalendarDay(e.dayOfYear), year: e.year }) || []);
    }

    // Handle regular declination lines
    const decl = getDeclinationForLine(line);
    if (decl === null) return [];

    const elements = renderDeclinationLine(decl, style, line.id || line.date || idx.toString(), getDateContextForLine(line) ?? undefined);
    return elements || [];
  });

  // Create noon date marks on declination lines if enabled
  log.group('Noon Date Marks');
  log.debug(`Noon date marks enabled: ${declinationNoonmarks}, scale: ${scale}, viewBoxScaleFactor: ${viewBoxScaleFactor}`);

  const declinationNoonmarkElements = declinationNoonmarks ? effectiveDeclinationLines.flatMap((line, idx) => {

    log.debug(`Processing declination line ${idx}: ${line.date}, active: ${line.active}`);

    if (!line.active) return [];
    if (!isDateStringInRange(line.date)) return [];

    const style = lineStyles.find(s => s.id === line.styleId || s.name === line.styleId);
    if (!style) {

      log.debug(`No style found for line ${line.date}, styleId: ${line.styleId}`);
      return [];
    }

    // Get the noon hour line style to determine circle diameter
    // Look for the 'Hour' interval style, or fall back to the default '0.5mm-black' style
    const noonHourInterval = hourlineIntervals.find(interval => interval.name === 'Hour');
    let noonHourStyle = null;

    if (noonHourInterval) {
      noonHourStyle = lineStyles.find(s => s.id === noonHourInterval.styleId || s.name === noonHourInterval.styleId);
    }

    // If no Hour interval or style found, use the default '0.5mm-black' style
    if (!noonHourStyle) {
      noonHourStyle = lineStyles.find(s => s.id === '0.5mm-black');
    }

    // Extract the raw mm value from the stroke width
    const strokeWidthStr = noonHourStyle?.width || '0.5mm';
    let strokeWidthMm = 0.5; // Default
    if (strokeWidthStr.endsWith('mm')) {
      strokeWidthMm = parseFloat(strokeWidthStr) || 0.5;
    }

    // Circle diameter should be 2x the width of the hour line stroke width
    // So radius = stroke width (in mm, same coordinate system as the circle position)
    // Make noonmarks 50% bigger
    const circleRadius = strokeWidthMm * 1.5;

    // Debug logging for declination noonmarks

    log.debug(`Declination noonmark processing: ${line.date}, active: ${line.active}, style: ${style?.color}`);





    // Handle 1st of the Month as a special case
    if (line.date === '1st of the Month') {
      const monthBoundaries = getMonthBoundaryDeclinations();

      log.debug(`Month boundaries for noonmarks:`, monthBoundaries.map(b => `${b.month} (decl ${b.decl.toFixed(2)}°)`));
      return monthBoundaries.flatMap((boundary, boundaryIdx) => {
        // Find single intersection point with noon analemma for this declination
        const intersectionPoint = findDeclinationAnalemmaIntersection(boundary.decl);
        if (!intersectionPoint) {

          log.debug(`No intersection found for month boundary ${boundary.month} (decl ${boundary.decl.toFixed(2)}°)`);
          return [];
        }


        log.debug(`Found intersection for ${boundary.month}: (${intersectionPoint.x.toFixed(2)}, ${intersectionPoint.y.toFixed(2)})`);
        log.debug(`Rendering circle for ${boundary.month} at (${(scale * intersectionPoint.x).toFixed(2)}, ${(scale * intersectionPoint.y).toFixed(2)}) with radius ${circleRadius}`);

        return [
          <circle
            key={`noonmark-${line.id || line.date || idx}-${boundary.month}-${boundaryIdx}`}
            cx={scale * intersectionPoint.x}
            cy={scale * intersectionPoint.y}
            r={circleRadius}
            fill={style.color || 'black'}
            stroke="none"
            vectorEffect="non-scaling-stroke"
          />
        ];
      });
    }

    // Handle 1st and 15th as a special case
    if (line.date === '1st and 15th') {
      const firstAndFifteenthDays = getFirstAndFifteenthDeclinations();

      log.debug(`1st and 15th days for noonmarks:`, firstAndFifteenthDays.map(d => `${d.month} ${d.dayOfMonth} (decl ${d.decl.toFixed(2)}°)`));
      return firstAndFifteenthDays.flatMap((day, dayIdx) => {
        // Find single intersection point with noon analemma for this declination
        const intersectionPoint = findDeclinationAnalemmaIntersection(day.decl);
        if (!intersectionPoint) {

          log.debug(`No intersection found for ${day.month} ${day.dayOfMonth} (decl ${day.decl.toFixed(2)}°)`);
          return [];
        }


        log.debug(`Found intersection for ${day.month} ${day.dayOfMonth}: (${intersectionPoint.x.toFixed(2)}, ${intersectionPoint.y.toFixed(2)})`);
        log.debug(`Rendering circle for ${day.month} ${day.dayOfMonth} at (${(scale * intersectionPoint.x).toFixed(2)}, ${(scale * intersectionPoint.y).toFixed(2)}) with radius ${circleRadius}`);

        return [
          <circle
            key={`noonmark-${line.id || line.date || idx}-${day.month}-${day.dayOfMonth}-${dayIdx}`}
            cx={scale * intersectionPoint.x}
            cy={scale * intersectionPoint.y}
            r={circleRadius}
            fill={style.color || 'black'}
            stroke="none"
            vectorEffect="non-scaling-stroke"
          />
        ];
      });
    }

    // Handle Cross-Quarter Days as a special case
    if (line.date === 'Cross-Quarter Days') {
      return getCrossQuarterDeclinations()
        .filter(cq => isDayInRange(cq.day, dateRange))
        .flatMap(cq => {
          const intersectionPoint = findDeclinationAnalemmaIntersection(cq.decl);
          if (!intersectionPoint) return [];
          return [
            <circle
              key={`noonmark-${line.id || line.date || idx}-${cq.name}`}
              cx={scale * intersectionPoint.x}
              cy={scale * intersectionPoint.y}
              r={circleRadius}
              fill={style.color || 'black'}
              stroke="none"
              vectorEffect="non-scaling-stroke"
            />
          ];
        });
    }

    // Handle regular declination lines
    const decl = getDeclinationForLine(line);
    if (decl === null) {

      log.debug(`No declination found for line: ${line.date}`);
      return [];
    }

    // Find single intersection point with noon analemma for this declination
    const intersectionPoint = findDeclinationAnalemmaIntersection(decl);
    if (!intersectionPoint) {

      log.debug(`No intersection found for declination ${decl.toFixed(2)}° (line: ${line.date})`);
      return [];
    }


    log.debug(`Found intersection for ${line.date} (decl ${decl.toFixed(2)}°): (${intersectionPoint.x.toFixed(2)}, ${intersectionPoint.y.toFixed(2)})`);
    log.debug(`Rendering circle at (${(scale * intersectionPoint.x).toFixed(2)}, ${(scale * intersectionPoint.y).toFixed(2)}) with radius ${circleRadius}`);

    return [
      <circle
        key={`noonmark-${line.id || line.date || idx}`}
        cx={scale * intersectionPoint.x}
        cy={scale * intersectionPoint.y}
        r={circleRadius}
        fill={style.color || 'black'}
        stroke="none"
        vectorEffect="non-scaling-stroke"
      />
    ];
  }) : [];

  // Dateline labels
  const declinationLabelElements: JSX.Element[] = [];
  if (showDatelineLabels && effectiveDeclinationLines.length > 0) {
    const lang = language || 'en';
    const labelFontSize = fontSizeMm / 3;
    const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
    const transformY = (gnomonPosition ?? 0) - (height / 2);
    const rightBound = width / 2 - borderMarginMm - transformX;
    const leftBound = -width / 2 + borderMarginMm - transformX;
    const topBound = -height / 2 + borderMarginMm - transformY;
    const bottomBound = height / 2 - borderMarginMm - transformY;
    const maxRadius = Math.sqrt(width * width + height * height);

    // For North-facing dials the outer group rotates 180°, so visual-right = content min-x.
    // For South-facing dials, visual-right = content max-x.
    const isNorthFacing = effectiveDialOrientation === 'North';

    // Fixed label column: 2 em-widths inside the visual right border (in content coordinates).
    // datelineLabelInsetMm adds extra inboard inset for the dual dial so the labels
    // clear the parent's card clip (see prop comment above).
    const labelMargin = 1.5 * labelFontSize + datelineLabelInsetMm;
    const labelColX = isNorthFacing ? leftBound + labelMargin : rightBound - labelMargin;

    function computeDeclinationLabelInfo(decl: number, targetX = labelColX): { y: number; angle: number } | null {
      const collectPts = (strictY: boolean) => {
        const pts: { x: number; y: number }[] = [];
        for (let h = startHour; h <= stopHour; h += 1 / 30) {
          const { altitude, coords } = calculateShadowAtTime(lat, decl, h, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction);
          if (altitude <= 0 && !showBelowHorizonDateLines) continue;
          if (!coords) continue;
          const x = scale * coords.x;
          const y = scale * coords.y;
          if (Math.sqrt(x * x + y * y) > maxRadius) continue;
          if (x < leftBound || x > rightBound) continue;
          if (strictY && (y < topBound || y > bottomBound)) continue;
          pts.push({ x, y });
        }
        return pts;
      };

      // First try with full bounds; if nothing found (e.g. extreme solstice) relax y-bounds.
      let pts = collectPts(true);
      if (pts.length === 0) pts = collectPts(false);
      if (pts.length === 0) return null;

      // Find the point whose x is closest to targetX.
      let closest = 0;
      let minDist = Math.abs(pts[0].x - targetX);
      for (let i = 1; i < pts.length; i++) {
        const d = Math.abs(pts[i].x - targetX);
        if (d < minDist) { minDist = d; closest = i; }
      }

      // Compute tangent angle at that point using neighbors.
      const prevIdx = Math.max(0, closest - 4);
      const nextIdx = Math.min(pts.length - 1, closest + 4);
      let angle = 0;
      if (prevIdx !== nextIdx) {
        const dx = pts[nextIdx].x - pts[prevIdx].x;
        const dy = pts[nextIdx].y - pts[prevIdx].y;
        angle = Math.atan2(dy, dx) * 180 / Math.PI;
      }
      // Normalize to [-90, 90] so text is never upside-down.
      while (angle > 90) angle -= 180;
      while (angle < -90) angle += 180;

      return { y: pts[closest].y, angle };
    }

    function formatDateLabel(date: Date): string {
      try {
        return date.toLocaleDateString(lang, { month: 'short', day: 'numeric' }).toUpperCase();
      } catch {
        return date.toLocaleDateString('en', { month: 'short', day: 'numeric' }).toUpperCase();
      }
    }

    function pushDatelineLabel(decl: number, labelText: string, key: string) {
      const info = computeDeclinationLabelInfo(decl);
      if (!info) return;
      const perpOffset = labelFontSize * 0.7;
      // For North dials the outer group adds 180°; subtract 180° so net visible rotation = dateline angle.
      const labelAngle = isNorthFacing ? info.angle - 180 : info.angle;
      // Normalize perpendicular distance: a fixed content-y offset gives perpOffset*cos(angle) visual distance.
      // Divide by cos(angle) so the actual perpendicular gap is constant regardless of dateline slope.
      const cosAngle = Math.max(Math.abs(Math.cos(info.angle * Math.PI / 180)), 0.15);
      const yOffset = perpOffset / cosAngle;
      // "Above the dateline" visually: outer rotate(180) inverts y for North dials,
      // so North needs content +y (larger → visually higher after flip); South needs content -y.
      const labelY = isNorthFacing ? info.y + yOffset : info.y - yOffset;
      // textAnchor="end" puts the last character at labelColX in the element frame.
      // For North (x-axis flipped): element "end" = visual-right edge → sits at the border.
      // Text extends in element -x direction = visual-left = into the dial, for both orientations.
      // Rotate around the label anchor itself so every label's right edge stays at labelColX.
      declinationLabelElements.push(
        <text
          key={key}
          x={labelColX}
          y={labelY}
          fontSize={labelFontSize}
          fill="black"
          textAnchor="end"
          alignmentBaseline="middle"
          transform={`rotate(${labelAngle} ${labelColX} ${labelY})`}
          style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
        >
          {labelText}
        </text>
      );
    }

    const useNoonmarkLabels = datelineLabelLocation === 'noonmark' && declinationNoonmarks;

    // Counter for alternating noon mark label sides (half-year only); resets each render pass.
    const noonmarkCounter = { value: 0 };

    function pushNoonmarkLabel(decl: number, ip: { x: number; y: number }, labelText: string, key: string) {
      const noonX = scale * ip.x;
      const info = computeDeclinationLabelInfo(decl, noonX);
      if (!info) return;
      const perpOffset = labelFontSize * 0.45;
      const labelAngle = isNorthFacing ? info.angle - 180 : info.angle;
      const cosAngle = Math.max(Math.abs(Math.cos(info.angle * Math.PI / 180)), 0.15);
      const yOffset = perpOffset / cosAngle;
      const labelY = isNorthFacing ? info.y + yOffset : info.y - yOffset;
      const rightSign = isNorthFacing ? -1 : 1;
      let outsideSign: number;
      if (dateRange !== 'FullYear') {
        outsideSign = noonmarkCounter.value % 2 === 0 ? -rightSign : rightSign;
        noonmarkCounter.value++;
      } else {
        // sign(ip.x) points away from figure-8 center for both lobes.
        outsideSign = ip.x >= 0 ? 1 : -1;
      }
      const sideGap = labelFontSize * 0.25;
      const lx = noonX + outsideSign * sideGap;
      const anchor = (isNorthFacing === (outsideSign > 0)) ? 'end' : 'start';
      declinationLabelElements.push(
        <text
          key={key}
          x={lx}
          y={labelY}
          fontSize={labelFontSize}
          fill="black"
          textAnchor={anchor}
          alignmentBaseline="middle"
          transform={`rotate(${labelAngle} ${lx} ${labelY})`}
          style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
        >
          {labelText}
        </text>
      );
    }

    function pushLabel(decl: number, ip: { x: number; y: number } | null, labelText: string, key: string) {
      if (useNoonmarkLabels && ip) {
        pushNoonmarkLabel(decl, ip, labelText, key);
      } else if (!useNoonmarkLabels) {
        pushDatelineLabel(decl, labelText, key);
      }
    }

    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    effectiveDeclinationLines.forEach((line, idx) => {
      if (!line.active) return;
      if (!isDateStringInRange(line.date)) return;

      if (line.date === '1st of the Month') {
        getMonthBoundaryDeclinations().forEach((boundary, boundaryIdx) => {
          const mi = monthNames.indexOf(boundary.month);
          if (mi < 0) return;
          const labelText = formatDateLabel(new Date(2000, mi, 1));
          const ip = useNoonmarkLabels ? findDeclinationAnalemmaIntersection(boundary.decl) : null;
          pushLabel(boundary.decl, ip, labelText, `dlabel-${idx}-${boundary.month}-${boundaryIdx}`);
        });
        return;
      }

      if (line.date === '1st and 15th') {
        getFirstAndFifteenthDeclinations().forEach((day, dayIdx) => {
          const mi = monthNames.indexOf(day.month);
          if (mi < 0) return;
          const labelText = formatDateLabel(new Date(2000, mi, day.dayOfMonth));
          const ip = useNoonmarkLabels ? findDeclinationAnalemmaIntersection(day.decl) : null;
          pushLabel(day.decl, ip, labelText, `dlabel-${idx}-${day.month}-${day.dayOfMonth}-${dayIdx}`);
        });
        return;
      }

      const decl = getDeclinationForLine(line);
      if (decl === null) return;

      if (line.date === 'Today') {
        const ip = useNoonmarkLabels ? findDeclinationAnalemmaIntersection(decl) : null;
        pushLabel(decl, ip, formatDateLabel(new Date()), `dlabel-${idx}-today`);
        return;
      }

      if (line.date === 'Summer Solstice' || line.date === 'Winter Solstice') return;

      let labelDate: Date;
      if (line.date === 'Equinox') {
        return; // Equinox/solstice dates vary year to year — no label
      } else {
        let parsed = new Date(line.date + ' 2000');
        if (isNaN(parsed.getTime())) {
          const m = /^(\w+)\s+(\d{1,2})$/.exec(line.date.trim());
          if (m) {
            const months2 = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
            const mi = months2.indexOf(m[1].slice(0, 3).toLowerCase());
            const d = parseInt(m[2], 10);
            if (mi >= 0) parsed = new Date(2000, mi, d);
          }
        }
        if (isNaN(parsed.getTime())) return;
        labelDate = parsed;
      }

      const ip = useNoonmarkLabels ? findDeclinationAnalemmaIntersection(decl) : null;
      pushLabel(decl, ip, formatDateLabel(labelDate), `dlabel-${idx}-${line.id}`);
    });
  }

  // Get border line style
  const borderLineStyle = lineStyles.find(s => s.id === borderStyle || s.name === borderStyle);





  // Create border based on dial shape and border style
  // Scale border coordinates to match viewBox scaling
  const scaledWidth = width * viewBoxScaleFactor;
  const scaledHeight = height * viewBoxScaleFactor;
  const scaledBorderMargin = borderMarginMm * viewBoxScaleFactor;
  const gnomonContentTransform = `translate(${(gnomonHorizontalPosition ?? width / 2) - width / 2}, ${(gnomonPosition ?? 0) - (height / 2)})${dialInclination === 0 && dialDeclination !== 0 ? ` rotate(${dialDeclination})` : ''}`;
  const gnomonCastsLocationShadow =
    gnomonType === 'popup' || gnomonType === 'popup-with-brace' || gnomonType === 'glued-popup-base';
  const showLocationShadow =
    locationShadowPreview &&
    !!locationShadowDateTime &&
    (allowLocationShadow ?? gnomonCastsLocationShadow);

  // Show border when borderStyle is not 'none'
  const showBorder = borderStyle !== 'none';

  const borderRect = showBorder ? (
    dialShape === 'Oval' ? (
      <ellipse
        cx={0}
        cy={0}
        rx={(scaledWidth - 2 * scaledBorderMargin) / 2}
        ry={(scaledHeight - 2 * scaledBorderMargin) / 2}
        stroke={borderLineStyle?.color || 'black'}
        fill="none"
        strokeWidth={getStrokeWidth(borderLineStyle?.width)}
        strokeDasharray={getStrokeDashProps(borderLineStyle).dasharray}
        strokeLinecap={getStrokeDashProps(borderLineStyle).linecap}
        vectorEffect="non-scaling-stroke"
      />
    ) : (
      <rect
        x={-scaledWidth / 2 + scaledBorderMargin}
        y={-scaledHeight / 2 + scaledBorderMargin}
        width={scaledWidth - 2 * scaledBorderMargin}
        height={scaledHeight - 2 * scaledBorderMargin}
        stroke={borderLineStyle?.color || 'black'}
        fill="none"
        strokeWidth={getStrokeWidth(borderLineStyle?.width)}
        strokeDasharray={getStrokeDashProps(borderLineStyle).dasharray}
        strokeLinecap={getStrokeDashProps(borderLineStyle).linecap}
        vectorEffect="non-scaling-stroke"
      />
    )
  ) : null;

  // Show clipping boundary when border is not visible (for debugging). Never in
  // embedded (group) mode — DualDialPreview draws its own single border, and a
  // per-half boundary would reintroduce the seam between the two dials.
  const clippingBoundary = (!showBorder && !renderAsGroup) ? (
    dialShape === 'Oval' ? (
      <ellipse
        cx={0}
        cy={0}
        rx={(scaledWidth - 2 * scaledBorderMargin) / 2}
        ry={(scaledHeight - 2 * scaledBorderMargin) / 2}
        stroke="#ccc"
        fill="none"
        strokeWidth={1}
        strokeDasharray="5,5"
        vectorEffect="non-scaling-stroke"
        opacity={0.5}
      />
    ) : (
      <rect
        x={-scaledWidth / 2 + scaledBorderMargin}
        y={-scaledHeight / 2 + scaledBorderMargin}
        width={scaledWidth - 2 * scaledBorderMargin}
        height={scaledHeight - 2 * scaledBorderMargin}
        stroke="#ccc"
        fill="none"
        strokeWidth={1}
        strokeDasharray="5,5"
        vectorEffect="non-scaling-stroke"
        opacity={0.5}
      />
    )
  ) : null;

  // Two registration dots: 0.5 mm above inner bottom border, centered, center-to-center = gnomon height (paper craft)
  const innerBottomY = scaledHeight / 2 - scaledBorderMargin;
  const gnomonHeightGuideDotY = innerBottomY - 0.5 * viewBoxScaleFactor;
  const gnomonHeightGuideHalfSpacing = (gnomonHeight / 2) * viewBoxScaleFactor;
  const gnomonHeightGuideDotR = 0.25 * viewBoxScaleFactor;
  const innerTopY = -(scaledHeight / 2 - scaledBorderMargin);
  const gnomonHeightGuideDots =
    gnomonHeight > 0 ? (
      <g aria-hidden="true" className="gnomon-height-guide-dots">
        <circle
          cx={-gnomonHeightGuideHalfSpacing}
          cy={gnomonHeightGuideDotY}
          r={gnomonHeightGuideDotR}
          fill="#111"
        />
        <circle
          cx={gnomonHeightGuideHalfSpacing}
          cy={gnomonHeightGuideDotY}
          r={gnomonHeightGuideDotR}
          fill="#111"
        />
        {gnomonType === 'glued-popup-base' && (
          <>
            {/* Center dot between the two bottom dots */}
            <circle
              cx={0}
              cy={gnomonHeightGuideDotY}
              r={gnomonHeightGuideDotR}
              fill="#111"
            />
            {/* Top border dot — symmetric with the bottom dots, just inside the inner top border */}
            <circle
              cx={0}
              cy={innerTopY + 0.5 * viewBoxScaleFactor}
              r={gnomonHeightGuideDotR}
              fill="#111"
            />
          </>
        )}
      </g>
    ) : null;

  // Site credit just inside the bottom-left border, at the date-line label size. Drawn
  // in the unrotated page frame so it stays bottom-left on North-facing dials. Skipped
  // in group mode — DualDialPreview draws one credit for the whole card.
  const creditFontSize = (fontSizeMm / 3) * viewBoxScaleFactor;
  const creditPad = creditFontSize * 0.6;
  const innerHalfW = scaledWidth / 2 - scaledBorderMargin;
  const innerHalfH = scaledHeight / 2 - scaledBorderMargin;
  // An oval has no corner: put the baseline at 75% of the half-height, where the
  // ellipse still leaves room on the left.
  const creditY = dialShape === 'Oval' ? innerHalfH * 0.75 : innerHalfH - creditPad;
  const creditX = dialShape === 'Oval'
    ? -innerHalfW * Math.sqrt(1 - 0.75 * 0.75) + creditPad
    : -innerHalfW + creditPad;
  const siteCredit = !renderAsGroup ? (
    <text
      x={creditX}
      y={creditY}
      fontSize={creditFontSize}
      fill="black"
      textAnchor="start"
      style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
    >
      PrecisionSundial.com
    </text>
  ) : null;

  // Latitude and longitude, numbers only, mirrored into the bottom-right corner in the
  // same type as the site credit. Same 2-decimal format as the {latitude}/{longitude}
  // text-block fields. Skipped in group mode — DualDialPreview draws it for the card.
  const creditLat = typeof originalLatitude === 'number' ? originalLatitude : lat;
  const coordsCredit = !renderAsGroup && typeof creditLat === 'number' && typeof lng === 'number' ? (
    <text
      x={-creditX}
      y={creditY}
      fontSize={creditFontSize}
      fill="black"
      textAnchor="end"
      style={{ pointerEvents: 'none', userSelect: 'none', fontFamily }}
    >
      {`${creditLat.toFixed(2)}, ${lng.toFixed(2)}`}
    </text>
  ) : null;

  // --- Text Block Logic ---
  let locationString = locationName || '';
  const displayLat = typeof originalLatitude === 'number' ? originalLatitude : lat;
  if (!locationString && typeof displayLat === 'number' && typeof lng === 'number') {
    // Fallback if no location name is provided
    locationString = 'Lat: ' + displayLat.toFixed(2) + ', Lon: ' + lng.toFixed(2);
  }
  const latStr = typeof displayLat === 'number' ? displayLat.toFixed(2) : '';
  const lngStr = typeof lng === 'number' ? lng.toFixed(2) : '';


  let textBlockLines: Array<Array<{ text: string; bold: boolean; italic: boolean; color?: string }>> = [];
  if (dialTextBlock) {
    // Create incline string when effective tilt is non-zero (including horizontal + tilt).
    // tiltAngle is already kept in sync by App.tsx for Cancer/Capricorn (declination-adjusted).
    const effectiveTiltAngle = inclineType === 'Polar' ? (originalLatitude || lat || 0) :
      inclineType === 'Vertical' ? 90 : Math.abs(tiltAngle);
    const inclineString = Math.abs(effectiveTiltAngle) >= 0.05 ? `incline: ${effectiveTiltAngle.toFixed(1)}°` : '';

    // Create decline string - show when declination is non-default for the hemisphere
    const defaultDecl = isGeoNorthern ? 'North' : 'South';
    const isNonDefaultDeclination = declinationType !== defaultDecl;
    const declineString =
      isNonDefaultDeclination && Math.abs(declinationDegrees) >= 0.05
        ? `decline: ${declinationDegrees.toFixed(1)}°`
        : '';

    // Check if "Today" declination line is active
    const todayLineActive = effectiveDeclinationLines.some(line => line.active && line.date === 'Today' && isDateStringInRange('Today'));

    // Get today's date in localized "Month Day" format
    const getTodayDateString = (): string => {
      const today = new Date();
      try {
        return today.toLocaleDateString(language, { month: 'long', day: 'numeric' });
      } catch {
        const months = ['January', 'February', 'March', 'April', 'May', 'June',
          'July', 'August', 'September', 'October', 'November', 'December'];
        return `${months[today.getMonth()]} ${today.getDate()}`;
      }
    };

    // Process text with placeholders, but handle {today} specially
    let processedText = dialTextBlock;
    
    // Remove {location} placeholder if location is "Custom Lat/Long", otherwise replace it
    if (locationString === 'Custom Lat/Long') {
      // Remove {location} and any surrounding formatting (like **{location}**)
      // Also handle cases with newlines before/after
      processedText = processedText
        .replace(/\*\*\{location\}\*\*/gi, '')  // Remove **{location}**
        .replace(/\*\{location\}\*/gi, '')      // Remove *{location}*
        .replace(/\{location\}/gi, '')          // Remove {location}
        .replace(/\n{3,}/g, '\n\n');            // Clean up multiple newlines
    } else {
      processedText = processedText.replace(/\{location\}/gi, locationString);
    }
    
    const dialLabels = DIAL_LABELS[language as Language] ?? DIAL_LABELS.en;
    processedText = processedText
      .replace(/\{latitude-label\}/gi, dialLabels.latitude)
      .replace(/\{longitude-label\}/gi, dialLabels.longitude)
      .replace(/\{latitude\}/gi, latStr)
      .replace(/\{longitude\}/gi, lngStr)
      .replace(/\{half-year\}/gi, dateRange === 'FullYear' ? '' : dateRange === 'SummerToFall' ? `${dialLabels.summer} - ${dialLabels.fall}` : `${dialLabels.winter} - ${dialLabels.spring}`)
      .replace(/\{gnomon\}/gi, `${(DIAL_LABELS[language as Language] ?? DIAL_LABELS.en).height}: ${gnomonHeight} mm`)
      .replace(/\{incline\}/gi, inclineString)
      .replace(/\{decline\}/gi, (inclineString && declineString) ? `, ${declineString}` : declineString);

    // Handle {today} placeholder specially - replace with red-colored text (bold **…** or italic *…*)
    if (todayLineActive) {
      const todayDate = getTodayDateString();
      processedText = processedText
        .replace(/\*\*\{today\}\*\*/gi, `**${todayDate}**`)
        .replace(/\*\{today\}\*/gi, `*${todayDate}*`)
        .replace(/\{today\}/gi, `**${todayDate}**`);
    } else {
      processedText = processedText
        .replace(/\*\*\{today\}\*\*/gi, '')
        .replace(/\*\{today\}\*/gi, '')
        .replace(/\{today\}/gi, '');
    }

    // Custom parsing function that handles color for {today} text
    const parseTextWithColor = (text: string): Array<{ text: string; bold: boolean; italic: boolean; color?: string }> => {
      const parts: Array<{ text: string; bold: boolean; italic: boolean; color?: string }> = [];
      let currentIndex = 0;

      while (currentIndex < text.length) {
        const boldStart = text.indexOf('**', currentIndex);
        const italicStart = text.indexOf('*', currentIndex);

        // Find the earliest marker, but prioritize bold markers
        let markerStart = -1;
        let markerType = '';
        let markerLength = 0;

        if (boldStart !== -1) {
          // Check if this is actually a bold marker (not part of an italic marker)
          const nextChar = text[boldStart + 2];
          if (nextChar !== '*') {
            markerStart = boldStart;
            markerType = 'bold';
            markerLength = 2;
          }
        }

        // If no bold marker found, look for italic marker
        if (markerStart === -1 && italicStart !== -1) {
          // Check if this is actually an italic marker (not part of a bold marker)
          const prevChar = text[italicStart - 1];
          const nextChar = text[italicStart + 1];
          if (prevChar !== '*' && nextChar !== '*') {
            markerStart = italicStart;
            markerType = 'italic';
            markerLength = 1;
          }
        }

        if (markerStart === -1) {
          // No more markers, add remaining text as normal
          parts.push({ text: text.slice(currentIndex), bold: false, italic: false });
          break;
        }

        // Add text before marker as normal
        if (markerStart > currentIndex) {
          parts.push({ text: text.slice(currentIndex, markerStart), bold: false, italic: false });
        }

        const markerEnd = text.indexOf(markerType === 'bold' ? '**' : '*', markerStart + markerLength);
        if (markerEnd === -1) {
          // No closing marker, treat as normal text
          parts.push({ text: text.slice(currentIndex), bold: false, italic: false });
          break;
        }

        const markedText = text.slice(markerStart + markerLength, markerEnd);

        // Check if this is the today date text (bold **…** or italic *…*, shown in red)
        // The {today} placeholder becomes **date** or *date*; match on the expanded date string
        const isTodayText = todayLineActive && markedText === getTodayDateString();

        // Add marked text
        const part = {
          text: markedText,
          bold: markerType === 'bold',
          italic: markerType === 'italic',
          color: isTodayText ? 'red' : undefined
        };
        parts.push(part);
        currentIndex = markerEnd + markerLength;
      }

      return parts;
    };

    // Filter out lines that become empty or contain only markup after replacement
    textBlockLines = processedText.split('\n')
      .filter(line => {
        const trimmed = line.trim();
        // Remove lines that are empty, contain only markup characters (*, **),
        // or are only a color prefix with no content (e.g. "[red]" when {today} is inactive)
        return trimmed !== '' && !trimmed.match(/^\*+$/) && !trimmed.match(/^\[[a-zA-Z]+\]\s*$/);
      })
      .map(line => {
        const colorMatch = line.match(/^\[([a-zA-Z]+)\]/);
        if (colorMatch) {
          const lineColor = colorMatch[1];
          const lineContent = line.slice(colorMatch[0].length);
          // Explicit prefix always overrides auto-red or any other auto-color
          return parseTextWithColor(lineContent).map(part => ({ ...part, color: lineColor }));
        }
        return parseTextWithColor(line);
      });



  }
  // Calculate y position for the text block based on dial orientation and incline
  const calculateTextBlockPosition = (): { x: number; y: number } => {
    // Use the same black circle positioning logic as the debug circles
    // Calculate solstice positions using the same method as debug circles
    function calculateSolsticePosition(declination: number) {
      // Solar noon (hour = 12)
      return calculateShadowAtTime(lat, declination, 12, gnomonHeight, effectiveDialInclination, dialDeclination, correctionRefraction).coords ?? { x: 0, y: 0 };
    }

    const summerSolsticeDeclination = 23.44;   // June 21st
    const winterSolsticeDeclination = -23.44;  // December 21st

    const summerCoords = calculateSolsticePosition(summerSolsticeDeclination);
    const winterCoords = calculateSolsticePosition(winterSolsticeDeclination);
    const grayCoords = calculateSolsticePosition(0); // Equinox

    // Calculate black circle position using the same logic as debug circles
    const greenCoords = { x: 0, y: 0 }; // Gnomon point

    // Determine which side of gray the green circle is on
    const greenToGrayDistance = grayCoords.y - greenCoords.y;
    const redToGrayDistance = grayCoords.y - summerCoords.y;
    const isGreenOnRedSide = Math.sign(greenToGrayDistance) === Math.sign(redToGrayDistance);

    let blackCoords;
    if (isGreenOnRedSide) {
      // Green is on red side of gray: place black circle 150% of the way from red to blue
      blackCoords = {
        x: summerCoords.x + 1.5 * (winterCoords.x - summerCoords.x),
        y: summerCoords.y + 1.5 * (winterCoords.y - summerCoords.y)
      };
    } else {
      // Green is on blue side of gray: place black circle 150% of the way from blue to red
      blackCoords = {
        x: winterCoords.x + 1.5 * (summerCoords.x - winterCoords.x),
        y: winterCoords.y + 1.5 * (summerCoords.y - winterCoords.y)
      };
    }

    return { x: blackCoords.x, y: blackCoords.y };
  };

  const { x: textBlockX, y: textBlockY } = calculateTextBlockPosition();

  // Calculate center of text block for rotation
  const lineCount = textBlockLines.length;
  const lineHeight = dialTextBlockFontSizeMm * 1.2;

  // The text block position is already the centroid, so we use it directly
  // Apply manual offsets if in manual position mode
  const adjustedTextBlockX = sundialNotesPositionMode === 'manual'
    ? textBlockX + sundialNotesOffsetHorizontal
    : textBlockX;
  // For North-oriented dials, the entire SVG group is rotated 180°, so we don't need to adjust coordinates
  // Apply manual offset if in manual position mode (positive offset moves down)
  const adjustedTextBlockY = sundialNotesPositionMode === 'manual'
    ? textBlockY + sundialNotesOffset
    : textBlockY;

  // Create a configuration hash to force re-render when styles change
  const configHash = JSON.stringify({
    hourlineIntervals: hourlineIntervals.map(h => ({ id: h.id, active: h.active, styleId: h.styleId })),
    declinationLines: declinationLines.map(d => ({ id: d.id, active: d.active, styleId: d.styleId })),
    lineStyles: lineStyles.map(s => ({ id: s.id, calculatedType: s.calculatedType }))
  });

  // Unique clip id per instance so two embedded dials don't share a clip path.
  const dialClipId = `dial-clip-${dialShape.toLowerCase()}${idSuffix ? `-${idSuffix}` : ''}`;

  // Labels must stay upright under the total content rotation: the North 180°
  // flip (applied by the main group) plus any extra rotation the parent applies
  // to this half. Counter-rotate each label about its own anchor by the negative
  // of that total. (rotate(-180) == rotate(180), so single-dial behavior is
  // unchanged when extraLabelRotationDeg is 0.)
  const northDeg = effectiveDialOrientation === 'North' ? 180 : 0;
  const labelCounterDeg = (((northDeg + extraLabelRotationDeg) % 360) + 360) % 360;
  const labelCounterRotate = (x: number, y: number): string | undefined =>
    labelCounterDeg !== 0 ? `rotate(${-labelCounterDeg} ${x} ${y})` : undefined;

  const svgChildren = (
    <>
      {/* Background rect scoped to page dimensions so it never bleeds outside the
          dial area. Skipped in group mode — the parent draws the page background. */}
      {!renderAsGroup && (
        <rect
          x={-scaledWidth / 2}
          y={-scaledHeight / 2}
          width={scaledWidth}
          height={scaledHeight}
          fill={showBackground ? backgroundColor : '#fff'}
        />
      )}
          {/* Define clipping paths for dial shapes. The clip is resolved in the
              user space of the main content group, which already applies
              scale(viewBoxScaleFactor), so it is given in unscaled mm — scaled
              units would double it on small pages (e.g. Postcard) and nothing
              would be clipped at the border. */}
          <defs>
            <clipPath id={dialClipId}>
              {dialShape === 'Oval' ? (
                <ellipse
                  cx={0}
                  cy={0}
                  rx={(width - 2 * borderMarginMm) / 2}
                  ry={(height - 2 * borderMarginMm) / 2}
                />
              ) : (
                <rect
                  x={-width / 2 + borderMarginMm}
                  y={-height / 2 + borderMarginMm}
                  width={width - 2 * borderMarginMm}
                  height={height - 2 * borderMarginMm}
                />
              )}
            </clipPath>
          </defs>
          {borderRect}
          {clippingBoundary}
          {gnomonHeightGuideDots}
          {siteCredit}
          {coordsCredit}
          {/* Main content group — North-facing dials rotate 180° so noon shadow points up */}
          <g
            transform={`${effectiveDialOrientation === 'North' ? 'rotate(180) ' : ''}scale(${viewBoxScaleFactor})`}
            clipPath={`url(#${dialClipId})`}
          >
            {/* Content positioned relative to gnomon.
                For horizontal dials (dialInclination=0), declining is a plate rotation: rotate by dialDeclination.
                For inclined dials, the 3D projection math already accounts for dialDeclination. */}
            <g transform={gnomonContentTransform}>
              {declinationLineElements}
              {hourlineElements.flat()}
              {noonComplementElements}
              {declinationNoonmarkElements}

              {/* Gnomon mark at (0,0) */}
              <GnomonSVG
                gnomonType={gnomonType}
                gnomonHeight={gnomonHeight}
                lat={lat}
                inclineType={inclineType}
                dialInclination={dialInclination}
                fontSize={fontSize}
                originalLatitude={originalLatitude}
                glueLabel={gnomonGlueLabel}
              />

              {/* Hour labels — counter-rotate to keep readable when main group is flipped */}
              {hourLabelElements.map((label, index) => {
                const { x, y } = label.props;
                return React.cloneElement(label, {
                  key: `label-${index}`,
                  transform: labelCounterRotate(x, y)
                });
              })}

              {/* Dateline labels — orientation already embedded in each element's transform */}
              {declinationLabelElements}

              {/* --- Dial Text Block --- */}

              {sundialNotesMode === 'textBlock' && textBlockLines.length > 0 && (
                <text
                  x={adjustedTextBlockX}
                  y={adjustedTextBlockY}
                  fontSize={dialTextBlockFontSizeMm}
                  fill="#222"
                  textAnchor="middle"
                  fontFamily={dialTextBlockFontFamily}
                  style={{ userSelect: 'none', pointerEvents: 'none' }}
                  transform={labelCounterRotate(adjustedTextBlockX, adjustedTextBlockY)}
                >
                  {textBlockLines.map((line, lineIndex) => (
                    <tspan
                      key={lineIndex}
                      x={adjustedTextBlockX}
                      dy={lineIndex === 0 ? -((lineCount - 1) * lineHeight) / 2 : dialTextBlockFontSizeMm * 1.2}
                    >
                      {line.map((part, partIndex) => {
                        return (
                          <tspan
                            key={partIndex}
                            fontWeight={part.bold ? 'bold' : 'normal'}
                            fontStyle={part.italic ? 'italic' : 'normal'}
                            fill={part.color || '#222'}
                          >
                            {part.text}
                          </tspan>
                        );
                      })}
                    </tspan>
                  ))}
                </text>
              )}

              {/* --- Seasons Guide --- */}

              {sundialNotesMode === 'seasonsGuide' && (() => {
                // Same dial geometry as the main dial, but tzMeridian = lng so clock noon
                // aligns with local solar noon (no longitude-correction tilt in the figure).
                const seasonsGuideScale = 0.55 * 0.8; // 80% of prior 55% scale
                const seasonsGuideAnalemmaBase = {
                  lat,
                  lng,
                  tzMeridian: lng,
                  styleHeight: gnomonHeight,
                  dialInclination,
                  dialDeclination,
                };
                const getSeasonsGuidePoints = (hour: number) =>
                  getAnalemmaPointsProjected({ ...seasonsGuideAnalemmaBase, hour });

                const seasonsNoonPoints = getSeasonsGuidePoints(12);

                // Calculate the bounding box of the original analemma for proper centering
                const calculateBoundingBox = (points: { x: number; y: number }[]) => {
                  if (points.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, centerX: 0, centerY: 0 };

                  const minX = Math.min(...points.map(p => p.x));
                  const maxX = Math.max(...points.map(p => p.x));
                  const minY = Math.min(...points.map(p => p.y));
                  const maxY = Math.max(...points.map(p => p.y));

                  return {
                    minX, maxX, minY, maxY,
                    centerX: (minX + maxX) / 2,
                    centerY: (minY + maxY) / 2
                  };
                };

                // Generate path data with simple boundary filtering to avoid clipping artifacts
                const generateSeasonsGuidePath = (points: { x: number; y: number }[]): string | null => {
                  if (points.length < 2) return null;

                  // Calculate bounding box for centering
                  const bbox = calculateBoundingBox(points);

                  const transformedPoints = points.map(p => ({
                    x: adjustedTextBlockX + (scale * seasonsGuideScale * (p.x - bbox.centerX)),
                    y: adjustedTextBlockY + (scale * seasonsGuideScale * (p.y - bbox.centerY))
                  }));

                  // Simple approach: filter out points that are far outside the visible area
                  // This avoids clipping artifacts while keeping the analemma shape intact
                  const transformX = (gnomonHorizontalPosition ?? width / 2) - (width / 2);
                  const transformY = (gnomonPosition ?? 0) - (height / 2);
                  const margin = Math.max(width, height) * 0.1; // 10% margin for safety
                  const left = -width / 2 - margin - transformX;
                  const top = -height / 2 - margin - transformY;
                  const right = width / 2 + margin - transformX;
                  const bottom = height / 2 + margin - transformY;

                  // Filter points that are reasonably within the extended bounds
                  const visiblePoints = transformedPoints.filter(p =>
                    p.x >= left && p.x <= right && p.y >= top && p.y <= bottom
                  );

                  if (visiblePoints.length < 2) return null;

                  // Generate simple path without clipping - let SVG handle overflow
                  const pathData = visiblePoints
                    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
                    .join(' ');

                  return pathData;
                };

                // Always show full-year replica for seasons guide, regardless of hourline date range
                const needsSplitting = false; // Force full-year display for seasons guide

                if (needsSplitting) {
                  let segments: [{ day: number; x: number; y: number }[], { day: number; x: number; y: number }[]];

                  if (dateRange === 'WinterToSpring') {
                    segments = splitWinterToSpring(seasonsNoonPoints);
                  } else {
                    segments = splitSummerToFall(seasonsNoonPoints);
                  }

                  const [seg1, seg2] = segments;

                  // Calculate equinox line for segmented case too
                  const calculateEquinoxLine = () => {
                    try {
                      // Spring equinox is around day 80 (March 21)
                      const equinoxDay = 80;

                      const equinoxNoonPoint = getSeasonsGuidePoints(12).find(p => Math.abs(p.day - equinoxDay) < 1);

                      if (!equinoxNoonPoint) return null;

                      // Calculate the equinox Y position in the replica coordinate system
                      const bbox = calculateBoundingBox(seasonsNoonPoints);
                      if (!bbox || isNaN(bbox.centerY)) return null;

                      const equinoxY = adjustedTextBlockY + (scale * seasonsGuideScale * (equinoxNoonPoint.y - bbox.centerY));
                      if (isNaN(equinoxY)) return null;

                      // Create horizontal line with 1-hour width
                      // 1 hour = ±30 minutes, so we need points at 11:30 and 12:30
                      const leftHourPoint = getSeasonsGuidePoints(11.5).find(p => Math.abs(p.day - equinoxDay) < 1);

                      const rightHourPoint = getSeasonsGuidePoints(12.5).find(p => Math.abs(p.day - equinoxDay) < 1);

                      if (!leftHourPoint || !rightHourPoint) return null;

                      // Transform the hour points to replica coordinate system
                      const leftX = adjustedTextBlockX + (scale * seasonsGuideScale * (leftHourPoint.x - bbox.centerX));
                      const rightX = adjustedTextBlockX + (scale * seasonsGuideScale * (rightHourPoint.x - bbox.centerX));

                      // Center the line horizontally over the replica analemma
                      const replicaCenterX = adjustedTextBlockX; // The replica is centered at the text block position
                      const halfWidth = Math.abs(rightX - leftX) / 2;
                      const centeredLeftX = replicaCenterX - halfWidth;
                      const centeredRightX = replicaCenterX + halfWidth;

                      if (isNaN(centeredLeftX) || isNaN(centeredRightX)) return null;

                      const result = {
                        x1: centeredLeftX,
                        y1: equinoxY,
                        x2: centeredRightX,
                        y2: equinoxY
                      };

                      log.debug('Equinox line calculated:', result);
                      return result;
                    } catch (error) {
                      log.error('Error calculating equinox line:', error);
                      return null;
                    }
                  };

                  const equinoxLine = calculateEquinoxLine();

                  return (
                    <>
                      {[seg1, seg2].map((segment, idx) => {
                        if (segment.length === 0) return null;
                        const sortedSegment = [...segment].sort((a, b) => a.day - b.day);

                        // Optimize for performance: if segment has too many points, reduce them
                        let optimizedSegment = sortedSegment;
                        if (optimizedSegment.length > 100) {
                          const step = Math.ceil(optimizedSegment.length / 50);
                          optimizedSegment = optimizedSegment.filter((_, index) => index % step === 0);
                        }

                        const pathData = generateSeasonsGuidePath(optimizedSegment);
                        if (!pathData) return null;

                        return (
                          <path
                            key={`seasons-guide-seg${idx}`}
                            d={pathData}
                            stroke="#2563eb"
                            fill="none"
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      })}
                      {equinoxLine && (
                        <line
                          x1={equinoxLine.x1}
                          y1={equinoxLine.y1}
                          x2={equinoxLine.x2}
                          y2={equinoxLine.y2}
                          stroke="#2563eb"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                    </>
                  );
                } else {
                  // Always use full-year data for seasons guide (no date range filtering)
                  if (seasonsNoonPoints.length === 0) return null;

                  // Always sort by day for smooth full-year loop
                  const optimizedPoints = [...seasonsNoonPoints].sort((a, b) => (a.day ?? 0) - (b.day ?? 0));

                  const pathData = generateSeasonsGuidePath(optimizedPoints);
                  if (!pathData) return null;

                  const finalPathData = pathData;

                  // Calculate equinox line position using the same logic as the main dial
                  const calculateEquinoxLine = () => {
                    try {
                      // Spring equinox is around day 80 (March 21)
                      const equinoxDay = 80;

                      // Get equinox position at noon — no longitude correction (tzMeridian = lng)
                      const equinoxNoonPoint = getSeasonsGuidePoints(12).find(p => Math.abs(p.day - equinoxDay) < 1);

                      if (!equinoxNoonPoint) return null;

                      // Calculate the equinox Y position in the replica coordinate system
                      const bbox = calculateBoundingBox(optimizedPoints);
                      if (!bbox || isNaN(bbox.centerY)) return null;

                      const equinoxY = adjustedTextBlockY + (scale * seasonsGuideScale * (equinoxNoonPoint.y - bbox.centerY));
                      if (isNaN(equinoxY)) return null;

                      // Create horizontal line with 1-hour width
                      // 1 hour = ±30 minutes, so we need points at 11:30 and 12:30
                      const leftHourPoint = getSeasonsGuidePoints(11.5).find(p => Math.abs(p.day - equinoxDay) < 1);

                      const rightHourPoint = getSeasonsGuidePoints(12.5).find(p => Math.abs(p.day - equinoxDay) < 1);

                      if (!leftHourPoint || !rightHourPoint) return null;

                      // Transform the hour points to replica coordinate system
                      const leftX = adjustedTextBlockX + (scale * seasonsGuideScale * (leftHourPoint.x - bbox.centerX));
                      const rightX = adjustedTextBlockX + (scale * seasonsGuideScale * (rightHourPoint.x - bbox.centerX));

                      // Center the line horizontally over the replica analemma
                      const replicaCenterX = adjustedTextBlockX; // The replica is centered at the text block position
                      const halfWidth = Math.abs(rightX - leftX) / 2;
                      const centeredLeftX = replicaCenterX - halfWidth;
                      const centeredRightX = replicaCenterX + halfWidth;

                      if (isNaN(centeredLeftX) || isNaN(centeredRightX)) return null;

                      const result = {
                        x1: centeredLeftX,
                        y1: equinoxY,
                        x2: centeredRightX,
                        y2: equinoxY
                      };

                      log.debug('Equinox line calculated:', result);
                      return result;
                    } catch (error) {
                      log.error('Error calculating equinox line:', error);
                      return null;
                    }
                  };

                  const equinoxLine = calculateEquinoxLine();

                  // Calculate quarter-year positions for seasonal labels
                  const getSeasonQuarterPoint = (dayOfYear: number) => {
                    const point = optimizedPoints.find(p => Math.abs(p.day - dayOfYear) < 5);
                    if (!point) return null;

                    const replicaBbox = calculateBoundingBox(optimizedPoints);
                    return {
                      x: adjustedTextBlockX + (scale * seasonsGuideScale * (point.x - replicaBbox.centerX)),
                      y: adjustedTextBlockY + (scale * seasonsGuideScale * (point.y - replicaBbox.centerY))
                    };
                  };

                  // Quarter-year days (middle of each season)
                  const summerQuarter = getSeasonQuarterPoint(135); // Mid-May (middle of spring-summer)
                  const fallQuarter = getSeasonQuarterPoint(227);   // Mid-August (middle of summer-fall)  
                  const winterQuarter = getSeasonQuarterPoint(318); // Mid-November (middle of fall-winter)
                  const springQuarter = getSeasonQuarterPoint(45);  // Mid-February (middle of winter-spring)

                  return (
                    <>
                      <path
                        d={finalPathData}
                        stroke="#2563eb"
                        fill="none"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                      {equinoxLine && (
                        <line
                          x1={equinoxLine.x1}
                          y1={equinoxLine.y1}
                          x2={equinoxLine.x2}
                          y2={equinoxLine.y2}
                          stroke="#2563eb"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      )}

                      {/* Seasonal Labels positioned relative to equinox line */}
                      {equinoxLine && (() => {
                        const sl = DIAL_LABELS[language as Language] ?? DIAL_LABELS.en;
                        return (
                        <>
                          {/* Spring - above equinox line, left of analemma */}
                          {summerQuarter && (
                            <text
                              x={summerQuarter.x - 10}
                              y={equinoxLine.y1 - 8}
                              textAnchor="middle"
                              dominantBaseline="bottom"
                              fontSize={dialTextBlockFontSize * 0.3528 * 0.8}
                              fontFamily={dialTextBlockFontFamily}
                              fill="#2563eb"
                              transform={labelCounterRotate(summerQuarter.x - 10, equinoxLine.y1 - 8)}
                            >
                              {sl.spring}
                            </text>
                          )}

                          {/* Summer - above equinox line, right of analemma */}
                          {fallQuarter && (
                            <text
                              x={fallQuarter.x + 12}
                              y={equinoxLine.y1 - 8}
                              textAnchor="middle"
                              dominantBaseline="bottom"
                              fontSize={dialTextBlockFontSize * 0.3528 * 0.8}
                              fontFamily={dialTextBlockFontFamily}
                              fill="#2563eb"
                              transform={labelCounterRotate(fallQuarter.x + 12, equinoxLine.y1 - 8)}
                            >
                              {sl.summer}
                            </text>
                          )}

                          {/* Fall - below equinox line, left of analemma */}
                          {winterQuarter && (
                            <text
                              x={winterQuarter.x - 9}
                              y={equinoxLine.y1 + 8}
                              textAnchor="middle"
                              dominantBaseline="top"
                              fontSize={dialTextBlockFontSize * 0.3528 * 0.8}
                              fontFamily={dialTextBlockFontFamily}
                              fill="#2563eb"
                              transform={labelCounterRotate(winterQuarter.x - 9, equinoxLine.y1 + 8)}
                            >
                              {sl.fall}
                            </text>
                          )}

                          {/* Winter - below equinox line, right of analemma */}
                          {springQuarter && (
                            <text
                              x={springQuarter.x + 10}
                              y={equinoxLine.y1 + 8}
                              textAnchor="middle"
                              dominantBaseline="top"
                              fontSize={dialTextBlockFontSize * 0.3528 * 0.8}
                              fontFamily={dialTextBlockFontFamily}
                              fill="#2563eb"
                              transform={labelCounterRotate(springQuarter.x + 10, equinoxLine.y1 + 8)}
                            >
                              {sl.winter}
                            </text>
                          )}
                        </>
                        );
                      })()}
                    </>
                  );
                }
              })()}

              {/* --- North Point --- */}

              {sundialNotesMode === 'northPoint' && (() => {
                // Generate noon analemma to calculate the replica height for scaling
                // Same projection as seasons guide for consistent replica height
                const noonPoints = getAnalemmaPointsProjected({
                  lat,
                  lng,
                  tzMeridian: lng,
                  hour: 12,
                  styleHeight: gnomonHeight,
                  dialInclination,
                  dialDeclination,
                });

                // Calculate the bounding box of the analemma
                const calculateBoundingBox = (points: { x: number; y: number }[]) => {
                  if (points.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, height: 0 };

                  const minX = Math.min(...points.map(p => p.x));
                  const maxX = Math.max(...points.map(p => p.x));
                  const minY = Math.min(...points.map(p => p.y));
                  const maxY = Math.max(...points.map(p => p.y));

                  return {
                    minX, maxX, minY, maxY,
                    height: maxY - minY
                  };
                };

                const bbox = calculateBoundingBox(noonPoints);

                // Calculate the replica analemma height (same scaling as seasons guide)
                const seasonsGuideScale = 0.55 * 0.8;
                const replicaAnalemmaHeight = bbox.height * scale * seasonsGuideScale;

                // Scale North Point SVG to 82.5% of replica analemma height (75% * 1.1 for 10% larger)
                const northPointScale = replicaAnalemmaHeight * 0.825;

                // North Point SVG viewBox is "0 0 920.07 1200", so original height is 1200
                const svgOriginalHeight = 1200;
                const scaleFactor = northPointScale / svgOriginalHeight;

                const rotationTransform = 'rotate(180 460.035 600)';

                return (
                  <g
                    transform={`translate(${adjustedTextBlockX}, ${adjustedTextBlockY}) scale(${scaleFactor}) translate(-460.035, -600) ${rotationTransform}`}
                  >
                    {/* North Point SVG content */}
                    <g>
                      <path
                        d="M920.07,600l-365.24-59.95,88.65-123.49-123.49,88.65-59.95-365.24-59.95,365.24-123.49-88.65,88.65,123.49L0,600l365.24,59.95-88.65,123.49,123.49-88.65,59.95,365.24,59.95-365.24,123.49,88.65-88.65-123.49,365.24-59.95ZM460.04,668.63c-37.83,0-68.6-30.8-68.6-68.63s30.77-68.63,68.6-68.63,68.6,30.8,68.6,68.63-30.77,68.63-68.6,68.63ZM460.04,280.44v228.18c-13.91,0-27.08,3.1-38.88,8.67l38.88-236.86ZM140.47,600h228.21c0,13.91,3.1,27.08,8.67,38.88l-236.89-38.88ZM460.04,919.56v-228.18c13.91,0,27.08-3.1,38.88-8.67l-38.88,236.86ZM542.71,561.12l236.89,38.88h-228.21c0-13.91-3.1-27.08-8.67-38.88Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M460.04,552.22c-7.28,0-14.16,1.62-20.34,4.55-16.21,7.62-27.42,24.12-27.42,43.23,0,7.28,1.62,14.16,4.52,20.34,7.62,16.21,24.12,27.45,43.23,27.45,7.28,0,14.16-1.62,20.34-4.55,16.21-7.62,27.42-24.12,27.42-43.23,0-7.28-1.62-14.16-4.52-20.34-7.62-16.21-24.12-27.45-43.23-27.45Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M523.03,313.01c111.53,24.46,199.53,112.46,223.99,223.99l45.44,7.46c-23.55-141.43-135.46-253.34-276.89-276.89l7.46,45.44Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M173.05,537.01c24.46-111.53,112.46-199.53,223.99-223.99l7.46-45.44c-141.43,23.55-253.34,135.46-276.89,276.89l45.44-7.46Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M397.04,886.99c-111.53-24.46-199.53-112.46-223.99-223.99l-45.44-7.46c23.55,141.43,135.46,253.34,276.89,276.89l-7.46-45.44Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M747.02,662.99c-24.46,111.53-112.46,199.53-223.99,223.99l-7.46,45.44c141.43-23.55,253.34-135.46,276.89-276.89l-45.44,7.46Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M502.22,95.1h-25.63l-41.37-71.94h-.59c.82,12.71,1.24,21.77,1.24,27.19v44.75h-18.02V0h25.43l41.3,71.23h.46c-.65-12.36-.98-21.1-.98-26.21V0h18.15v95.1Z"
                        fill="#2563eb"
                      />
                      <path
                        d="M491.03,1172.29c0,8.59-3.09,15.35-9.27,20.29-6.18,4.94-14.78,7.42-25.79,7.42-10.15,0-19.12-1.91-26.93-5.72v-18.73c6.42,2.86,11.85,4.88,16.29,6.05,4.44,1.17,8.51,1.76,12.2,1.76,4.42,0,7.82-.85,10.18-2.54,2.36-1.69,3.55-4.21,3.55-7.55,0-1.86-.52-3.52-1.56-4.98-1.04-1.45-2.57-2.85-4.59-4.2-2.02-1.34-6.13-3.49-12.33-6.44-5.81-2.73-10.17-5.36-13.07-7.87-2.91-2.51-5.23-5.44-6.96-8.78-1.73-3.34-2.6-7.24-2.6-11.71,0-8.41,2.85-15.03,8.55-19.84,5.7-4.81,13.58-7.22,23.64-7.22,4.94,0,9.66.59,14.15,1.76,4.49,1.17,9.18,2.82,14.08,4.94l-6.5,15.68c-5.07-2.08-9.27-3.53-12.59-4.36-3.32-.82-6.58-1.24-9.79-1.24-3.82,0-6.74.89-8.78,2.67-2.04,1.78-3.06,4.1-3.06,6.96,0,1.78.41,3.33,1.24,4.65.82,1.32,2.14,2.6,3.94,3.84,1.8,1.24,6.06,3.46,12.78,6.67,8.89,4.25,14.98,8.51,18.28,12.78,3.3,4.27,4.94,9.51,4.94,15.71Z"
                        fill="#2563eb"
                      />
                    </g>
                  </g>
                );
              })()}
            </g>
          </g>
          {showLocationShadow && (
            <g
              transform={`${effectiveDialOrientation === 'North' ? 'rotate(180) ' : ''}scale(${viewBoxScaleFactor})`}
            >
              <g transform={gnomonContentTransform}>
                <GnomonShadowSVG
                  gnomonHeight={gnomonHeight}
                  lat={lat}
                  lng={lng}
                  tzMeridian={tzMeridian}
                  useDST={useDST}
                  dialInclination={dialInclination}
                  dialDeclination={dialDeclination}
                  originalLatitude={originalLatitude}
                  shadowDateTime={locationShadowDateTime}
                  animating={locationShadowAnimating}
                  shadowUpdaters={shadowUpdaters}
                />
              </g>
            </g>
          )}
    </>
  );

  // Embedded mode: emit just the placed <g> so DualDialPreview can host two
  // dials inside one <svg> (preserving the single-SVG export contract).
  if (renderAsGroup) {
    return <g transform={placementTransform}>{svgChildren}</g>;
  }

  return (
    <div className="card" style={{ width: '100%', margin: 0 }}>
      <div className="card-header sundial-preview-header">
        <h3 className="card-title"><Sun color="#2563eb" size={20} style={{ marginRight: 6 }} /> Sundial Preview ({orientation}, {pageSize})</h3>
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
      <div className="sundial-preview-svg-host" style={{ width: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'visible' }}>
        <svg
          key={configHash}
          width="100%"
          height="100%"
          viewBox={`-${viewBoxWidth / 2} -${viewBoxHeight / 2} ${viewBoxWidth} ${viewBoxHeight}`}
          style={{ display: 'block', border: '1px solid #ccc', background: 'transparent', width: '100%', height: '100%', objectFit: 'contain' }}
          preserveAspectRatio="xMidYMid meet"
        >
          {svgChildren}
        </svg>
      </div>
    </div>
  );
});
export default SundialPreview;
