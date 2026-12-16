import { z } from 'zod';

/**
 * Icons in template props (#441). A template takes an icon by the name of a
 * built-in icon (the Lucide set the server ships; `list_assets` with
 * `kind: "icon"` and `q` finds them), never by a file or URL. The schema only
 * checks the form of the name; the server checks that the icon exists (and
 * that built-in assets are on) when the manifest is validated, through the
 * catalogue's `icons` (TemplateCatalog.icons).
 *
 * Icons are drawn inline in DOM scenes so they take the theme: the stroke is
 * `currentColor` (the template sets the colour from the theme tokens) and the
 * stroke width follows the theme's heading weight (ICON_CSS).
 */

export const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const iconName = z
  .string()
  .min(1)
  .max(64)
  .regex(ICON_NAME, 'a built-in icon name in kebab case, e.g. "rocket"; find one with list_assets kind=icon q=...')
  .meta({ role: 'content', description: 'A built-in icon by name (Lucide, e.g. "rocket", "chart-line"); find one with list_assets kind=icon and q', example: 'rocket' });

/** One icon a template's props name, for validation. */
export interface PropIconRef {
  path: (string | number)[];
  name: string;
}

/** The icons a server can draw. */
export interface IconSet {
  has(name: string): boolean;
}

/** The `icon` prop of a template (already parsed or raw), as a PropIconRef list. */
export function iconPropRefs(props: unknown): PropIconRef[] {
  const icon = (props as { icon?: unknown } | null | undefined)?.icon;
  return typeof icon === 'string' ? [{ path: ['icon'], name: icon }] : [];
}

/**
 * Inline icon styling shared by the DOM engines: the SVG fills its box, the
 * stroke is the box's `color`, and the stroke width follows the theme's
 * heading weight: Lucide's own 2 (on its 24-unit grid) at the default weight
 * 800, thinner for lighter themes, heavier for bolder ones.
 */
export const ICON_CSS = '.rf-icon{display:block;flex-shrink:0}.rf-icon>svg{display:block;width:100%;height:100%;stroke:currentColor;stroke-width:calc(var(--rf-heading-weight,800) / 400)}';

/** An inline icon: the sanitised SVG in a box with class rf-icon (plus `cls`), hidden from the accessibility tree. */
export function iconHtml(svg: string, cls = ''): string {
  return `<span class="rf-icon${cls ? ` ${cls}` : ''}" aria-hidden="true">${svg}</span>`;
}
