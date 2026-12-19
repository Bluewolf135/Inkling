import { afterEach, describe, expect, it } from 'vitest';
import { glyphPathsWanted, pdfSource, setPdfGlyphPathsProvider } from '../../src/pdf/pdfSource';
import { normalizeSettings } from '../../src/settings';

afterEach(() => setPdfGlyphPathsProvider(null));

const bytes = () => new Uint8Array([1, 2, 3]).buffer;

describe('glyphPathsWanted', () => {
	it('draws glyphs from the font data on mobile, left automatic', () => {
		expect(glyphPathsWanted('auto', true)).toBe(true);
	});

	it('leaves a desktop on web fonts, left automatic', () => {
		expect(glyphPathsWanted('auto', false)).toBe(false);
	});

	it('honours a choice of web fonts on mobile', () => {
		expect(glyphPathsWanted('webfonts', true)).toBe(false);
	});

	it('honours a choice of glyph outlines on a desktop', () => {
		expect(glyphPathsWanted('glyphs', false)).toBe(true);
	});
});

describe('pdfSource', () => {
	it('carries the bytes and keeps eval off', () => {
		const data = bytes();
		expect(pdfSource(data)).toMatchObject({ data, isEvalSupported: false });
	});

	// The fix for Arabic PDFs on mobile: the WebView's font sanitizer rejects
	// the OpenType fonts pdf.js converts to, so it falls back to system fonts
	// and glyphs go missing. Drawn as paths from the embedded data, they are
	// there.
	it('asks for glyph outlines when that is what the device wants', () => {
		setPdfGlyphPathsProvider(() => true);
		expect(pdfSource(bytes())).toMatchObject({ disableFontFace: true, useSystemFonts: true });
	});

	// useSystemFonts only matters next to disableFontFace, and @font-face is
	// both faster and what every desktop has always had.
	it('asks for neither when web fonts are wanted', () => {
		setPdfGlyphPathsProvider(() => false);
		const source = pdfSource(bytes());
		expect(source.disableFontFace).toBeUndefined();
		expect(source.useSystemFonts).toBeUndefined();
	});

	// Nothing registers the provider in a test, nor before the plugin has
	// loaded: that has to read as the behaviour that shipped before this.
	it('leaves fonts alone with no provider registered', () => {
		expect(pdfSource(bytes()).disableFontFace).toBeUndefined();
	});
});

describe('the pdfFontRendering setting', () => {
	it('starts automatic, so a mobile device is fixed without being configured', () => {
		expect(normalizeSettings({}).pdfFontRendering).toBe('auto');
	});

	it('keeps a value it knows', () => {
		expect(normalizeSettings({ pdfFontRendering: 'glyphs' }).pdfFontRendering).toBe('glyphs');
	});

	it('falls back on a value it does not', () => {
		expect(normalizeSettings({ pdfFontRendering: 'outlines' }).pdfFontRendering).toBe('auto');
	});
});
