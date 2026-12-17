import tokens from '../../../../../docs/design/tokens.json';
import { createNativeTheme, palette } from '../tokens';

const colorNames = Object.keys(tokens.color) as Array<keyof typeof tokens.color>;

describe('native token adapter', () => {
  it.each(['light', 'dark'] as const)('maps every DC-004 %s colour without changes', (scheme) => {
    const result = palette(scheme);
    expect(Object.keys(result).sort()).toEqual([...colorNames].sort());
    for (const name of colorNames) {
      expect(result[name]).toBe(tokens.color[name][scheme]);
    }
  });

  it('uses 44 pt touch targets on iOS and 48 dp on Android', () => {
    expect(createNativeTheme('light', 'ios').touchTarget).toBe(44);
    expect(createNativeTheme('light', 'android').touchTarget).toBe(48);
  });

  it('keeps phone body text at 16 px or more and maps type weights', () => {
    const theme = createNativeTheme('light', 'ios');
    expect(theme.text.body.fontSize).toBeGreaterThanOrEqual(16);
    expect(theme.text.body).toEqual({ fontSize: 16, lineHeight: 24, fontWeight: '400' });
    expect(theme.text.title).toEqual({ fontSize: 28, lineHeight: 36, fontWeight: '600' });
    expect(theme.text.section.fontWeight).toBe('600');
  });

  it('copies spacing and radius scales from the shared tokens', () => {
    const theme = createNativeTheme('dark', 'android');
    expect(theme.space).toEqual([4, 8, 12, 16, 24, 32, 48]);
    expect(theme.radius).toEqual(tokens.radius);
    expect(theme.iconStroke).toBe(tokens.stroke.icon);
  });

  it.each(['light', 'dark'] as const)('gives Q1/Q2 the primary edge and Q3/Q4 a neutral edge in %s', (scheme) => {
    const theme = createNativeTheme(scheme, 'ios');
    expect(theme.quadrant.Q1).toEqual({ label: 'Do first', edgeColor: tokens.color.primary[scheme] });
    expect(theme.quadrant.Q2.edgeColor).toBe(tokens.color.primary[scheme]);
    expect(theme.quadrant.Q3.edgeColor).toBe(tokens.color['control-border'][scheme]);
    expect(theme.quadrant.Q4).toEqual({ label: 'Consider later', edgeColor: tokens.color['control-border'][scheme] });
  });
});
