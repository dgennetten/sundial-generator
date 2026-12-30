import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_BACKGROUND_COLOR } from '../utils/pageBackground';
import {
  saveDialConfig,
  loadSavedConfig,
  type SavedDialConfig,
} from '../utils/dialSaveRestore';

describe('page background default', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('uses #fff1c5 as the default page background', () => {
    expect(DEFAULT_PAGE_BACKGROUND_COLOR).toBe('#fff1c5');
  });

  it('round-trips an explicitly saved cornsilk background unchanged', () => {
    const config: SavedDialConfig['config'] = {
      latitude: 40.5853,
      longitude: -105.0844,
      tzMeridian: -105,
      locationName: 'Fort Collins',
      gnomonMode: 'auto',
      gnomonHeight: 1,
      gnomonType: 'triangle',
      gnomonPosition: 0,
      gnomonPositionMode: 'auto',
      pageSize: 'Letter',
      customWidth: 8.5,
      customHeight: 11,
      customUnits: 'in',
      orientation: 'Landscape',
      inclineType: 'Horizontal',
      tiltAngle: 0,
      declinationType: 'South',
      declinationDegrees: 0,
      dialShape: 'rectangle',
      borderStyle: 'solid',
      borderMargin: 0.236,
      hourlineDateRange: 'FullYear',
      hourlineIntervals: [],
      startHour: 6,
      stopHour: 18,
      use24Hour: false,
      labelWinterSide: true,
      labelSummerSide: false,
      labelOffset: 1.5,
      fontFamily: 'sans-serif',
      fontSize: 20,
      useDST: false,
      declinationNoonmarks: true,
      lineStyles: [],
      declinationLines: [],
      showBackground: true,
      backgroundColor: 'Cornsilk',
      dialTextBlock: '',
      dialTextBlockFontSize: 14,
      dialTextBlockFontFamily: 'sans-serif',
      sundialNotesMode: 'off',
      sundialNotesPositionMode: 'auto',
      sundialNotesOffset: 0,
      sundialNotesOffsetHorizontal: 0,
    };

    const id = saveDialConfig('Cornsilk Dial', config);
    const restored = loadSavedConfig(id);
    expect(restored).not.toBeNull();
    expect(restored!.config.backgroundColor).toBe('Cornsilk');
  });
});
