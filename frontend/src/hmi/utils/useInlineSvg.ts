import { useState, useEffect } from 'react';
import { isCustomIconAssetPath, isImageSvgAssetPath } from '@shared/utils/phosphorIcons';
import { withBase } from '@shared/utils/runtimeBase';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * What an icon draws with. Anything else goes with its subtree: `script`,
 * `foreignObject` (an HTML island), `a` and the animation elements (which can
 * turn a link into script), `image` and the filter primitives (outside loads).
 */
const ICON_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'title',
  'desc',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'style',
]);

/**
 * What a picture draws with on top of an icon: the filter primitives that only
 * compute from what is drawn (soft shadows, glows) and `image`, which survives
 * only with an embedded raster. `feImage` stays out — it loads a URL.
 */
const PICTURE_ELEMENTS = new Set([
  ...ICON_ELEMENTS,
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDistantLight',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'fePointLight',
  'feSpecularLighting',
  'feSpotLight',
  'feTile',
  'feTurbulence',
  'image',
]);

/** The one href an `image` may keep: a raster embedded in the file itself. */
const EMBEDDED_RASTER = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]*$/i;

/**
 * A reference out of the icon, in an attribute or in CSS: a url() that is not a
 * `#fragment`, an @import, image(), image-set() or src() that can name a URL
 * as a plain string, or a backslash, since a CSS escape can spell `url(` unseen.
 */
const OUTSIDE_REF = /\\|@import|url\(\s*(?!['"]?\s*#)|image(?:-set)?\(|src\(/i;

function isKeptElement(node: Element, kept: Set<string>): boolean {
  return (
    kept.has(node.localName) &&
    node.prefix === null &&
    (node.namespaceURI === SVG_NS || node.namespaceURI === null) &&
    !(node.localName === 'style' && OUTSIDE_REF.test(node.textContent ?? ''))
  );
}

function cleanElement(el: Element, kept: Set<string>): void {
  for (const attr of [...el.attributes]) {
    const name = attr.localName.toLowerCase();
    const embedded =
      name === 'href' && el.localName === 'image' && EMBEDDED_RASTER.test(attr.value);
    if (
      name.startsWith('on') ||
      (name === 'href' && !attr.value.startsWith('#') && !embedded) ||
      OUTSIDE_REF.test(attr.value)
    ) {
      el.removeAttributeNode(attr);
    }
  }
  for (const child of [...el.childNodes]) {
    if (child instanceof Element) {
      if (isKeptElement(child, kept)) cleanElement(child, kept);
      else child.remove();
    } else if (child.nodeType === Node.CDATA_SECTION_NODE) {
      child.replaceWith(child.textContent ?? '');
    } else if (child.nodeType !== Node.TEXT_NODE) {
      // Comments and processing instructions do not reach the HTML parser
      // intact: `<!-->` ends an HTML comment at once and the first `>` ends a
      // PI, so whatever followed would be parsed as markup.
      child.remove();
    }
  }
}

/**
 * Parse an SVG file as XML and keep only the `kept` elements and their harmless
 * attributes. The result reaches the HTML parser through innerHTML; the XML
 * serializer escapes text and attribute values, and nothing is left that the
 * HTML parser reads differently.
 */
function sanitizeSvg(text: string, kept: Set<string>): string {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || !isKeptElement(root, kept) || doc.querySelector('parsererror')) {
    return '';
  }
  cleanElement(root, kept);
  return new XMLSerializer().serializeToString(root);
}

/** `fill="…"` / `stroke="…"` presentation attributes, not `fill-opacity` or `stroke-width`. */
const PAINT_ATTR = /\s(fill|stroke)="([^"]*)"/gi;
/** The same two properties as CSS declarations, inside a `style` attribute or a `<style>` block. */
const PAINT_DECL = /\b(fill|stroke)(\s*:\s*)([^;}"']+)/gi;

/**
 * A paint of `none` is geometry, not colour: it is what makes an outline icon
 * an outline rather than a silhouette, so it survives recolouring untouched.
 * Everything else becomes the colour inherited from the widget.
 */
function toCurrentColor(paint: string): string {
  const value = paint.trim().toLowerCase();
  return value === 'none' || value === 'transparent' ? value : 'currentColor';
}

function recolorSvg(svgText: string): string {
  let svg = svgText;
  // A `color` attribute would resolve `currentColor` to the icon's own colour
  // instead of the widget's, so it goes rather than being repointed.
  svg = svg.replace(/\scolor="[^"]*"/gi, '');
  svg = svg.replace(PAINT_ATTR, (_m, prop, value) => ` ${prop}="${toCurrentColor(value)}"`);
  svg = svg.replace(
    PAINT_DECL,
    (_m, prop, separator, value) => `${prop}${separator}${toCurrentColor(value)}`,
  );
  // SVG's initial fill is black, so an icon that declares no paint at all needs
  // one on the root for its shapes to inherit. Added only when the root is
  // silent, so an explicit `fill="none"` root still governs its children.
  svg = svg.replace(/^<svg\b[^>]*>/i, (rootTag) =>
    /\sfill=/i.test(rootTag) ? rootTag : rootTag.replace(/(\/?)>$/, ' fill="currentColor"$1>'),
  );
  return svg;
}

type SvgKind = 'icon' | 'picture';

/** Recoloured icon markup, or a picture's markup with its own palette. */
function prepare(text: string, kind: SvgKind): string {
  if (kind === 'picture') return sanitizeSvg(text, PICTURE_ELEMENTS);
  const clean = sanitizeSvg(text, ICON_ELEMENTS);
  return clean && recolorSvg(clean);
}

// Prepared markup per kind and URL for the rest of the page load. Icons remount on
// every page switch, and without this each remount paid a fetch and painted one
// frame without its icon. `resolved` is what a first render can read
// synchronously; `pending` shares one fetch between icons mounting together.
const resolved = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

/**
 * Forget every cached icon. An asset rewritten in place keeps its URL, so the
 * only way to see the new file is to forget the old one; icons already on
 * screen keep what they show, the next mount fetches again. The editor calls
 * this when another writer changed an asset — the live view does not, it
 * shows a change after a browser reload.
 */
export function forgetInlineSvgs(): void {
  resolved.clear();
  pending.clear();
}

function loadSvg(url: string, kind: SvgKind): Promise<string> {
  const key = `${kind}:${url}`;
  const hit = resolved.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  let load = pending.get(key);
  if (!load) {
    load = fetch(withBase(url))
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${url}`);
        return r.text();
      })
      .then((text) => {
        const svg = prepare(text, kind);
        resolved.set(key, svg);
        return svg;
      })
      .finally(() => pending.delete(key));
    pending.set(key, load);
  }
  return load;
}

function cachedSvg(url: string | null, kind: SvgKind): string {
  return url ? (resolved.get(`${kind}:${url}`) ?? '') : '';
}

function useSvg(url: string | null, kind: SvgKind): string {
  const [shown, setShown] = useState(() => ({ url, svg: cachedSvg(url, kind) }));
  // Reset during render rather than from an effect, so a changed URL never
  // gets a frame of the previous file.
  if (shown.url !== url) setShown({ url, svg: cachedSvg(url, kind) });

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    loadSvg(url, kind).then(
      (svg) => {
        if (!cancelled) setShown((s) => (s.url === url && s.svg === svg ? s : { url, svg }));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [url, kind]);

  return shown.url === url ? shown.svg : cachedSvg(url, kind);
}

/**
 * Fetches a custom icon, sanitises it and repoints its colours at
 * `currentColor`, so the icon inherits CSS `color` from its parent, and returns
 * the markup ready for dangerouslySetInnerHTML. Fills stay fills and strokes
 * stay strokes — only the colours change, so outline icons keep their outlines.
 * A value that is not a custom icon path is never fetched.
 */
export function useInlineSvg(value: string | null | undefined): string {
  return useSvg(value && isCustomIconAssetPath(value) ? value : null, 'icon');
}

/**
 * Fetches an SVG picture from the project's images folder and returns its
 * markup with its own palette, sanitised as `useInlineSvg` sanitises an icon
 * but also keeping the filter primitives a drawing's shadows are made of (not
 * `feImage`) and `image` elements whose href embeds a PNG, JPEG, GIF or WebP.
 * A value that is not an `.svg` under `/assets/images/` is never fetched.
 * Returns `''` exactly where `useInlineSvg` does.
 */
export function useSvgAsset(value: string | null | undefined): string {
  return useSvg(value && isImageSvgAssetPath(value) ? value : null, 'picture');
}
