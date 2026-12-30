// src/App.tsx
//
// Precision Sundial - A web-based sundial design application
// Copyright (c) 2025 Sundial Generator
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the Creative Commons Attribution-NonCommercial-ShareAlike
// 4.0 International License as published by Creative Commons.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
// License for more details.
//
// You should have received a copy of the Creative Commons
// Attribution-NonCommercial-ShareAlike 4.0 International License
// along with this program. If not, see <https://creativecommons.org/licenses/by-nc-sa/4.0/>.

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Download, MapPin, StickyNote, MoveUpRight, Text, Calendar, Clock, PenLine, Map, Info, FlaskConical, X } from 'lucide-react';

import PageSettings, { type InclineType, type DeclinationType, type DialShape } from './components/PageSettings';
import LocationInputs from './components/LocationInputs';
import GnomonSettings from './components/GnomonSettings';
import DesignExport, { type DesignExportHandle } from './components/DesignExport';
import BasicPanel, { type BasicStyle } from './components/BasicPanel';
import ModeToggle, { type UiMode } from './components/ModeToggle';
import LanguagePicker from './components/LanguagePicker';
import { basicStrings } from './components/basicTranslations';
import SundialPreview from './components/SundialPreview';
import PerfOverlay from './components/PerfOverlay';
import { recordRenderDuration, perfOverlayEnabled } from './lib/animationPerf';
import GnomonNetSVG from './components/GnomonNetSVG';
import DualDialPreview from './components/DualDialPreview';
import { isTwoPagePopup, shouldAutoPreviewGnomonNet } from './types/sundial';
import { useLocationShadowTime } from './hooks/useLocationShadowTime';
import type { ShadowFrameUpdater } from './utils/gnomonShadowUtils';
import HourlineSettings from './components/HourlineSettings';
import { loadHourlineIntervals, type HourlineInterval, saveHourlineOverrides, BUILTIN_HOURLINE_INTERVALS } from './components/hourlineUtils';
import LineSettings from './components/LineSettings';
import { loadLineStyles, DEFAULT_LINE_STYLES } from './components/lineStyleUtils';
import type { LineStyle } from './components/LineSettings';
import DeclinationLineOptions from './components/DeclinationLineOptions';
import { loadDeclinationLines, saveDeclinationLines, BUILTIN_DECLINATION_LINES } from './components/declinationLineUtils';
import type { DeclinationLine } from './components/DeclinationLineOptions';
import { getDisplayTiltAngle, calculateAutoGnomonHeight, getWallDeclinationForPreset, getCancerInclineWithDeclination, getCapricornInclineWithDeclination } from './utils/sundialMath';
import { getAnalemmaPointsProjected } from './utils/sundialMath';
import type { CorrectionFlags } from './utils/sundialMath';
import AboutCard from './components/AboutCard';
// import VisitorMap from './components/VisitorMap';
import DialTextBlockSettings from './components/DialTextBlockSettings';
import PrintedDialsMap from './components/PrintedDialsMap';
import ComponentsOfCorrectionCard from './components/ComponentsOfCorrectionCard';
import WelcomeDialog, { clearWelcomeDismissed } from './components/WelcomeDialog';
import DevLogModal from './components/DevLogModal';
import AdminPanel from './components/AdminPanel';
import { shouldShowLog, shouldAutoShowLogOnLoad, clearLogPref } from './lib/devLog';
import { getAdminPinLimit, getTourShadowVisible, loadGlobalAdminSettings } from './lib/adminPrefs';
import type { SundialPrint } from './types/sundial';
import { log } from './utils/logger';
import { getControlsScrollerElement } from './utils/controlsScroller';
import { DEFAULT_PAGE_BACKGROUND_COLOR } from './utils/pageBackground';


const DEFAULT_DIAL_TEXTBLOCK = `**{location}**\n{latitude-label}: {latitude}, {longitude-label}: {longitude}\n{half-year}\n*{incline}{decline}*\n*{gnomon}*\n[red]**{today}**`;

// Pick the half-year (Summer - Fall vs Winter - Spring) that contains today.
// SummerToFall runs summer solstice -> winter solstice; WinterToSpring is the other half.
function currentHalfYear(latitude: number): 'SummerToFall' | 'WinterToSpring' {
  const isNorthern = latitude >= 0;
  const summerSolsticeDay = isNorthern ? 172 : 355;
  const winterSolsticeDay = isNorthern ? 355 : 172;
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  const day = Math.floor((now.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  const inSummerToFall = isNorthern
    ? day >= summerSolsticeDay && day <= winterSolsticeDay
    : day >= summerSolsticeDay || day <= winterSolsticeDay;
  return inSummerToFall ? 'SummerToFall' : 'WinterToSpring';
}

const UI_MODE_KEY = 'sundial-ui-mode';

// Brand-new visitors start in Basic. Anyone with existing sundial-* localStorage has used
// the full (Advanced) UI before, so they keep it until they choose otherwise.
function initialUiMode(): UiMode {
  try {
    const stored = localStorage.getItem(UI_MODE_KEY);
    if (stored === 'basic' || stored === 'advanced') return stored;
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith('sundial-')) return 'advanced';
    }
  } catch { /* storage unavailable — fall through */ }
  return 'basic';
}

type DateRange = 'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf';

// Whether a date line ("Today" or "Jul 4") is drawn on a dial of this range — the same
// half-year rule SundialPreview applies when it skips out-of-range date lines.
function isDateLineInRange(date: string, range: DateRange, latitude: number): boolean {
  if (range === 'FullYear' || range === 'DualHalf') return true;
  const when = date === 'Today' ? new Date() : new Date(`${date} 2000`);
  if (isNaN(when.getTime())) return true;
  const day = Math.floor((when.getTime() - new Date(when.getFullYear(), 0, 1).getTime()) / 86400000) + 1;
  const isNorthern = latitude >= 0;
  const summerSolsticeDay = isNorthern ? 172 : 355;
  const winterSolsticeDay = isNorthern ? 355 : 172;
  const inSummerToFall = isNorthern
    ? day >= summerSolsticeDay && day <= winterSolsticeDay
    : day >= summerSolsticeDay || day <= winterSolsticeDay;
  const onSolstice = day === summerSolsticeDay || day === winterSolsticeDay;
  return onSolstice || (range === 'SummerToFall') === inSummerToFall;
}

function basicStyleRange(style: BasicStyle, latitude: number): DateRange {
  if (style === 'full') return 'FullYear';
  const current = currentHalfYear(latitude);
  if (style === 'current') return current;
  return current === 'SummerToFall' ? 'WinterToSpring' : 'SummerToFall';
}

// Basic mode's date lines: solstices, equinox, 1st of the Month (instead of 1st & 15th).
// "Today" and the user's own dates are carried over from the current lines.
function basicDeclinationLines(prev: DeclinationLine[]): DeclinationLine[] {
  const today = prev.find(l => l.id === 'today');
  const custom = prev.filter(l => !l.fixed && l.id !== 'today' && l.id !== '');
  return [
    ...BUILTIN_DECLINATION_LINES.map(l => {
      if (l.id === 'today') return today ?? l;
      if (l.id === 'month-boundaries') return { ...l, active: true };
      if (l.id === 'first-and-fifteenth') return { ...l, active: false };
      return l;
    }),
    ...custom,
  ];
}

const DEFAULT_CORRECTION_FLAGS: CorrectionFlags = {
  latitude: true,
  longitude: true,
  equationOfTime: true,
  solarDeclination: true,
  // Declination Drift defaults ON for half-year dials, OFF for full year. The initial
  // date range (currentHalfYear) is always a half-year, so it starts ON here;
  // handleDateRangeChange keeps it in sync when the range changes.
  declinationDrift: true,
  // Anchor date-line declinations to this specific year (default). Uncheck to average over
  // the 4-year leap cycle for a dial that stays accurate across all four years.
  currentYearAnchoring: true,
  refraction: true,
  mysteryError: false,
};

const MOBILE_TABS = [
  { id: 'card-export',     icon: Download,    label: 'Export' },
  { id: 'card-location',   icon: MapPin,      label: 'Location' },
  { id: 'card-page',       icon: StickyNote,  label: 'Page' },
  { id: 'card-gnomon',     icon: MoveUpRight, label: 'Gnomon' },
  { id: 'card-decoration', icon: Text,        label: 'Decoration' },
  { id: 'card-datelines',  icon: Calendar,    label: 'Date Lines' },
  { id: 'card-hourlines',  icon: Clock,       label: 'Hour Lines' },
  { id: 'card-linestyles',   icon: PenLine,      label: 'Line Styles' },
  { id: 'card-corrections',  icon: FlaskConical, label: 'Components of Correction' },
  { id: 'card-map',          icon: Map,          label: 'Recent Prints & Exports. Click to view.' },
  { id: 'card-about',        icon: Info,         label: 'About' },
];

const MobileTabBar: React.FC = () => {
  const [activeTab, setActiveTab] = React.useState<string | null>(null);

  const handleTabClick = (id: string) => {
    setActiveTab(id);
    const el = document.getElementById(id);
    if (!el) return;
    const scroller = getControlsScrollerElement();
    if (scroller) {
      const top =
        el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo({ top, behavior: 'smooth' });
    } else {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="mobile-tab-bar">
      {MOBILE_TABS.map(({ id, icon: Icon, label }) => (
        <button
          key={id}
          type="button"
          className={`mobile-tab-btn${activeTab === id ? ' active' : ''}`}
          onClick={() => handleTabClick(id)}
          title={label}
          aria-label={label}
        >
          <Icon size={18} />
        </button>
      ))}
    </div>
  );
};

const App: React.FC = () => {
  const [latitude, setLatitude] = useState(40.5853);
  const [longitude, setLongitude] = useState(-105.0844);
  const [tzMeridian, setTzMeridian] = useState(-105); // Mountain Standard Time meridian (MST = UTC-7 = -105°)
  const [gnomonMode, setGnomonMode] = useState<'auto' | 'manual'>('auto');
  const [gnomonHeight, setGnomonHeight] = useState(10);
  const [gnomonType, setGnomonType] = useState<'crosshair' | 'popup' | 'popup-with-brace' | 'crosshair-with-north' | 'crosshair-with-height' | 'glued-popup-base' | 'dual-dial-popup'>('popup-with-brace');
  const [gnomonPreviewMode, setGnomonPreviewMode] = useState<'Dial' | 'Gnomon'>('Dial');
  // Bumped each time the greeting-card gnomon settles back to Dial; drives the
  // one-shot red arrow hint pointing at the Preview toggle.
  const [previewHintKey, setPreviewHintKey] = useState(0);
  const [locationShadowPreview, setLocationShadowPreview] = useState(true);
  const [locationShadowAnimation, setLocationShadowAnimation] = useState(true);
  const [locationShadowAnimationPaused, setLocationShadowAnimationPaused] = useState(false);
  const [locationShadowAnimationMode, setLocationShadowAnimationMode] = useState<'Day' | 'Hour'>('Day');
  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | '11x17' | '10x15cm Postcard' | 'Custom'>('Letter');
  const [customWidth, setCustomWidth] = useState<number>(8.5 * 25.4); // Store in mm
  const [customHeight, setCustomHeight] = useState<number>(11 * 25.4); // Store in mm
  const [customUnits, setCustomUnits] = useState<'in' | 'cm'>('in');
  const [previousPageSize, setPreviousPageSize] = useState<'A4' | 'Letter' | '11x17' | '10x15cm Postcard' | 'Custom'>('Letter');
  const isRestoringRef = useRef(false); // Flag to prevent auto-initialization during restore
  const [restoreCompleteTick, setRestoreCompleteTick] = useState(0);
  const [orientation, setOrientation] = useState<'Landscape' | 'Portrait'>('Landscape');
  const [inclineType, setInclineType] = useState<InclineType>('Horizontal');
  const [tiltAngle, setTiltAngle] = useState<number>(0);
  const [declinationType, setDeclinationType] = useState<DeclinationType>(latitude >= 0 ? 'South' : 'North');
  const [declinationDegrees, setDeclinationDegrees] = useState<number>(0);
  const [dialOrientation, setDialOrientation] = useState<'North' | 'South'>(latitude >= 0 ? 'North' : 'South');
  const prevHemisphereRef = useRef<'N' | 'S'>(latitude >= 0 ? 'N' : 'S');
  const controlsPanelRef = useRef<HTMLDivElement>(null);
  const floatingScrollRef = useRef<HTMLDivElement>(null);
  const [controlsScrolled, setControlsScrolled] = useState(false);

  useEffect(() => {
    const el = controlsPanelRef.current;
    if (!el) return;
    const onScroll = () => setControlsScrolled(el.scrollTop > 40);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);
  const [hourlineDateRange, setHourlineDateRange] = useState<'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf'>(() => currentHalfYear(latitude));
  const [lineStyles, setLineStyles] = useState<LineStyle[]>(() => {
    return loadLineStyles();
  });
  const [hourlineIntervals, setHourlineIntervals] = useState<HourlineInterval[]>(() => {
    return loadHourlineIntervals();
  });
  const [declinationLines, setDeclinationLines] = useState<DeclinationLine[]>(() => {
    return loadDeclinationLines();
  });
  const handleDateRangeChange = useCallback((range: 'FullYear' | 'SummerToFall' | 'WinterToSpring' | 'DualHalf') => {
    setHourlineDateRange(range);
    if (range === 'FullYear') {
      setShowFullYearOnNoon(false);
    }
    // Declination Drift default follows the dial type: ON for half-year dials (where the
    // equinox split and cross-quarter separation are most relevant), OFF for full year.
    setCorrectionFlags(f => ({ ...f, declinationDrift: range !== 'FullYear' }));
    setHourlineIntervals(prev => {
      const updated = prev.map(i => {
        if (i.id === 'half-hour') {
          return { ...i, styleId: 'hourline-2-2-day-dash' };
        }
        if (i.id === 'quarter-hour') {
          return { ...i, styleId: 'hourline-2-2-day-dash' };
        }
        if (i.id === '5-minute' || i.id === '2-minute') {
          return { ...i, active: false };
        }
        return i;
      });
      // Persist overrides of built-ins so refresh keeps the setting
      saveHourlineOverrides({
        'half-hour': { styleId: 'hourline-2-2-day-dash' },
        'quarter-hour': { styleId: 'hourline-2-2-day-dash' },
        '5-minute': { active: false },
        '2-minute': { active: false },
      });
      return updated;
    });
  }, []);

  // On first mount, apply the half-year interval styling to match the auto-selected
  // half-year default (mirrors selecting a half-year from the Date Range dropdown).
  const didInitHalfYearRef = useRef(false);
  useEffect(() => {
    if (didInitHalfYearRef.current) return;
    didInitHalfYearRef.current = true;
    if (isRestoringRef.current) return;
    if (hourlineDateRange === 'FullYear') return;
    handleDateRangeChange(hourlineDateRange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [startHour, setStartHour] = useState<number>(5);
  const [stopHour, setStopHour] = useState<number>(19);
  const [use24Hour, setUse24Hour] = useState<boolean>(false);
  const [labelWinterSide, setLabelWinterSide] = useState<boolean>(true);
  const [labelSummerSide, setLabelSummerSide] = useState<boolean>(true);
  const [labelOffset, setLabelOffset] = useState<number>(pageSize === '10x15cm Postcard' ? 1 : 1.5);
  const [fontFamily, setFontFamily] = useState<string>('sans-serif');
  const [fontSize, setFontSize] = useState<number>(pageSize === '10x15cm Postcard' ? 12 : 20);
  const [useDST, setUseDST] = useState<boolean>(true);
  const [declinationNoonmarks, setDeclinationNoonmarks] = useState<boolean>(true);
  const [showFullYearOnNoon, setShowFullYearOnNoon] = useState<boolean>(false);
  // Full-Year only: draw each analemma's two half-year branches in different line styles
  const [differentiateHalfYears, setDifferentiateHalfYears] = useState<boolean>(false);
  const [showBelowHorizonHourLines, setShowBelowHorizonHourLines] = useState<boolean>(true);
  const [showBelowHorizonDateLines, setShowBelowHorizonDateLines] = useState<boolean>(true);
  const [showDatelineLabels, setShowDatelineLabels] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('sundial-dateline-labels');
      return stored !== null ? stored === 'true' : true;
    } catch { return true; }
  });
  const [datelineLabelLocation, setDatelineLabelLocation] = useState<'edge' | 'noonmark'>(() => {
    try {
      const stored = localStorage.getItem('sundial-dateline-label-location');
      return stored === 'noonmark' ? 'noonmark' : 'edge';
    } catch { return 'edge'; }
  });
  const [syncBelowHorizon, setSyncBelowHorizon] = useState<boolean>(true);
  const [dialShape, setDialShape] = useState<DialShape>('Rectangle');
  const [borderStyle, setBorderStyle] = useState<string>('default-hairline');
  const [borderMargin, setBorderMargin] = useState<number>(pageSize === '10x15cm Postcard' ? 0.1 : 0.236); // in inches (6mm default)
  // Add state for gnomon position (vertical = mm from top, horizontal = mm from left; undefined = center)
  const [gnomonPosition, setGnomonPosition] = useState<number>(0);
  const [gnomonPositionMode, setGnomonPositionMode] = useState<'auto' | 'manual'>('auto');
  const [gnomonHorizontalPosition, setGnomonHorizontalPosition] = useState<number | undefined>(undefined);
  const [showBackground, setShowBackground] = useState<boolean>(true);
  const [backgroundColor, setBackgroundColor] = useState<string>(DEFAULT_PAGE_BACKGROUND_COLOR);
  const [dialTextBlock, setDialTextBlock] = useState<string>(DEFAULT_DIAL_TEXTBLOCK);
  const [dialTextBlockFontSize, setDialTextBlockFontSize] = useState<number>(pageSize === '10x15cm Postcard' ? 8 : 14);
  const [dialTextBlockFontFamily, setDialTextBlockFontFamily] = useState<string>(fontFamily);
  const [sundialNotesMode, setSundialNotesMode] = useState<string>('textBlock');
  const [sundialNotesPositionMode, setSundialNotesPositionMode] = useState<'auto' | 'manual'>('auto');
  const [sundialNotesOffset, setSundialNotesOffset] = useState<number>(0); // in mm
  const [sundialNotesOffsetHorizontal, setSundialNotesOffsetHorizontal] = useState<number>(0); // in mm
  const [locationName, setLocationName] = useState<string>('Fort Collins, CO USA');
  const [printedDialsMapRefreshTrigger, setPrintedDialsMapRefreshTrigger] = useState<number>(0);
  const [worldTourStartTrigger, setWorldTourStartTrigger] = useState(0);
  const [mapPinLimit, setMapPinLimit] = useState(() => getAdminPinLimit());
  const [showPerfOverlay, setShowPerfOverlay] = useState(() => perfOverlayEnabled());
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const shadowBeforeTourRef = useRef(true);
  const worldTourActiveRef = useRef(false);
  const locationShadowPreviewRef = useRef(locationShadowPreview);
  locationShadowPreviewRef.current = locationShadowPreview;

  // Load Admin prefs from the server so all visitors share the same tour/map defaults.
  useEffect(() => {
    let cancelled = false;
    void loadGlobalAdminSettings().then((s) => {
      if (cancelled) return;
      setMapPinLimit(s.pinLimit);
      setShowPerfOverlay(perfOverlayEnabled());
      setPrintedDialsMapRefreshTrigger((prev) => prev + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTourActiveChange = useCallback((active: boolean) => {
    worldTourActiveRef.current = active;
    if (active) {
      shadowBeforeTourRef.current = locationShadowPreviewRef.current;
      setLocationShadowPreview(getTourShadowVisible());
    } else {
      setLocationShadowPreview(shadowBeforeTourRef.current);
    }
  }, []);

  const handleOpenWorldTour = useCallback(() => {
    setWorldTourStartTrigger((value) => value + 1);
    requestAnimationFrame(() => {
      document.getElementById('card-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  const [language, setLanguage] = useState<string>(
    () => (typeof window !== 'undefined' ? localStorage.getItem('sundial-welcome-language') : null) || 'en'
  );
  // Saved like the welcome dialog's picker, so the choice sticks across visits.
  const handleLanguageChange = useCallback((v: string) => {
    setLanguage(v);
    try { localStorage.setItem('sundial-welcome-language', v); } catch { /* ignore */ }
  }, []);
  const [correctionFlags, setCorrectionFlags] = useState<CorrectionFlags>(DEFAULT_CORRECTION_FLAGS);

  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [showFloatingControls, setShowFloatingControls] = useState(true);
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const floatingDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Distance between the two dual-dial gnomon feet (reported by DualDialPreview).
  // The page-2 cube net is sized so the assembled base's diagonal equals it, i.e.
  // each cube face's width = separation / √2.
  const [dualGnomonSeparation, setDualGnomonSeparation] = useState(0);
  const dualCubeSideMm = dualGnomonSeparation / Math.SQRT2;

  // Toggle the preview into/out of browser fullscreen. Shared by SundialPreview
  // and DualDialPreview.
  const handleTogglePreviewFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => {
        setIsPreviewFullscreen(true);
        setShowFloatingControls(true);
        setFloatingPos(null);
      }).catch(() => {
        // Fallback: CSS-only fullscreen if browser blocks the API
        setIsPreviewFullscreen(true);
        setShowFloatingControls(true);
        setFloatingPos(null);
      });
    } else {
      document.exitFullscreen().then(() => {
        setIsPreviewFullscreen(false);
        setShowFloatingControls(true);
        setFloatingPos(null);
      });
    }
  }, []);

  // Sync React state with browser fullscreen changes (e.g. user presses Escape)
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsPreviewFullscreen(false);
        setShowFloatingControls(true);
        setFloatingPos(null);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleFloatingDragStart = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const panel = (e.currentTarget as HTMLDivElement).parentElement!;
    const rect = panel.getBoundingClientRect();
    floatingDragRef.current = { startX: e.clientX, startY: e.clientY, origX: rect.left, origY: rect.top };

    const onMove = (ev: MouseEvent) => {
      if (!floatingDragRef.current) return;
      const { startX, startY, origX, origY } = floatingDragRef.current;
      setFloatingPos({ x: origX + ev.clientX - startX, y: origY + ev.clientY - startY });
    };
    const onUp = () => {
      floatingDragRef.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, []);

  const [showDevLog, setShowDevLog] = useState(() => {
    if (!import.meta.env.DEV) return shouldAutoShowLogOnLoad();
    const resetFlag = sessionStorage.getItem('sundial-show-devlog-after-reset');
    if (resetFlag) {
      sessionStorage.removeItem('sundial-show-devlog-after-reset');
      return shouldShowLog();
    }
    return false;
  });

  // Page size map (mm)
  const pageSizeMap = useMemo(() => ({
    Letter: { width: 8.5 * 25.4, height: 11 * 25.4 },
    A4: { width: 210, height: 297 },
    '11x17': { width: 11 * 25.4, height: 17 * 25.4 },
    '10x15cm Postcard': { width: 100, height: 150 },
  }), []);

  useEffect(() => {
    // Ensure selected style is valid
    // Ensure all hourline intervals have valid styles
    const updated = hourlineIntervals.map(interval => ({
      ...interval,
      styleId: lineStyles.some(s => s.id === interval.styleId || s.name === interval.styleId)
        ? interval.styleId
        : 'default-hairline'
    }));
    if (JSON.stringify(updated) !== JSON.stringify(hourlineIntervals)) {
      setHourlineIntervals(updated);
    }
  }, [lineStyles, hourlineIntervals]);

  // Update dial orientation when crossing equator (hemisphere change) to match hemisphere default
  useEffect(() => {
    const currentHemisphere: 'N' | 'S' = latitude >= 0 ? 'N' : 'S';
    const prevHemisphere = prevHemisphereRef.current;
    if (currentHemisphere !== prevHemisphere) {
      // Hemisphere changed - update dial orientation to match new hemisphere default
      const defaultOrientation = latitude >= 0 ? 'North' : 'South';
      setDialOrientation(defaultOrientation);
      // Note: prevHemisphereRef will be updated by the declination useEffect below
    }
  }, [latitude]); // Only depend on latitude, not dialOrientation to avoid loops

  // Update tilt angle when incline type changes (not when latitude changes).
  // Cancer and Capricorn are handled by a separate effect that also tracks dialDeclination.
  useEffect(() => {
    if (inclineType === 'Horizontal') {
      setTiltAngle(0);
    } else if (inclineType !== 'Manual' && inclineType !== 'Cancer' && inclineType !== 'Capricorn') {
      const newAngle = getDisplayTiltAngle(inclineType, latitude, tiltAngle);
      setTiltAngle(newAngle);
    }
  }, [inclineType]);

  // Keep wall declination at the hemisphere default for Polar only.
  // Cancer and Capricorn now support arbitrary wall declination and re-adjust tilt automatically.
  useEffect(() => {
    if (inclineType !== 'Polar') return;
    const defaultDecl: DeclinationType = latitude >= 0 ? 'South' : 'North';
    setDeclinationType(defaultDecl);
    setDeclinationDegrees(getWallDeclinationForPreset(defaultDecl, 0, latitude));
  }, [inclineType, latitude]);

  // Update declination degrees when declination type preset changes
  useEffect(() => {
    if (declinationType !== 'Manual') {
      setDeclinationDegrees(getWallDeclinationForPreset(declinationType, declinationDegrees, latitude));
    }
  }, [declinationType]);

  // When latitude crosses the equator reset declination to the new hemisphere's poleward default
  useEffect(() => {
    const currentHemisphere: 'N' | 'S' = latitude >= 0 ? 'N' : 'S';
    if (currentHemisphere !== prevHemisphereRef.current) {
      prevHemisphereRef.current = currentHemisphere;
      const defaultDeclinationType = latitude >= 0 ? 'South' : 'North';
      setDeclinationType(defaultDeclinationType);
      setDeclinationDegrees(0);
    }
  }, [latitude]);

  // After reset: scroll left pane to top. Remove flag only after delayed scroll so LineSettings can skip focus-on-mount.
  useEffect(() => {
    try {
      if (!sessionStorage.getItem('sundial-scroll-panel-to-top')) return;
      const panel =
        getControlsScrollerElement() ?? controlsPanelRef.current ?? document.querySelector<HTMLElement>('.controls-panel');
      const scroll = () => panel?.scrollTo(0, 0);
      scroll();
      const t = setTimeout(() => {
        scroll();
        sessionStorage.removeItem('sundial-scroll-panel-to-top');
      }, 150);
      return () => clearTimeout(t);
    } catch (_) {}
  }, []);

  // Dial declination: rotation from poleward direction, degrees (+West / −East)
  const dialDeclination = useMemo(() =>
    getWallDeclinationForPreset(declinationType, declinationDegrees, latitude),
    [declinationType, declinationDegrees, latitude]
  );

  // When Cancer or Capricorn is active, recompute tiltAngle to keep the gnomon on the solstice
  // line as latitude or wall declination changes.
  useEffect(() => {
    if (inclineType === 'Cancer') {
      setTiltAngle(getCancerInclineWithDeclination(latitude, dialDeclination));
    } else if (inclineType === 'Capricorn') {
      setTiltAngle(getCapricornInclineWithDeclination(latitude, dialDeclination));
    }
  }, [inclineType, latitude, dialDeclination]);

  // Debug: log declinationLines before filtering
  React.useEffect(() => {
    log.debug('App declinationLines state:', declinationLines);
  }, [declinationLines]);

  // Update font sizes and offset when page size changes
  // Skip during restore to avoid overwriting restored values
  React.useEffect(() => {
    if (isRestoringRef.current) return;
    if (pageSize === '10x15cm Postcard') {
      setFontSize(12);
      setLabelOffset(1);
      setDialTextBlockFontSize(8);
      setBorderMargin(0.1);
    } else {
      setFontSize(20);
      setLabelOffset(1.5);
      setDialTextBlockFontSize(14);
      setBorderMargin(0.236); // 6mm in inches
    }
  }, [pageSize]);

  // Track previous page size
  useEffect(() => {
    if (pageSize !== 'Custom') {
      setPreviousPageSize(pageSize);
    }
  }, [pageSize]);

  // Initialize custom size values when switching to Custom
  // Skip this if we're in the middle of a restore operation
  useEffect(() => {
    if (pageSize === 'Custom' && !isRestoringRef.current) {
      // Set initial values based on the previous page size
      const currentPageSize = pageSizeMap[previousPageSize as keyof typeof pageSizeMap] || pageSizeMap.Letter;
      const widthInInches = currentPageSize.width / 25.4;
      const heightInInches = currentPageSize.height / 25.4;

      setCustomWidth(Math.round(widthInInches * 25.4 * 10) / 10); // Convert to mm and round to 1 decimal place
      setCustomHeight(Math.round(heightInInches * 25.4 * 10) / 10); // Convert to mm and round to 1 decimal place
      setCustomUnits('in');
    }
  }, [pageSize, previousPageSize, pageSizeMap]);

  // Calculate custom page size in mm
  const customPageSize = useMemo(() => {
    if (pageSize !== 'Custom') return null;
    return {
      width: customWidth,
      height: customHeight,
    };
  }, [pageSize, customWidth, customHeight]);

  let { width: pageWidth, height: pageHeight } = customPageSize || (pageSize !== 'Custom' ? pageSizeMap[pageSize as keyof typeof pageSizeMap] : pageSizeMap.Letter);
  if (orientation === 'Landscape') {
    [pageWidth, pageHeight] = [pageHeight, pageWidth];
  }

  // When the greeting-card popup gnomon is selected, briefly flash the Gnomon
  // preview and settle back to Dial so the user notices the Preview toggle.
  // Switching to any other gnomon just resets to Dial.
  useEffect(() => {
    if (!isTwoPagePopup(gnomonType)) {
      setGnomonPreviewMode('Dial');
      return;
    }
    if (!shouldAutoPreviewGnomonNet(gnomonType, worldTourActiveRef.current)) {
      setGnomonPreviewMode('Dial');
      return;
    }
    setGnomonPreviewMode('Gnomon');
    const t = setTimeout(() => {
      setGnomonPreviewMode('Dial');
      setPreviewHintKey((k) => k + 1);
    }, 700);
    return () => clearTimeout(t);
  }, [gnomonType]);

  useEffect(() => {
    try { localStorage.setItem('sundial-dateline-labels', String(showDatelineLabels)); } catch { /* ignore */ }
  }, [showDatelineLabels]);
  useEffect(() => {
    try { localStorage.setItem('sundial-dateline-label-location', datelineLabelLocation); } catch { /* ignore */ }
  }, [datelineLabelLocation]);

  // Dial inclination: tilt from horizontal in degrees (0 = flat, 90 = vertical).
  // Cancer and Capricorn use the declination-aware formula so the gnomon stays on the solstice line.
  const dialInclination = useMemo(() => {
    if (isTwoPagePopup(gnomonType)) return 0;
    if (inclineType === 'Cancer') return getCancerInclineWithDeclination(latitude, dialDeclination);
    if (inclineType === 'Capricorn') return getCapricornInclineWithDeclination(latitude, dialDeclination);
    return getDisplayTiltAngle(inclineType, latitude, tiltAngle);
  }, [gnomonType, inclineType, latitude, tiltAngle, dialDeclination]);

  const autoGnomonHeight = useCallback((pageHeight: number): number => {
    return calculateAutoGnomonHeight(latitude, longitude, tzMeridian, pageHeight, dialInclination, dialDeclination);
  }, [latitude, longitude, tzMeridian, dialInclination, dialDeclination]);

  const effectiveGnomonHeight = useMemo(() => {
    if (gnomonMode !== 'auto') return gnomonHeight;
    // Dual-Dial Pop-up: each dial is a native horizontal dial on a half page
    // whose (pre-rotation) height is pageWidth/2, so size the gnomon to the half.
    const basis = gnomonType === 'dual-dial-popup' ? pageWidth / 2 : pageHeight;
    // Gnomon heights are always whole millimetres.
    return Math.round(autoGnomonHeight(basis));
  }, [gnomonMode, gnomonType, pageWidth, pageHeight, gnomonHeight, autoGnomonHeight]);

  // Auto vertical gnomon position (noon analemma centered on the page). Computed
  // synchronously so the preview is correctly centered on the very first render;
  // GnomonSettings pushes the same value via onChange, but relying on that alone
  // made the dial visibly jump on load. Mirrors calculateAutoGnomonPosition there.
  const autoGnomonVerticalPosition = useMemo(() => {
    const noonPoints = getAnalemmaPointsProjected({
      lat: latitude,
      lng: longitude,
      tzMeridian,
      hour: 12,
      styleHeight: effectiveGnomonHeight,
      dialInclination,
      dialDeclination,
    });
    if (!noonPoints.length) return Math.round(pageHeight * 0.2);
    const yVals = noonPoints.map(p => p.y);
    const centerY = (Math.min(...yVals) + Math.max(...yVals)) / 2;
    return Math.round(pageHeight / 2 - centerY);
  }, [latitude, longitude, tzMeridian, effectiveGnomonHeight, dialInclination, dialDeclination, pageHeight]);

  // When in auto position mode, use the synchronously-computed position for rendering
  // instead of the state value that GnomonSettings updates after mount.
  const effectiveGnomonPosition = gnomonPositionMode === 'auto' ? autoGnomonVerticalPosition : gnomonPosition;

  const activeHourlineIntervals = useMemo(() =>
    hourlineIntervals.filter(i => i.active),
    [hourlineIntervals]
  );

  const normalizedDeclinationLines = useMemo(() =>
    (() => {
      const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const normalizeMonthShort = (rawToken: string): string | null => {
        const token = String(rawToken).trim();
        if (token.length < 3) return null;
        const key = token.slice(0, 3).toLowerCase();
        if (!months.includes(key)) return null;
        return key.charAt(0).toUpperCase() + key.slice(1); // e.g. "jul" -> "Jul"
      };

      const parseRange = (s: string): { type: 'range'; monthShort: string; startDay: number; endDay: number } | null => {
        const str = String(s || '').trim();
        // Accept "July 1-5" and "Jul 1 - 5"
        const rangeRe = /^([A-Za-z]+)\s+(\d{1,2})\s*-\s*(\d{1,2})$/;
        const mRange = rangeRe.exec(str);
        if (!mRange) return null;
        const monthShort = normalizeMonthShort(mRange[1]);
        if (!monthShort) return null;
        const startDay = parseInt(mRange[2], 10);
        const endDay = parseInt(mRange[3], 10);
        if (startDay < 1 || startDay > 31) return null;
        if (endDay < 1 || endDay > 31) return null;
        if (endDay < startDay) return null;
        return { type: 'range', monthShort, startDay, endDay };
      };

      const expanded: DeclinationLine[] = [];

      declinationLines.forEach((l) => {
        const id = l.id || `user-${Date.now()}-${Math.random()}`;
        const styleId = l.styleId || 'default-hairline';

        if (!l.active || !l.date) return;

        const parsed = parseRange(l.date);
        if (parsed) {
          // Expand into one line per day (inclusive)
          const baseId = id || `user-${Date.now()}-${Math.random()}`;
          for (let d = parsed.startDay; d <= parsed.endDay; d++) {
            expanded.push({
              ...l,
              id: `${baseId}-${d}`,
              styleId,
              date: `${parsed.monthShort} ${d}`,
            });
          }
          return;
        }

        expanded.push({
          ...l,
          id,
          styleId,
        });
      });

      return expanded.filter(l => l.active && l.date && l.styleId);
    })(),
    [declinationLines]
  );
  // Registry of imperative shadow updaters. During animation the hook's frame loop calls each
  // registered updater to rewrite the shadow paths directly, so the dial isn't re-rendered per
  // frame. A stable ref → safe to thread through the memoized previewConfig.
  const shadowUpdatersRef = useRef<Set<ShadowFrameUpdater>>(new Set());
  // Ref to the date/time label input, so the animation loop can write it imperatively (no
  // per-frame React state → no re-render while the shadow sweeps).
  const shadowLabelRef = useRef<HTMLInputElement | null>(null);
  const locationShadowTime = useLocationShadowTime(
    locationShadowPreview,
    locationShadowAnimation,
    locationShadowAnimationPaused,
    locationShadowAnimationMode,
    tzMeridian,
    useDST,
    latitude,
    longitude,
    startHour,
    stopHour,
    shadowUpdatersRef,
    shadowLabelRef,
  );

  const previewConfig = useMemo(() => ({
    lat: latitude,
    lng: longitude,
    tzMeridian,
    scale: 1,
    gnomonHeight: effectiveGnomonHeight,
    gnomonType,
    startHour,
    stopHour,
    use24Hour,
    orientation,
    pageSize,
    customWidth,
    customHeight,
    dateRange: hourlineDateRange,
    hourlineIntervals: activeHourlineIntervals,
    declinationLines: normalizedDeclinationLines,
    lineStyles,
    labelWinterSide,
    labelSummerSide,
    labelOffset,
    fontFamily,
    fontSize,
    useDST,
    dialShape,
    borderStyle,
    borderMargin,
    gnomonPosition: effectiveGnomonPosition,
    gnomonHorizontalPosition,
    showBackground,
    backgroundColor,
    dialTextBlock,
    dialTextBlockFontSize,
    dialTextBlockFontFamily,
    sundialNotesMode,
    sundialNotesPositionMode,
    sundialNotesOffset,
    sundialNotesOffsetHorizontal,
    locationName,
    inclineType,
    tiltAngle,
    declinationType,
    declinationDegrees,
    declinationNoonmarks,
    showFullYearOnNoon,
    differentiateHalfYears,
    originalLatitude: latitude,
    dialInclination,
    dialDeclination,
    dialOrientation,
    showBelowHorizonHourLines,
    showBelowHorizonDateLines,
    showDatelineLabels,
    datelineLabelLocation,
    language,
    correctionFlags,
    locationShadowPreview,
    locationShadowDateTime: locationShadowTime.dateTime,
    // Actively sweeping → animate the shadow imperatively (dial not re-rendered per frame).
    locationShadowAnimating: locationShadowPreview && locationShadowAnimation && !locationShadowAnimationPaused,
    shadowUpdaters: shadowUpdatersRef,
  }), [
    latitude,
    longitude,
    tzMeridian,
    effectiveGnomonHeight,
    gnomonType,
    startHour,
    stopHour,
    use24Hour,
    orientation,
    pageSize,
    customWidth,
    customHeight,
    hourlineDateRange,
    lineStyles,
    labelWinterSide,
    labelSummerSide,
    labelOffset,
    fontFamily,
    fontSize,
    useDST,
    dialShape,
    borderStyle,
    borderMargin,
    effectiveGnomonPosition,
    gnomonHorizontalPosition,
    showBackground,
    backgroundColor,
    dialTextBlock,
    dialTextBlockFontSize,
    dialTextBlockFontFamily,
    sundialNotesMode,
    sundialNotesPositionMode,
    sundialNotesOffset,
    sundialNotesOffsetHorizontal,
    locationName,
    inclineType,
    tiltAngle,
    declinationType,
    declinationDegrees,
    declinationNoonmarks,
    showFullYearOnNoon,
    differentiateHalfYears,
    activeHourlineIntervals,
    normalizedDeclinationLines,
    dialInclination,
    dialDeclination,
    dialOrientation,
    showBelowHorizonHourLines,
    showBelowHorizonDateLines,
    showDatelineLabels,
    datelineLabelLocation,
    language,
    correctionFlags,
    locationShadowPreview,
    locationShadowTime.dateTime,
    locationShadowAnimation,
    locationShadowAnimationPaused,
  ]);

  // Callback to restore dial configuration from saved config
  const handleRestoreDial = useCallback((config: any) => {
    // Set restore flag to prevent auto-initialization
    isRestoringRef.current = true;

    // Location
    if (config.latitude !== undefined) setLatitude(config.latitude);
    if (config.longitude !== undefined) setLongitude(config.longitude);
    if (config.tzMeridian !== undefined) setTzMeridian(config.tzMeridian);
    if (config.locationName !== undefined) setLocationName(config.locationName);

    // Gnomon — restore mode/height deterministically so a prior dial's manual
    // gnomon height never bleeds through when this config omits the field (e.g.
    // World Tour records saved before gnomonMode was captured).
    setGnomonMode(config.gnomonMode !== undefined ? config.gnomonMode : 'auto');
    setGnomonHeight(config.gnomonHeight !== undefined ? config.gnomonHeight : 10);
    if (config.gnomonType !== undefined) setGnomonType(config.gnomonType);
    if (config.gnomonPosition !== undefined) setGnomonPosition(config.gnomonPosition);
    if (config.gnomonPositionMode !== undefined) setGnomonPositionMode(config.gnomonPositionMode);
    if (config.gnomonHorizontalPosition !== undefined) setGnomonHorizontalPosition(config.gnomonHorizontalPosition);

    // Page - restore custom dimensions FIRST, then pageSize
    // This prevents the auto-initialization useEffect from overwriting restored values
    if (config.customWidth !== undefined) setCustomWidth(config.customWidth);
    if (config.customHeight !== undefined) setCustomHeight(config.customHeight);
    if (config.customUnits !== undefined) setCustomUnits(config.customUnits);

    // Now set pageSize (this will trigger the useEffect, but our flag prevents overwriting)
    if (config.pageSize !== undefined) {
      setPageSize(config.pageSize);
    }

    // Clear restore flag after a short delay to allow state updates to complete
    setTimeout(() => {
      isRestoringRef.current = false;
      setRestoreCompleteTick((t) => t + 1);
    }, 100);
    if (config.orientation !== undefined) setOrientation(config.orientation);
    if (config.inclineType !== undefined) setInclineType(config.inclineType);
    if (config.tiltAngle !== undefined) setTiltAngle(config.tiltAngle);
    // Restore declination; fall back to hemisphere default if not saved
    const restoreLatitude = config.latitude !== undefined ? config.latitude : latitude;
    const defaultDeclinationType = restoreLatitude >= 0 ? 'South' : 'North';
    if (config.declinationType !== undefined) {
      setDeclinationType(config.declinationType);
    } else {
      setDeclinationType(defaultDeclinationType);
    }
    if (config.declinationDegrees !== undefined) {
      setDeclinationDegrees(config.declinationDegrees);
    } else {
      setDeclinationDegrees(0);
    }
    if (config.dialShape !== undefined) setDialShape(config.dialShape);
    if (config.borderStyle !== undefined) setBorderStyle(config.borderStyle);
    if (config.borderMargin !== undefined) setBorderMargin(config.borderMargin);

    // Hour lines
    if (config.hourlineDateRange !== undefined) {
      handleDateRangeChange(config.hourlineDateRange);
    }
    if (config.hourlineIntervals !== undefined && Array.isArray(config.hourlineIntervals)) {
      setHourlineIntervals(config.hourlineIntervals);
    }
    if (config.startHour !== undefined) setStartHour(config.startHour);
    if (config.stopHour !== undefined) setStopHour(config.stopHour);
    if (config.use24Hour !== undefined) setUse24Hour(config.use24Hour);
    if (config.labelWinterSide !== undefined) setLabelWinterSide(config.labelWinterSide);
    if (config.labelSummerSide !== undefined) setLabelSummerSide(config.labelSummerSide);
    if (config.labelOffset !== undefined) setLabelOffset(config.labelOffset);
    if (config.fontFamily !== undefined) setFontFamily(config.fontFamily);
    if (config.fontSize !== undefined) setFontSize(config.fontSize);
    if (config.useDST !== undefined) setUseDST(config.useDST);
    if (config.declinationNoonmarks !== undefined) setDeclinationNoonmarks(config.declinationNoonmarks);
    if (config.showFullYearOnNoon !== undefined) setShowFullYearOnNoon(config.showFullYearOnNoon);
    if (config.differentiateHalfYears !== undefined) setDifferentiateHalfYears(config.differentiateHalfYears);
    if (config.showBelowHorizonHourLines !== undefined) setShowBelowHorizonHourLines(config.showBelowHorizonHourLines);
    if (config.showBelowHorizonDateLines !== undefined) setShowBelowHorizonDateLines(config.showBelowHorizonDateLines);
    if (config.syncBelowHorizon !== undefined) setSyncBelowHorizon(config.syncBelowHorizon);

    // Lines - restore these carefully to maintain references
    if (config.lineStyles !== undefined && Array.isArray(config.lineStyles)) {
      setLineStyles(config.lineStyles);
    }
    if (config.declinationLines !== undefined && Array.isArray(config.declinationLines)) {
      setDeclinationLines(config.declinationLines);
    }

    // Background/Text — restore deterministically so a prior dial's background
    // never bleeds through when this config omits the field (e.g. World Tour).
    setShowBackground(config.showBackground !== undefined ? config.showBackground : true);
    setBackgroundColor(config.backgroundColor !== undefined ? config.backgroundColor : DEFAULT_PAGE_BACKGROUND_COLOR);
    if (config.dialTextBlock !== undefined) setDialTextBlock(config.dialTextBlock);
    if (config.dialTextBlockFontSize !== undefined) setDialTextBlockFontSize(config.dialTextBlockFontSize);
    if (config.dialTextBlockFontFamily !== undefined) setDialTextBlockFontFamily(config.dialTextBlockFontFamily);
    if (config.sundialNotesMode !== undefined) setSundialNotesMode(config.sundialNotesMode);
    if (config.sundialNotesPositionMode !== undefined) setSundialNotesPositionMode(config.sundialNotesPositionMode);
    if (config.sundialNotesOffset !== undefined) setSundialNotesOffset(config.sundialNotesOffset);
    if (config.sundialNotesOffsetHorizontal !== undefined) setSundialNotesOffsetHorizontal(config.sundialNotesOffsetHorizontal);
    if (config.dialOrientation !== undefined) setDialOrientation(config.dialOrientation);
  }, [handleDateRangeChange]);

  // Callback to restore settings from a printed dial record
  const handlePinClick = useCallback((print: SundialPrint) => {
    // If a full config snapshot was stored, do a complete restore and return early
    if (print.config_json) {
      try {
        const fullConfig = JSON.parse(print.config_json);
        handleRestoreDial(fullConfig);
        return;
      } catch {
        // Fall through to partial restore if JSON is malformed
      }
    }

    // Partial restore for legacy records without config_json.
    // These records carry no styling, so reset appearance state to defaults first —
    // otherwise a prior stop's settings (background, quarter-hour lines, line styles)
    // bleed through onto every following legacy dial during the World Tour.
    setShowBackground(true);
    setBackgroundColor(DEFAULT_PAGE_BACKGROUND_COLOR);
    setHourlineIntervals(loadHourlineIntervals());
    setLineStyles(loadLineStyles());
    setDeclinationLines(loadDeclinationLines());
    // Legacy records carry no gnomon-height data, so reset to auto. Otherwise a
    // prior stop's manual gnomon height bleeds onto every following legacy dial.
    setGnomonMode('auto');
    setGnomonHeight(10);
    // Reset the dial text block too, or a prior dial's custom caption
    // (e.g. an event name) bleeds onto this one. The default template
    // already contains {location}, so the prepend below becomes a no-op.
    setDialTextBlock(DEFAULT_DIAL_TEXTBLOCK);
    setLatitude(print.latitude);
    setLongitude(print.longitude);
    // Estimate timezone standard meridian from longitude (nearest 15° = 1 hour)
    setTzMeridian(Math.round(print.longitude / 15) * 15);
    setTiltAngle(print.inclination);
    setInclineType('Manual');
    setDeclinationType('Manual'); // Required so declinationDegrees is used, not a preset
    setGnomonType(print.gnomon_type as typeof gnomonType);
    setSundialNotesMode(print.notes_type);
    setHourlineDateRange(print.date_range as typeof hourlineDateRange);
    setDeclinationDegrees(print.declination);

    if (print.location) {
      setLocationName(print.location);
      setDialTextBlock(prev => {
        if (!prev.includes('{location}')) {
          return `**{location}**\n${prev}`;
        }
        return prev;
      });
    }
    if (print.today_line_active !== undefined) {
      setDeclinationLines(prev => prev.map(line =>
        line.id === 'today' ? { ...line, active: !!print.today_line_active } : line
      ));
    }
  }, [handleRestoreDial]);

  // Callback to trigger map refresh after logging
  const handleLogComplete = useCallback(() => {
    // Increment refresh trigger to cause map to refresh
    setPrintedDialsMapRefreshTrigger(prev => prev + 1);
  }, []);

  const handleResetDefaults = useCallback(() => {
    if (confirm('This will reset all your custom settings (line styles, declination lines, etc.) to defaults. Are you sure?')) {
      const keysToRemove = [
        'sundial-line-styles',
        'sundial-declination-lines',
        'sundial-hourline-intervals',
        'sundial-hourline-overrides',
        'sundial-dateline-labels', // default (true) turns date-line labels back on
      ];
      keysToRemove.forEach(key => localStorage.removeItem(key));
      clearWelcomeDismissed();
      clearLogPref();
      getControlsScrollerElement()?.scrollTo(0, 0);
      try {
        sessionStorage.setItem('sundial-scroll-panel-to-top', '1');
        sessionStorage.setItem('sundial-show-welcome-after-reset', '1');
        sessionStorage.setItem('sundial-show-devlog-after-reset', '1');
      } catch (_) {}
      window.location.hash = '';
      window.location.reload();
    }
  }, []);

  const handleSetTodayLineActive = useCallback((active: boolean) => {
    setDeclinationLines(prev => prev.map(line =>
      line.id === 'today' ? { ...line, active } : line
    ));
  }, []);

  // ── Basic / Advanced mode ────────────────────────────────────────────────
  const [uiMode, setUiMode] = useState<UiMode>(initialUiMode);
  const [basicStyle, setBasicStyle] = useState<BasicStyle>('current');
  const [openMapSignal, setOpenMapSignal] = useState(0);
  const [selectLocationRequest, setSelectLocationRequest] = useState<{ name: string; n: number } | null>(null);
  const designExportRef = useRef<DesignExportHandle>(null);

  useEffect(() => {
    try { localStorage.setItem(UI_MODE_KEY, uiMode); } catch { /* ignore */ }
  }, [uiMode]);

  // Reset the dial (in memory only — Advanced's saved customizations are untouched) to the
  // simple popup-with-brace dial that Basic mode's steps describe.
  const applyBasicPreset = useCallback((style: BasicStyle) => {
    const southDefault = latitude >= 0;
    setGnomonType('popup-with-brace');
    setGnomonMode('auto');
    setGnomonPositionMode('auto');
    setGnomonHorizontalPosition(undefined);
    setInclineType('Horizontal');
    setTiltAngle(0);
    setDeclinationType(southDefault ? 'South' : 'North');
    setDeclinationDegrees(0);
    setDialOrientation(southDefault ? 'North' : 'South');
    setOrientation('Landscape');
    setPageSize(prev => (prev === 'Letter' || prev === 'A4' || prev === '10x15cm Postcard' ? prev : 'Letter'));
    setDialShape('Rectangle');
    setBorderStyle('default-hairline');
    setBorderMargin(0.236);
    setShowBackground(true);
    setBackgroundColor(DEFAULT_PAGE_BACKGROUND_COLOR);
    setStartHour(5);
    setStopHour(19);
    setUse24Hour(false);
    setLabelWinterSide(true);
    setLabelSummerSide(true);
    setLabelOffset(1.5);
    setFontFamily('sans-serif');
    setFontSize(20);
    setDeclinationNoonmarks(true);
    setShowFullYearOnNoon(false);
    setDifferentiateHalfYears(false);
    setShowBelowHorizonHourLines(true);
    setShowBelowHorizonDateLines(true);
    setSyncBelowHorizon(true);
    setSundialNotesMode('northPoint');
    setCorrectionFlags(DEFAULT_CORRECTION_FLAGS);
    setLineStyles(DEFAULT_LINE_STYLES);
    setHourlineIntervals(BUILTIN_HOURLINE_INTERVALS);
    setDeclinationLines(basicDeclinationLines);
    // Applies the half-year hour-line dash styling and the drift flag on top of the builtins.
    handleDateRangeChange(basicStyleRange(style, latitude));
  }, [latitude, handleDateRangeChange]);

  const isAtBasicPreset = useCallback(() => {
    const builtinActive = Object.fromEntries(BUILTIN_HOURLINE_INTERVALS.map(i => [i.id, i.active]));
    const lineActive = (id: string) => declinationLines.find(l => l.id === id)?.active;
    return gnomonType === 'popup-with-brace'
      && inclineType === 'Horizontal'
      && declinationType === (latitude >= 0 ? 'South' : 'North')
      && Math.abs(declinationDegrees) < 1e-6
      && orientation === 'Landscape'
      && (pageSize === 'Letter' || pageSize === 'A4' || pageSize === '10x15cm Postcard')
      && dialShape === 'Rectangle'
      && borderStyle === 'default-hairline'
      && showBackground && backgroundColor === DEFAULT_PAGE_BACKGROUND_COLOR
      && startHour === 5 && stopHour === 19 && !use24Hour
      && sundialNotesMode === 'northPoint'
      && hourlineDateRange === basicStyleRange(basicStyle, latitude)
      && JSON.stringify(lineStyles) === JSON.stringify(DEFAULT_LINE_STYLES)
      && hourlineIntervals.every(i => !i.fixed || i.active === builtinActive[i.id])
      && lineActive('month-boundaries') === true
      && lineActive('first-and-fifteenth') === false
      && lineActive('summer-solstice') === true
      && lineActive('equinox') === true
      && lineActive('winter-solstice') === true
      && lineActive('cross-quarter-days') === false;
  }, [gnomonType, inclineType, declinationType, declinationDegrees, orientation, pageSize, dialShape, borderStyle,
    showBackground, backgroundColor, startHour, stopHour, use24Hour, sundialNotesMode, hourlineDateRange,
    basicStyle, latitude, lineStyles, hourlineIntervals, declinationLines]);

  const handleUiModeChange = useCallback((mode: UiMode) => {
    if (mode === 'basic' && !isAtBasicPreset()) {
      if (!confirm('Basic mode prints a simple pop-up dial. Switching will reset your Advanced settings for this dial (gnomon, lines, decoration…). Continue?')) return;
      applyBasicPreset(basicStyle);
    }
    setUiMode(mode);
    getControlsScrollerElement()?.scrollTo(0, 0);
    // Leaflet maps mounted while hidden need a resize to lay out their tiles.
    if (mode === 'advanced') requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }, [isAtBasicPreset, applyBasicPreset, basicStyle]);

  // Loading straight into Basic: start from the preset once.
  const didInitBasicRef = useRef(false);
  useEffect(() => {
    if (didInitBasicRef.current) return;
    didInitBasicRef.current = true;
    if (uiMode === 'basic') applyBasicPreset(basicStyle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the Basic style's date range in step with the hemisphere (current/other half-year).
  useEffect(() => {
    if (uiMode !== 'basic') return;
    const range = basicStyleRange(basicStyle, latitude);
    if (range !== hourlineDateRange) handleDateRangeChange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiMode, basicStyle, latitude]);

  const basicCustomDates = useMemo(
    () => declinationLines.filter(l => !l.fixed && l.id && l.id !== 'today').map(l => ({
      id: l.id,
      date: l.date,
      outOfRange: !isDateLineInRange(l.date, hourlineDateRange, latitude),
    })),
    [declinationLines, hourlineDateRange, latitude]
  );
  const handleBasicAddDate = useCallback((monthDay: string) => {
    setDeclinationLines(prev => {
      const updated = [...prev.filter(l => l.id !== ''), {
        active: true, date: monthDay, styleId: 'red-dashed-hairline', fixed: false, id: `basic-${Date.now()}`,
      }];
      saveDeclinationLines(updated);
      return updated;
    });
  }, []);
  const handleBasicRemoveDate = useCallback((id: string) => {
    setDeclinationLines(prev => {
      const updated = prev.filter(l => l.id !== id);
      saveDeclinationLines(updated);
      return updated;
    });
  }, []);
  const handleBasicTodayChange = useCallback((active: boolean) => {
    setDeclinationLines(prev => {
      const updated = prev.map(l => (l.id === 'today' ? { ...l, active } : l));
      saveDeclinationLines(updated);
      return updated;
    });
  }, []);
  const currentHalf = currentHalfYear(latitude);
  const otherHalf = currentHalf === 'SummerToFall' ? 'WinterToSpring' : 'SummerToFall';

  const [highLatVerticalNudgeOpen, setHighLatVerticalNudgeOpen] = useState(false);
  const suppressHighLatVerticalNudgeRef = useRef(false);
  // Vertical chosen through the high-latitude suggestion (not by hand) is tied to that location.
  const verticalFromNudgeRef = useRef(false);
  useEffect(() => {
    if (inclineType !== 'Vertical') verticalFromNudgeRef.current = false;
  }, [inclineType]);

  // A new location (moved ≥ 1°, so typing digits doesn't count) starts back at Horizontal if
  // Vertical only came from the suggestion, and re-arms the suggestion for the new spot.
  // Declared before the nudge effect so the re-arm is seen in the same commit.
  const locationAnchorRef = useRef({ lat: latitude, lng: longitude });
  useEffect(() => {
    const anchor = locationAnchorRef.current;
    if (Math.abs(latitude - anchor.lat) < 1 && Math.abs(longitude - anchor.lng) < 1) return;
    locationAnchorRef.current = { lat: latitude, lng: longitude };
    if (isRestoringRef.current) return;
    suppressHighLatVerticalNudgeRef.current = false;
    if (verticalFromNudgeRef.current) {
      verticalFromNudgeRef.current = false;
      setInclineType('Horizontal');
      setGnomonPositionMode('auto');
    }
  }, [latitude, longitude]);

  const highLatFlatHorizontalEligible =
    Math.abs(latitude) >= 55 &&
    inclineType === 'Horizontal' &&
    Math.abs(tiltAngle) < 0.05;

  useEffect(() => {
    if (!highLatFlatHorizontalEligible) {
      suppressHighLatVerticalNudgeRef.current = false;
      setHighLatVerticalNudgeOpen(false);
      return;
    }
    if (isRestoringRef.current) return;
    if (!suppressHighLatVerticalNudgeRef.current) {
      setHighLatVerticalNudgeOpen(true);
    }
  }, [highLatFlatHorizontalEligible, latitude, inclineType, tiltAngle, restoreCompleteTick]);

  const confirmHighLatVertical = useCallback(() => {
    setInclineType('Vertical');
    setGnomonPositionMode('auto');
    verticalFromNudgeRef.current = true;
    suppressHighLatVerticalNudgeRef.current = true;
    setHighLatVerticalNudgeOpen(false);
  }, []);

  const cancelHighLatVertical = useCallback(() => {
    suppressHighLatVerticalNudgeRef.current = true;
    setHighLatVerticalNudgeOpen(false);
  }, []);

  const highLatVerticalNudgeBody =
    latitude >= 0 ? (
      <>
        At northern latitudes of <strong>55°N</strong> or poleward, a <strong>vertical</strong> dial is much more
        readable than a horizontal one. Would you like me to set the inclination to <strong>Vertical</strong>?
      </>
    ) : (
      <>
        At southern latitudes of <strong>55°S</strong> or poleward, a <strong>vertical</strong> dial is much more
        readable than a horizontal one. Would you like me to set the inclination to <strong>Vertical</strong>?
      </>
    );

  return (
    <div className={`app-container${isPreviewFullscreen ? ' preview-fullscreen' : ''}`}>
      {/* How-to-Build popup and Developer's Log are Advanced-only; Basic mode is its own guide. */}
      {uiMode === 'advanced' && <WelcomeDialog language={language} onLanguageChange={setLanguage} />}

      {showDevLog && uiMode === 'advanced' && (
        <DevLogModal onClose={() => setShowDevLog(false)} />
      )}

      {showAdminPanel && (
        <AdminPanel
          onClose={() => setShowAdminPanel(false)}
          onPinLimitChange={(limit) => {
            setMapPinLimit(limit);
            setPrintedDialsMapRefreshTrigger((prev) => prev + 1);
          }}
          onPerfChange={setShowPerfOverlay}
          onPrintsChanged={() => setPrintedDialsMapRefreshTrigger((prev) => prev + 1)}
          onPrintSelect={handlePinClick}
        />
      )}

      {highLatVerticalNudgeOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="high-lat-vertical-nudge-title"
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.45)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1100,
              fontFamily: 'system-ui, Avenir, Helvetica, Arial, sans-serif',
            }}
            onClick={cancelHighLatVertical}
            onKeyDown={(e) => {
              if (e.key === 'Escape') cancelHighLatVertical();
            }}
          >
            <div
              style={{
                background: '#fff',
                borderRadius: 8,
                padding: 24,
                minWidth: 320,
                maxWidth: 'min(440px, 92vw)',
                boxShadow: '0 2px 16px rgba(0,0,0,0.2)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h2
                id="high-lat-vertical-nudge-title"
                style={{ margin: '0 0 12px 0', fontSize: '1.05rem', color: '#111827' }}
              >
                Vertical dial recommended
              </h2>
              <p style={{ margin: 0, fontSize: '0.95rem', lineHeight: 1.5, color: '#374151' }}>
                {highLatVerticalNudgeBody}
              </p>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-start',
                  gap: 10,
                  marginTop: 20,
                }}
              >
                <button
                  type="button"
                  onClick={confirmHighLatVertical}
                  style={{
                    padding: '8px 16px',
                    backgroundColor: '#2563eb',
                    border: '1px solid #2563eb',
                    color: 'white',
                    cursor: 'pointer',
                    borderRadius: '6px',
                    fontSize: '0.9rem',
                  }}
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={cancelHighLatVertical}
                  style={{
                    padding: '8px 16px',
                    backgroundColor: '#f3f4f6',
                    border: '1px solid #d1d5db',
                    color: '#374151',
                    cursor: 'pointer',
                    borderRadius: '6px',
                    fontSize: '0.9rem',
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      
      {/* Controls Panel - Left Side */}
      {(!isPreviewFullscreen || showFloatingControls) && (
      <div
        ref={controlsPanelRef}
        className={`controls-panel${isPreviewFullscreen ? ' controls-panel--floating' : ''}`}
        style={isPreviewFullscreen && floatingPos ? { left: floatingPos.x, top: floatingPos.y } : undefined}
      >
        {isPreviewFullscreen && (
          <div className="floating-controls-titlebar" onMouseDown={handleFloatingDragStart}>
            <div className="floating-controls-icons">
              {uiMode === 'advanced' && MOBILE_TABS.map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  className="floating-tab-icon"
                  title={label}
                  onClick={(e) => {
                    const el = document.getElementById(id);
                    if (!el) return;
                    const scroller = floatingScrollRef.current;
                    if (scroller) {
                      const bar = (e.currentTarget as HTMLElement).closest('.floating-controls-titlebar') as HTMLElement | null;
                      const barHeight = bar ? bar.getBoundingClientRect().height : 0;
                      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - barHeight;
                      scroller.scrollTo({ top, behavior: 'smooth' });
                    }
                  }}
                >
                  <Icon size={15} />
                </button>
              ))}
            </div>
            <button
              className="floating-controls-close"
              onClick={() => {
                if (document.fullscreenElement) {
                  document.exitFullscreen();
                } else {
                  setIsPreviewFullscreen(false);
                  setShowFloatingControls(true);
                  setFloatingPos(null);
                }
              }}
              title="Hide controls"
            >
              <X size={15} />
            </button>
          </div>
        )}
        {!isPreviewFullscreen && controlsScrolled && uiMode === 'advanced' && (
          <div className="controls-sticky-iconbar">
            {MOBILE_TABS.map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                className="controls-sticky-icon"
                title={label}
                onClick={(e) => {
                  const el = document.getElementById(id);
                  if (!el) return;
                  const scroller = controlsPanelRef.current;
                  if (scroller) {
                    const bar = (e.currentTarget as HTMLElement).closest('.controls-sticky-iconbar') as HTMLElement | null;
                    const barHeight = bar ? bar.getBoundingClientRect().height : 0;
                    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - barHeight;
                    scroller.scrollTo({ top, behavior: 'smooth' });
                  }
                }}
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
        )}
        <div className="mobile-controls-scroll" ref={isPreviewFullscreen ? floatingScrollRef : undefined}>
        <div className="mode-bar">
          <ModeToggle mode={uiMode} onChange={handleUiModeChange}
            labels={{ basic: basicStrings(language).modeBasic, advanced: basicStrings(language).modeAdvanced }} />
          <LanguagePicker language={language} label={basicStrings(language).language} onChange={handleLanguageChange} />
        </div>

        {uiMode === 'basic' && (
          <BasicPanel
            locationName={locationName}
            latitude={latitude}
            longitude={longitude}
            verticalDial={inclineType === 'Vertical'}
            onOpenMap={() => setOpenMapSignal(n => n + 1)}
            onSelectLocation={(name) => setSelectLocationRequest(r => ({ name, n: (r?.n ?? 0) + 1 }))}
            basicStyle={basicStyle}
            onStyleChange={setBasicStyle}
            currentHalf={currentHalf}
            otherHalf={otherHalf}
            language={language}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
            todayActive={declinationLines.some(l => l.id === 'today' && l.active)}
            todayOutOfRange={!isDateLineInRange('Today', hourlineDateRange, latitude)}
            onTodayChange={handleBasicTodayChange}
            customDates={basicCustomDates}
            onAddDate={handleBasicAddDate}
            onRemoveDate={handleBasicRemoveDate}
            onPrint={() => designExportRef.current?.printNow()}
            onOpenGallery={() => designExportRef.current?.openGallery()}
            onSwitchToAdvanced={() => handleUiModeChange('advanced')}
          />
        )}

        {/* Advanced cards stay mounted in Basic mode (hidden) so print, map and gallery keep working. */}
        <div className="advanced-cards" style={uiMode === 'basic' ? { display: 'none' } : undefined}>
        <div id="card-export"><DesignExport
          controlRef={designExportRef}
          basicMode={uiMode === 'basic'}
          pageSize={pageSize}
          orientation={orientation}
          customWidth={customWidth}
          customHeight={customHeight}
          dateRange={hourlineDateRange}
          gnomonType={gnomonType}
          cubeSideMm={dualCubeSideMm}
          locationName={locationName}
          showBackground={showBackground}
          backgroundColor={backgroundColor}
          sundialNotesMode={sundialNotesMode}
          dialTextBlock={dialTextBlock}
          latitude={latitude}
          longitude={longitude}
          gnomonHeight={effectiveGnomonHeight}
          inclineType={inclineType}
          tiltAngle={tiltAngle}
          onLogComplete={handleLogComplete}
          tzMeridian={tzMeridian}
          gnomonMode={gnomonMode}
          gnomonPosition={effectiveGnomonPosition}
          gnomonPositionMode={gnomonPositionMode}
          gnomonHorizontalPosition={gnomonHorizontalPosition}
          customUnits={customUnits}
          declinationType={declinationType}
          declinationDegrees={declinationDegrees}
          dialShape={dialShape}
          borderStyle={borderStyle}
          borderMargin={borderMargin}
          hourlineIntervals={hourlineIntervals}
          lineStyles={lineStyles}
          declinationLines={declinationLines}
          startHour={startHour}
          stopHour={stopHour}
          use24Hour={use24Hour}
          labelWinterSide={labelWinterSide}
          labelSummerSide={labelSummerSide}
          labelOffset={labelOffset}
          fontFamily={fontFamily}
          fontSize={fontSize}
          useDST={useDST}
          declinationNoonmarks={declinationNoonmarks}
          showFullYearOnNoon={showFullYearOnNoon}
          differentiateHalfYears={differentiateHalfYears}
          dialTextBlockFontSize={dialTextBlockFontSize}
          dialTextBlockFontFamily={dialTextBlockFontFamily}
          sundialNotesPositionMode={sundialNotesPositionMode}
          sundialNotesOffset={sundialNotesOffset}
          sundialNotesOffsetHorizontal={sundialNotesOffsetHorizontal}
          dialOrientation={dialOrientation}
          showBelowHorizonHourLines={showBelowHorizonHourLines}
          showBelowHorizonDateLines={showBelowHorizonDateLines}
          syncBelowHorizon={syncBelowHorizon}
          onRestoreDial={handleRestoreDial}
          onSetTodayLineActive={handleSetTodayLineActive}
          onOpenWorldTour={handleOpenWorldTour}
          onResetDefaults={handleResetDefaults}
          language={language}
        /></div>

        <div id="card-location"><LocationInputs
          openMapSignal={openMapSignal}
          selectLocationRequest={selectLocationRequest}
          verticalNote={inclineType === 'Vertical'}
          latitude={latitude}
          longitude={longitude}
          tzMeridian={tzMeridian}
          onChange={useCallback(({ lat, lng, tz, useDST, locationName }) => {
            setLatitude(lat);
            setLongitude(lng);
            setTzMeridian(tz);
            if (useDST !== undefined) setUseDST(useDST);
            if (locationName) {
              setLocationName(locationName);
            } else {
              const locations: { [key: string]: { lat: number; lng: number } } = {
                'Fort Collins, CO USA': { lat: 40.5853, lng: -105.0844 },
                'Honolulu, Hawaii': { lat: 21.3069, lng: -157.8583 },
                'Spartanburg, SC USA': { lat: 34.9496, lng: -81.9321 },
                'Tucson, AZ USA': { lat: 32.2226, lng: -110.9747 },
                'Recife, Brazil': { lat: -8.0476, lng: -34.8770 },
                'Sydney, Australia': { lat: -33.8688, lng: 151.2093 },
                'Falkenstein, Saxony, Germany': { lat: 50.4777, lng: 12.3649 },
                'Luxembourg City, Luxembourg': { lat: 49.6116, lng: 6.1319 },
                'St Petersburg, Russia': { lat: 59.8761, lng: 30.4339 }
              };
              let newLocationName = 'Custom Lat/Long';
              for (const [name, data] of Object.entries(locations)) {
                if (Math.abs(data.lat - lat) < 0.001 && Math.abs(data.lng - lng) < 0.001) {
                  newLocationName = name;
                  break;
                }
              }
              setLocationName(newLocationName);
            }
          }, [])}
        /></div>

        <div id="card-page"><PageSettings
          pageSize={pageSize}
          setPageSize={setPageSize}
          orientation={orientation}
          setOrientation={setOrientation}
          inclineType={inclineType}
          setInclineType={setInclineType}
          tiltAngle={tiltAngle}
          setTiltAngle={setTiltAngle}
          declinationType={declinationType}
          setDeclinationType={setDeclinationType}
          declinationDegrees={declinationDegrees}
          setDeclinationDegrees={setDeclinationDegrees}
          latitude={latitude}
          dialOrientation={dialOrientation}
          setDialOrientation={setDialOrientation}
          customWidth={customWidth}
          setCustomWidth={setCustomWidth}
          customHeight={customHeight}
          setCustomHeight={setCustomHeight}
          customUnits={customUnits}
          setCustomUnits={setCustomUnits}
          onBorderChange={(shape, style, margin) => {
            setDialShape(shape);
            setBorderStyle(style);
            setBorderMargin(margin / 25.4); // Convert mm to inches
          }}
          onBackgroundChange={(showBackground, backgroundColor) => {
            setShowBackground(showBackground);
            setBackgroundColor(backgroundColor);
          }}
          lineStyles={lineStyles}
          dialShape={dialShape}
          borderStyle={borderStyle}
          borderMargin={borderMargin}
          showBackground={showBackground}
          backgroundColor={backgroundColor}
          onInclineTypeChange={() => setGnomonPositionMode('auto')}
          disableInclination={isTwoPagePopup(gnomonType)}
        /></div>

        <div id="card-gnomon"><GnomonSettings
          mode={gnomonMode}
          height={gnomonHeight}
          latitude={latitude}
          longitude={longitude}
          tzMeridian={tzMeridian}
          pageHeight={pageHeight}
          pageWidth={pageWidth}
          gnomonType={gnomonType}
          positionMode={gnomonPositionMode}
          position={gnomonPosition}
          horizontalPosition={gnomonHorizontalPosition}
          dialInclination={dialInclination}
          dialDeclination={dialDeclination}
          lockHorizontalToCenter={declinationType !== 'Manual' || Math.abs(dialDeclination) < 1e-6}
          gnomonPreviewMode={gnomonPreviewMode}
          onGnomonPreviewModeChange={setGnomonPreviewMode}
          previewHintKey={previewHintKey}
          locationShadowPreview={locationShadowPreview}
          onLocationShadowPreviewChange={setLocationShadowPreview}
          locationShadowAnimation={locationShadowAnimation}
          onLocationShadowAnimationChange={setLocationShadowAnimation}
          locationShadowAnimationPaused={locationShadowAnimationPaused}
          onLocationShadowAnimationPausedChange={setLocationShadowAnimationPaused}
          locationShadowAnimationMode={locationShadowAnimationMode}
          onLocationShadowAnimationModeChange={setLocationShadowAnimationMode}
          locationShadowDateTimeLabel={locationShadowTime.dateTimeLabel}
          shadowLabelRef={shadowLabelRef}
          onChange={useCallback(({ mode, height, gnomonType, positionMode, position, horizontalPosition }) => {
            setGnomonMode(mode);
            setGnomonHeight(height);
            setGnomonType(gnomonType);
            if (positionMode) setGnomonPositionMode(positionMode);
            if (typeof position === 'number') setGnomonPosition(position);
            if (horizontalPosition !== undefined) setGnomonHorizontalPosition(horizontalPosition);
          }, [])}
        /></div>

        <div id="card-decoration"><DialTextBlockSettings
          dialTextBlock={dialTextBlock}
          setDialTextBlock={setDialTextBlock}
          dialTextBlockFontSize={dialTextBlockFontSize}
          setDialTextBlockFontSize={setDialTextBlockFontSize}
          dialTextBlockFontFamily={dialTextBlockFontFamily}
          setDialTextBlockFontFamily={setDialTextBlockFontFamily}
          sundialNotesMode={sundialNotesMode}
          setSundialNotesMode={setSundialNotesMode}
          sundialNotesPositionMode={sundialNotesPositionMode}
          setSundialNotesPositionMode={setSundialNotesPositionMode}
          sundialNotesOffset={sundialNotesOffset}
          setSundialNotesOffset={setSundialNotesOffset}
          sundialNotesOffsetHorizontal={sundialNotesOffsetHorizontal}
          setSundialNotesOffsetHorizontal={setSundialNotesOffsetHorizontal}
        /></div>

        <React.Profiler id="HourlineSettings" onRender={(id, phase, actualDuration) => {
          if (phase === 'update') log.perf(id, phase, actualDuration);
        }}>
          <div id="card-datelines"><DeclinationLineOptions
            lineStyles={lineStyles}
            declinationLines={declinationLines}
            setDeclinationLines={setDeclinationLines}
            dateRange={hourlineDateRange}
            lat={latitude}
            showBelowHorizonDateLines={showBelowHorizonDateLines}
            setShowBelowHorizonDateLines={(v) => {
              setShowBelowHorizonDateLines(v);
              if (syncBelowHorizon) setShowBelowHorizonHourLines(v);
            }}
            syncBelowHorizon={syncBelowHorizon}
            setSyncBelowHorizon={(v) => {
              setSyncBelowHorizon(v);
              if (v) setShowBelowHorizonDateLines(showBelowHorizonHourLines);
            }}
            showDatelineLabels={showDatelineLabels}
            setShowDatelineLabels={setShowDatelineLabels}
            declinationNoonmarks={declinationNoonmarks}
            datelineLabelLocation={datelineLabelLocation}
            setDatelineLabelLocation={setDatelineLabelLocation}
          /></div>
          <div id="card-hourlines"><HourlineSettings
            dateRange={gnomonType === 'dual-dial-popup' ? 'DualHalf' : hourlineDateRange}
            setDateRange={handleDateRangeChange}
            dateRangeLocked={gnomonType === 'dual-dial-popup'}
            lineStyles={lineStyles}
            hourlineIntervals={hourlineIntervals}
            setHourlineIntervals={setHourlineIntervals}
            startHour={startHour}
            stopHour={stopHour}
            use24Hour={use24Hour}
            onUpdate={useCallback((start, stop, use24, winter, summer, offset, fontFam, fontSz, dst, declNoonmarks) => {
              setStartHour(start);
              setStopHour(stop);
              setUse24Hour(use24);
              setLabelWinterSide(winter);
              setLabelSummerSide(summer);
              setLabelOffset(offset);
              setFontFamily(fontFam);
              setFontSize(fontSz);
              setUseDST(dst);
              setDeclinationNoonmarks(declNoonmarks);
            }, [])}
            labelWinterSide={labelWinterSide}
            labelSummerSide={labelSummerSide}
            labelOffset={labelOffset}
            fontFamily={fontFamily}
            fontSize={fontSize}
            useDST={useDST}
            declinationNoonmarks={declinationNoonmarks}
            showFullYearOnNoon={showFullYearOnNoon}
            setShowFullYearOnNoon={setShowFullYearOnNoon}
            differentiateHalfYears={differentiateHalfYears}
            setDifferentiateHalfYears={setDifferentiateHalfYears}
            equationOfTimeCorrection={correctionFlags.equationOfTime}
            setEquationOfTimeCorrection={(v) => setCorrectionFlags(f => ({ ...f, equationOfTime: v }))}
            showBelowHorizonHourLines={showBelowHorizonHourLines}
            setShowBelowHorizonHourLines={(v) => {
              setShowBelowHorizonHourLines(v);
              if (syncBelowHorizon) setShowBelowHorizonDateLines(v);
            }}
            syncBelowHorizon={syncBelowHorizon}
            setSyncBelowHorizon={(v) => {
              setSyncBelowHorizon(v);
              if (v) setShowBelowHorizonDateLines(showBelowHorizonHourLines);
            }}
          /></div>
        </React.Profiler>
        <React.Profiler id="LineSettings" onRender={(id, phase, actualDuration) => {
          if (phase === 'update') log.perf(id, phase, actualDuration);
        }}>
          <div id="card-linestyles"><LineSettings
            lineStyles={lineStyles}
            setLineStyles={setLineStyles}
            hourlineIntervals={hourlineIntervals}
            declinationLines={declinationLines}
          /></div>
        </React.Profiler>
        <div id="card-corrections"><ComponentsOfCorrectionCard correctionFlags={correctionFlags} onCorrectionFlagsChange={setCorrectionFlags} /></div>
        <div id="card-map"><PrintedDialsMap
          onPinClick={handlePinClick}
          refreshTrigger={printedDialsMapRefreshTrigger}
          pinLimit={mapPinLimit}
          onTourActiveChange={handleTourActiveChange}
          worldTourStartTrigger={worldTourStartTrigger}
        /></div>
        {/* <VisitorMap /> */}
        </div>
        {/* About closes out both modes, so it sits outside the Advanced-only cards. */}
        <div id="card-about"><AboutCard
          latitude={latitude}
          longitude={longitude}
          locationName={locationName}
          onShowDevLog={() => { clearLogPref(); setShowDevLog(true); }}
          onAdminRequest={() => setShowAdminPanel(true)}
          onTryAdvanced={uiMode === 'basic' ? () => handleUiModeChange('advanced') : undefined}
        /></div>
        </div>
      </div>
      )}

      {/* Preview Panel - Right Side (order places it at top on mobile portrait) */}
      <div
        className="preview-panel"
        data-mobile-sheet={orientation === 'Portrait' ? 'portrait' : 'landscape'}
        style={
          {
            '--mobile-page-aspect-w': pageWidth,
            '--mobile-page-aspect-h': pageHeight,
          } as React.CSSProperties
        }
      >
        <div className="mobile-preview-slot">
          <div className="mobile-preview-slot-inner">
            {isTwoPagePopup(gnomonType) && gnomonPreviewMode === 'Gnomon' && (
              <GnomonNetSVG
                gnomonHeight={effectiveGnomonHeight}
                pageWidth={pageWidth}
                pageHeight={pageHeight}
                showBackground={showBackground}
                backgroundColor={backgroundColor}
                borderMarginMm={borderMargin * 25.4}
                variant={gnomonType === 'dual-dial-popup' ? 'dual' : 'triangular'}
                cubeSideMm={dualCubeSideMm}
              />
            )}
            {/* SundialPreview stays in the DOM even when gnomon tab is active
                so that createSVGExport() can always read the dial SVG for print.
                display:contents when visible → transparent to the flex layout,
                so SundialPreview's card is a direct flex child of .preview-panel
                exactly as before this wrapper was added. */}
            <div style={{ display: isTwoPagePopup(gnomonType) && gnomonPreviewMode === 'Gnomon' ? 'none' : 'contents' }}>
              <React.Profiler id="SundialPreview" onRender={(id, phase, actualDuration) => {
                if (phase === 'update') { log.perf(id, phase, actualDuration); recordRenderDuration(actualDuration); }
              }}>
                {gnomonType === 'dual-dial-popup' ? (
                  <DualDialPreview
                    config={previewConfig}
                    pageWidthMm={pageWidth}
                    pageHeightMm={pageHeight}
                    gnomonOffset={effectiveGnomonPosition - autoGnomonVerticalPosition}
                    onGnomonSeparationChange={setDualGnomonSeparation}
                    isFullscreen={isPreviewFullscreen}
                    onToggleFullscreen={handleTogglePreviewFullscreen}
                  />
                ) : (
                  <SundialPreview
                    config={previewConfig}
                    isFullscreen={isPreviewFullscreen}
                    onToggleFullscreen={handleTogglePreviewFullscreen}
                  />
                )}
              </React.Profiler>
            </div>
          </div>
        </div>
        {isPreviewFullscreen && !showFloatingControls && (
          <button
            className="preview-show-controls-btn"
            onClick={() => setShowFloatingControls(true)}
            title="Show controls"
          >
            Show Controls
          </button>
        )}
        {uiMode === 'advanced' && <MobileTabBar />}
      </div>

      {showPerfOverlay && (
        <PerfOverlay
          animating={locationShadowPreview && locationShadowAnimation && !locationShadowAnimationPaused}
        />
      )}
    </div>
  );
};

export default App;