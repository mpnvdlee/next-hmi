import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiJson } from './api';
import { loadProjectFonts } from './projectFonts';

vi.mock('./api', () => ({ apiJson: vi.fn() }));

describe('loadProjectFonts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('adds each project font file to the document once, from this server', async () => {
    const FontFace = vi.fn();
    const add = vi.fn();
    vi.stubGlobal('FontFace', FontFace);
    Object.defineProperty(document, 'fonts', { value: { add }, configurable: true });
    vi.mocked(apiJson).mockResolvedValue([
      { type: 'image', path: 'images/logo.png' },
      {
        type: 'font',
        path: 'fonts/Exo 2-700.woff2',
        family: 'Exo 2',
        weight: 700,
        style: 'normal',
      },
    ]);

    const fonts = await loadProjectFonts();
    await loadProjectFonts();

    expect(fonts.map((f) => f.family)).toEqual(['Exo 2']);
    expect(FontFace).toHaveBeenCalledTimes(1);
    expect(FontFace).toHaveBeenCalledWith('Exo 2', 'url("/assets/fonts/Exo%202-700.woff2")', {
      weight: '700',
      style: 'normal',
    });
    expect(add).toHaveBeenCalledTimes(1);
  });
});
