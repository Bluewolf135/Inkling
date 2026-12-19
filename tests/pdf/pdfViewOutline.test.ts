// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { BookmarkChange } from '../../src/pdf/outline';
import type { BookmarkRearrange } from '../../src/pdfView';
import { openPdfView } from '../harness/pdfView';

// What the palette's "Move bookmark up/down", "Indent" and "Outdent" act on:
// the outline entry the panel has focus on. The panel itself needs a loaded
// pdf.js document to build, so what is covered here is the contract between
// a focused row and the change that reaches the file.

interface Innards {
	focusedBookmark: { path: number[]; title: string; pageNumber: number } | null;
	refocusBookmark: { title: string; pageNumber: number; file: unknown } | null;
	navPanel: { hidden: boolean } | null;
	navOutline: HTMLElement | null;
	currentFile: unknown;
	changeBookmark(change: BookmarkChange): void;
	applyBookmarkFocus(): void;
}

function onOutline(options: { focused?: boolean; panelOpen?: boolean } = {}) {
	const { view } = openPdfView();
	const changes: BookmarkChange[] = [];
	const innards = view as unknown as Innards;
	innards.navPanel = { hidden: options.panelOpen === false };
	innards.changeBookmark = (change) => changes.push(change);
	if (options.focused !== false) innards.focusedBookmark = { path: [1, 0], title: 'Two.a', pageNumber: 4 };
	return {
		changes,
		innards,
		rearrange: (how: BookmarkRearrange, checking = false) => view.rearrangeFocusedBookmark(how, checking),
	};
}

describe('rearranging the focused bookmark', () => {
	it('does not offer itself with no entry focused', () => {
		const panel = onOutline({ focused: false });
		expect(panel.rearrange({ kind: 'move', by: -1 }, true)).toBe(false);
		expect(panel.changes).toEqual([]);
	});

	it('does not offer itself with the outline panel closed', () => {
		const panel = onOutline({ panelOpen: false });
		expect(panel.rearrange({ kind: 'indent' }, true)).toBe(false);
		expect(panel.changes).toEqual([]);
	});

	// checkCallback asks twice: once to know whether to show the command,
	// once to run it. The asking must not move anything.
	it('changes nothing while only being asked', () => {
		const panel = onOutline();
		expect(panel.rearrange({ kind: 'move', by: 1 }, true)).toBe(true);
		expect(panel.changes).toEqual([]);
	});

	it('moves the focused entry up and down by its own path', () => {
		const up = onOutline();
		up.rearrange({ kind: 'move', by: -1 });
		expect(up.changes).toEqual([{ kind: 'move', path: [1, 0], expected: 'Two.a', by: -1 }]);

		const down = onOutline();
		down.rearrange({ kind: 'move', by: 1 });
		expect(down.changes).toEqual([{ kind: 'move', path: [1, 0], expected: 'Two.a', by: 1 }]);
	});

	it('indents and outdents the focused entry', () => {
		const indent = onOutline();
		indent.rearrange({ kind: 'indent' });
		expect(indent.changes).toEqual([{ kind: 'indent', path: [1, 0], expected: 'Two.a' }]);

		const outdent = onOutline();
		outdent.rearrange({ kind: 'outdent' });
		expect(outdent.changes).toEqual([{ kind: 'outdent', path: [1, 0], expected: 'Two.a' }]);
	});

	// Rewriting the file reloads the view and rebuilds the panel. Without
	// this the focus would be gone and a second keystroke would do nothing,
	// so an entry could only ever be moved one place at a time.
	it('asks for the focus back on the entry it moved', () => {
		const panel = onOutline();
		panel.rearrange({ kind: 'move', by: 1 });
		expect(panel.innards.refocusBookmark).toMatchObject({ title: 'Two.a', pageNumber: 4 });
	});

	// A request that was never met must not outlive the file it was made in.
	// Another PDF opened in the same leaf rebuilds the panel, and a row there
	// reading the same title on the same page is a different entry entirely.
	it('drops a pending focus request when another file is open', () => {
		const panel = onOutline();
		panel.rearrange({ kind: 'move', by: 1 });
		expect(panel.innards.refocusBookmark).not.toBeNull();

		panel.innards.navOutline = document.createElement('div');
		panel.innards.currentFile = { path: 'Notes/Another.pdf' };
		panel.innards.applyBookmarkFocus();
		expect(panel.innards.refocusBookmark).toBeNull();
	});
});
