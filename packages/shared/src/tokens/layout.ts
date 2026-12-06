/** Spacing, radius, typography, sizes. Unit: px (RN dp). */

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export type SpacingToken = keyof typeof spacing;

/** A2UI `gap: sm|md|lg` maps here. */
export const gap = { sm: spacing.sm, md: spacing.md, lg: spacing.lg } as const;

export const radius = { none: 0, sm: 6, md: 10, lg: 16, xl: 24, full: 9999 } as const;
export type RadiusToken = keyof typeof radius;

export const typography = {
  fontFamily: {
    sans: "'Pretendard Variable', Pretendard, system-ui, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'D2Coding', monospace",
  },
  fontWeight: { regular: '400', medium: '500', semibold: '600', bold: '700' },
  /** size / lineHeight in px. */
  scale: {
    caption: { fontSize: 12, lineHeight: 16 },
    label: { fontSize: 13, lineHeight: 18 },
    body: { fontSize: 15, lineHeight: 22 },
    h4: { fontSize: 17, lineHeight: 24 },
    h3: { fontSize: 20, lineHeight: 28 },
    h2: { fontSize: 24, lineHeight: 32 },
    h1: { fontSize: 30, lineHeight: 38 },
    code: { fontSize: 13, lineHeight: 20 },
  },
} as const;

/** Chart heights: `sm`(120) `md`(220) `lg`(320). */
export const chartHeight = { sm: 120, md: 220, lg: 320 } as const;
/** ScrollArea maxHeight tokens. */
export const scrollMaxHeight = { sm: 160, md: 280, lg: 420 } as const;

export const shadow = {
  sm: { offsetY: 1, blur: 2, opacity: 0.08 },
  md: { offsetY: 4, blur: 12, opacity: 0.12 },
} as const;

export const motion = { fast: 120, base: 200, slow: 320 } as const;
