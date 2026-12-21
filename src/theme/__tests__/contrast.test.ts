import { colors, contrastRatio } from '..';

describe('colour contrast', () => {
  it.each([
    ['primary text on surface', colors.textPrimary, colors.surface],
    ['secondary text on surface', colors.textSecondary, colors.surface],
    ['brand text on surface', colors.primary, colors.surface],
    ['text on primary button', colors.textOnPrimary, colors.primary],
    ['text on destructive button', colors.textOnPrimary, colors.danger],
    ['text on success button', colors.textOnPrimary, colors.success],
    ['brand pill text', colors.primary, colors.primarySoft],
    ['success pill text', colors.success, colors.successSoft],
    ['danger pill text', colors.danger, colors.dangerSoft],
  ])('%s meets WCAG AA for normal text', (_name, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('rejects malformed colours', () => {
    expect(() => contrastRatio('red', '#FFFFFF')).toThrow();
  });
});
