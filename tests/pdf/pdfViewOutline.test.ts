// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { BookmarkChange } from '../../src/pdf/outline';
import { canRearrange, type BookmarkRearrange } from '../../src/pdfView';
import { openPdfView } from '../harness/pdfView';
import { installSurfaceStubs } from '../harness/surface';

// What the palette's "Move bookmark up/down", "Indent" and "Outdent" act on:
// the outline entry the panel has focus on. The panel itself needs a loaded
// pdf.js document to build, so what is covered here is the contract between
// a focused row and the change that reaches the file.

interface Innards {
	currentPageNumber: number;
	markCurrentChapter(): void;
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
	if (options.focused !== false) innards.focusedBookmark = { path: [1, 1], title: 'Two.a', pageNumber: 4 };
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
		expect(up.changes).toEqual([{ kind: 'move', path: [1, 1], expected: 'Two.a', by: -1 }]);

		const down = onOutline();
		down.rearrange({ kind: 'move', by: 1 });
		expect(down.changes).toEqual([{ kind: 'move', path: [1, 1], expected: 'Two.a', by: 1 }]);
	});

	it('indents and outdents the focused entry', () => {
		const indent = onOutline();
		indent.rearrange({ kind: 'indent' });
		expect(indent.changes).toEqual([{ kind: 'indent', path: [1, 1], expected: 'Two.a' }]);

		const outdent = onOutline();
		outdent.rearrange({ kind: 'outdent' });
		expect(outdent.changes).toEqual([{ kind: 'outdent', path: [1, 1], expected: 'Two.a' }]);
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

// Which outline entry is marked as the one being read. The list used to be
// in page order always, so the last row at or before the page was the right
// one; rearranging an outline breaks that, and the mark has to go by page.
describe('marking the chapter being read', () => {
	function panelShowing(pages: number[], readingPage: number): string | null {
		// addClass and removeClass are the app's own additions to Element, not
		// standard DOM, so jsdom has to be given them.
		installSurfaceStubs();
		const { view } = openPdfView();
		const innards = view as unknown as Innards;
		const host = document.createElement('div');
		for (const page of pages) {
			const row = host.appendChild(document.createElement('button'));
			row.className = 'inkling-nav-entry';
			row.dataset.page = String(page);
		}
		innards.navOutline = host;
		innards.navPanel = { hidden: false };
		innards.currentPageNumber = readingPage;
		innards.markCurrentChapter();
		return host.querySelector<HTMLElement>('.is-current')?.dataset.page ?? null;
	}

	it('marks the last entry at or before the page, in a page-ordered outline', () => {
		expect(panelShowing([1, 20, 30], 35)).toBe('30');
		expect(panelShowing([1, 20, 30], 25)).toBe('20');
	});

	// What rearranging an outline makes possible: chapter three moved to the
	// top. Reading page 35 is still reading chapter three, wherever its entry
	// now sits in the list.
	it('marks by page, not by position, in a rearranged outline', () => {
		expect(panelShowing([30, 1, 20], 35)).toBe('30');
		expect(panelShowing([30, 1, 20], 25)).toBe('20');
	});

	it('prefers the last of several entries on the page being read', () => {
		expect(panelShowing([1, 10, 10], 10)).toBe('10');
	});

	it('marks nothing when every entry is further on', () => {
		expect(panelShowing([5, 9], 2)).toBeNull();
	});
});

// Which of the four a given entry can actually take. The menu greys the rest
// out and the commands decline them, so an action that cannot work is never
// offered — this is the single answer both ask.
describe('whether a rearrangement is possible at all', () => {
	const up: BookmarkRearrange = { kind: 'move', by: -1 };
	const down: BookmarkRearrange = { kind: 'move', by: 1 };
	const indent: BookmarkRearrange = { kind: 'indent' };
	const outdent: BookmarkRearrange = { kind: 'outdent' };

	// Indenting means becoming a child of the entry above at the same level.
	// Every "Kicking the Tires" in Black Hat Python is an only child, which is
	// what made this worth showing rather than refusing after the fact.
	it('refuses to indent or move up the first entry of its level', () => {
		expect(canRearrange([0], indent)).toBe(false);
		expect(canRearrange([0], up)).toBe(false);
		expect(canRearrange([3, 0], indent)).toBe(false);
		expect(canRearrange([3, 0], up)).toBe(false);
	});

	it('allows both for an entry with a sibling above it', () => {
		expect(canRearrange([1], indent)).toBe(true);
		expect(canRearrange([1], up)).toBe(true);
		expect(canRearrange([3, 2], indent)).toBe(true);
	});

	it('refuses to outdent an entry already at the top level', () => {
		expect(canRearrange([0], outdent)).toBe(false);
		expect(canRearrange([5], outdent)).toBe(false);
	});

	it('allows outdenting anything nested', () => {
		expect(canRearrange([0, 0], outdent)).toBe(true);
		expect(canRearrange([2, 1, 0], outdent)).toBe(true);
	});

	// Whether an entry is last cannot be told from its path: one whose
	// destination does not resolve holds its place in the file while being
	// left out of the panel. outline.ts refuses it if it turns out to be last.
	it('always offers moving down, which only the file can answer', () => {
		expect(canRearrange([0], down)).toBe(true);
		expect(canRearrange([9, 9], down)).toBe(true);
	});
});

describe('commands decline what cannot be applied', () => {
	it('does not offer indenting the first entry of its level', () => {
		const panel = onOutline();
		panel.innards.focusedBookmark = { path: [2, 0], title: 'Kicking the Tires', pageNumber: 41 };
		expect(panel.rearrange({ kind: 'indent' }, true)).toBe(false);
		expect(panel.rearrange({ kind: 'move', by: -1 }, true)).toBe(false);
		expect(panel.changes).toEqual([]);
	});

	it('does not offer outdenting a top-level entry', () => {
		const panel = onOutline();
		panel.innards.focusedBookmark = { path: [1], title: 'Chapter 2', pageNumber: 31 };
		expect(panel.rearrange({ kind: 'outdent' }, true)).toBe(false);
	});

	it('still offers what can be applied', () => {
		const panel = onOutline();
		panel.innards.focusedBookmark = { path: [2, 6], title: 'Building a TCP Proxy', pageNumber: 42 };
		expect(panel.rearrange({ kind: 'indent' }, true)).toBe(true);
		expect(panel.rearrange({ kind: 'outdent' }, true)).toBe(true);
	});
});
