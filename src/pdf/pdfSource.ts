import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';
import type { PdfFontRendering } from '../settings';

// What every getDocument() call in the plugin is handed: the bytes, eval
// kept off, and how the document's fonts are to be drawn.
//
// No Obsidian API in here, deliberately — src/extract reads PDFs and has to
// stay loadable in Node to be testable, so which device this is cannot be
// asked for directly. main.ts registers the answer instead.

// How a page's embedded fonts reach the canvas.
//
// pdf.js converts an embedded font to OpenType and installs it with
// @font-face, which is fast and what a desktop has always done. A mobile
// WebView runs the converted font past a sanitizer of its own, and the ones
// it rejects leave pdf.js falling back to a system font: glyphs go missing
// and, in Arabic PDFs especially, so do commas — "1,000" renders "1 000".
// Drawing each glyph as paths from the embedded data instead has no font
// for a sanitizer to refuse.
export function glyphPathsWanted(rendering: PdfFontRendering, onMobile: boolean): boolean {
	return rendering === 'auto' ? onMobile : rendering === 'glyphs';
}

// Set by main.ts once the settings are loaded, the way the annotation
// writer's worker source is (see annotationWriterClient). Null until then,
// and in tests: web fonts, which is what shipped before this existed.
let wantsGlyphPaths: (() => boolean) | null = null;

export function setPdfGlyphPathsProvider(provider: (() => boolean) | null): void {
	wantsGlyphPaths = provider;
}

export function pdfSource(data: ArrayBuffer | Uint8Array): DocumentInitParameters {
	const source: DocumentInitParameters = { data, isEvalSupported: false };
	if (wantsGlyphPaths?.()) {
		source.disableFontFace = true;
		// Only meaningful beside disableFontFace, which otherwise turns it
		// off: a font the document does not embed has no data to draw paths
		// from, and without this it would come out of pdf.js's own standard
		// fonts rather than the device's.
		source.useSystemFonts = true;
	}
	return source;
}
