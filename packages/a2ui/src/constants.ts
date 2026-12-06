/** Tarry catalog identity (docs/UI-CATALOG.md). */
export const TARRY_CATALOG_ID = 'https://tarry.app/catalogs/tarry/v1/catalog.json';
/** A2UI protocol versions accepted in message envelopes. */
export const A2UI_VERSIONS = ['v0.9', 'v0.9.1'] as const;
export type A2uiVersion = (typeof A2UI_VERSIONS)[number];
export const DEFAULT_A2UI_VERSION: A2uiVersion = 'v0.9.1';
/** GUI-6: max data rows for any chart. */
export const MAX_CHART_ROWS = 500;
/** Id of the root component of a surface. */
export const ROOT_COMPONENT_ID = 'root';
/** Props agents must never send (agents never choose colors / styling). */
export const FORBIDDEN_STYLE_KEYS = [
  'color',
  'colors',
  'backgroundColor',
  'background',
  'bg',
  'fill',
  'stroke',
  'style',
  'styles',
  'className',
  'class',
  'css',
  'fontSize',
  'fontFamily',
  'width',
  'padding',
  'margin',
] as const;
