import { apiJson } from './api';
import { withBase } from './runtimeBase';

/** A font file in the project's `assets/fonts/`, with the face its name declares. */
export interface ProjectFont {
  path: string;
  family: string;
  weight: number;
  style: string;
}

/** Font files already added to the document, by path. */
const added = new Set<string>();

/**
 * Lists the project's fonts and adds each file to the document as a FontFace,
 * so a theme names its family like a bundled one. The browser fetches a face
 * only once text uses it, and only from this server: a panel stays offline.
 * Never rejects; a failed listing is no fonts.
 */
export async function loadProjectFonts(): Promise<ProjectFont[]> {
  try {
    const assets = (await apiJson<(ProjectFont & { type: string })[]>('/api/assets')) ?? [];
    const fonts = assets.filter((asset) => asset.type === 'font');
    for (const font of fonts) {
      if (added.has(font.path) || typeof FontFace === 'undefined') continue;
      added.add(font.path);
      const url = withBase(`/assets/${encodeURI(font.path)}`);
      document.fonts.add(
        new FontFace(font.family, `url("${url}")`, {
          weight: String(font.weight),
          style: font.style,
        }),
      );
    }
    return fonts;
  } catch {
    return [];
  }
}
