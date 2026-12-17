/**
 * Native adapter for the shared DC-004 design tokens.
 *
 * docs/design/tokens.json is the single source of truth for web and native.
 * This module only maps those values to React Native style units. It never
 * defines its own colours, sizes or spacing.
 */
import tokens from '../../../../docs/design/tokens.json';

export type ColorScheme = 'light' | 'dark';
export type NativePlatform = 'ios' | 'android';

type ColorName = keyof typeof tokens.color;
export type Palette = Record<ColorName, string>;

export type QuadrantId = keyof typeof tokens.quadrant;

export interface TextStyleToken {
  fontSize: number;
  lineHeight: number;
  fontWeight: '400' | '600';
}

export interface NativeTheme {
  scheme: ColorScheme;
  color: Palette;
  space: readonly [number, number, number, number, number, number, number];
  radius: { control: number; surface: number; dialog: number };
  /** Minimum touch target: 44 pt on iOS, 48 dp on Android. */
  touchTarget: number;
  text: {
    title: TextStyleToken;
    section: TextStyleToken;
    /** Primary task text and inputs on phones: at least 16 px. */
    body: TextStyleToken;
    meta: TextStyleToken;
  };
  iconStroke: number;
  quadrant: Record<QuadrantId, { label: string; edgeColor: string }>;
}

const colorNames = Object.keys(tokens.color) as ColorName[];
const quadrantIds = Object.keys(tokens.quadrant) as QuadrantId[];

function weight(name: string): '400' | '600' {
  return name === 'semibold' ? '600' : '400';
}

function textToken(entry: { size: number; line: number; weight: string }): TextStyleToken {
  return { fontSize: entry.size, lineHeight: entry.line, fontWeight: weight(entry.weight) };
}

export function palette(scheme: ColorScheme): Palette {
  const result = {} as Palette;
  for (const name of colorNames) {
    result[name] = tokens.color[name][scheme];
  }
  return result;
}

export function createNativeTheme(scheme: ColorScheme, platform: NativePlatform): NativeTheme {
  const color = palette(scheme);
  const s = tokens.space;
  const quadrant = {} as NativeTheme['quadrant'];
  for (const id of quadrantIds) {
    const entry = tokens.quadrant[id];
    quadrant[id] = { label: entry.label, edgeColor: color[entry.edge as ColorName] };
  }
  return {
    scheme,
    color,
    space: [s['1'], s['2'], s['3'], s['4'], s['5'], s['6'], s['7']],
    radius: { ...tokens.radius },
    touchTarget: platform === 'ios' ? tokens.size['touch-ios'] : tokens.size['touch-android'],
    text: {
      title: textToken(tokens.font.size.title),
      section: textToken(tokens.font.size.section),
      body: textToken(tokens.font.size['mobile-body']),
      meta: textToken(tokens.font.size.meta),
    },
    iconStroke: tokens.stroke.icon,
    quadrant,
  };
}
