import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist';
import { changeBookmarks, type BookmarkChange } from '../../src/pdf/outline';
import { MAX_OUTLINE_DEPTH } from '../../src/pdf/navigation';
import { applyPagePlan } from '../../src/pdf/pages';

async function blank(pages: number): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	for (let index = 0; index < pages; index++) doc.addPage([200 + index, 300]);
	return doc.save();
}

async function change(bytes: Uint8Array, step: BookmarkChange): Promise<Uint8Array> {
	const result = await changeBookmarks(bytes, step);
	if (result.kind !== 'changed') throw new Error(result.reason);
	return result.bytes;
}

interface Node {
	title: string;
	items: Node[];
}

// As a reader will see them: pdf.js is what the panel lists them with.
async function outline(bytes: Uint8Array): Promise<Node[]> {
	const pdf = await getDocument({ data: bytes.slice(), isEvalSupported: false, useWorkerFetch: false }).promise;
	const shape = (items: Node[] | null): Node[] => (items ?? []).map((item) => ({ title: item.title, items: shape(item.items) }));
	const result = shape(await pdf.getOutline());
	await pdf.destroy();
	return result;
}

const leaf = (title: string, items: Node[] = []): Node => ({ title, items });
const add = (title: string, pageNumber: number, inside: number[] | null = null): BookmarkChange => ({ kind: 'add', title, pageNumber, inside });

// A small outline to reorder: three chapters, the second with two sections
// under it.
async function chapters(): Promise<Uint8Array> {
	let bytes = await blank(6);
	bytes = await change(bytes, add('One', 1));
	bytes = await change(bytes, add('Two', 2));
	bytes = await change(bytes, add('Three', 3));
	bytes = await change(bytes, add('Two.a', 2, [1]));
	bytes = await change(bytes, add('Two.b', 2, [1]));
	return bytes;
}

describe('bookmarks', () => {
	it('adds them in page order, whatever order they are added in', async () => {
		let bytes = await blank(4);
		bytes = await change(bytes, add('Three', 3));
		bytes = await change(bytes, add('One', 1));
		bytes = await change(bytes, add('Four', 4));
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Three'), leaf('Four')]);
	});

	it('nests one under another and renames, with umlauts intact', async () => {
		let bytes = await blank(3);
		bytes = await change(bytes, add('Kapitel', 1));
		bytes = await change(bytes, add('Abschnitt', 2, [0]));
		bytes = await change(bytes, { kind: 'rename', path: [0, 0], expected: 'Abschnitt', title: 'Übung für später' });
		expect(await outline(bytes)).toEqual([leaf('Kapitel', [leaf('Übung für später')])]);
	});

	it('removes one and relinks its neighbours', async () => {
		let bytes = await blank(3);
		for (const [title, page] of [['A', 1], ['B', 2], ['C', 3]] as const) bytes = await change(bytes, add(title, page));
		bytes = await change(bytes, { kind: 'remove', path: [1], expected: 'B' });
		expect(await outline(bytes)).toEqual([leaf('A'), leaf('C')]);
		bytes = await change(bytes, { kind: 'remove', path: [0], expected: 'A' });
		bytes = await change(bytes, { kind: 'remove', path: [0], expected: 'C' });
		expect(await outline(bytes)).toEqual([]);
	});

	it('will not touch an entry that is no longer the one on the list', async () => {
		let bytes = await blank(2);
		bytes = await change(bytes, add('Real', 1));
		const result = await changeBookmarks(bytes, { kind: 'remove', path: [0], expected: 'Stale' });
		expect(result.kind).toBe('refused');
		expect(await outline(bytes)).toEqual([leaf('Real')]);
	});

	it('survives the pages moving, and goes with a deleted page', async () => {
		let bytes = await blank(3);
		bytes = await change(bytes, add('Keep', 1));
		bytes = await change(bytes, add('Lose', 2));
		const result = await applyPagePlan(bytes, [{ page: 3 }, { page: 1 }]);
		if (result.kind !== 'reordered') throw new Error(result.kind);
		expect(await outline(result.bytes)).toEqual([leaf('Keep')]);
	});

	it('keeps a folded entry folded when another is added', async () => {
		let bytes = await blank(3);
		bytes = await change(bytes, add('Folded', 1));
		bytes = await change(bytes, add('Inside', 1, [0]));
		const doc = await PDFDocument.load(bytes);
		const root = doc.context.lookup(doc.catalog.get(PDFName.of('Outlines')), PDFDict);
		const entry = doc.context.lookup(root.get(PDFName.of('First')), PDFDict);
		entry.set(PDFName.of('Count'), doc.context.obj(-1));
		bytes = await change(await doc.save(), add('After', 3));
		const out = await PDFDocument.load(bytes);
		const outRoot = out.context.lookup(out.catalog.get(PDFName.of('Outlines')), PDFDict);
		const first = out.context.lookup(outRoot.get(PDFName.of('First')), PDFDict);
		expect(first.get(PDFName.of('Count'))?.toString()).toBe('-1');
		expect(outRoot.get(PDFName.of('Count'))?.toString()).toBe('2');
	});
});

describe('reordering bookmarks', () => {
	it('moves one up past the sibling above it', async () => {
		const bytes = await change(await chapters(), { kind: 'move', path: [2], expected: 'Three', by: -1 });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Three'), leaf('Two', [leaf('Two.a'), leaf('Two.b')])]);
	});

	it('moves one down past the sibling below it', async () => {
		const bytes = await change(await chapters(), { kind: 'move', path: [0], expected: 'One', by: 1 });
		expect(await outline(bytes)).toEqual([leaf('Two', [leaf('Two.a'), leaf('Two.b')]), leaf('One'), leaf('Three')]);
	});

	// A chapter is moved with its sections, not out from under them.
	it('takes what is under an entry with it', async () => {
		const bytes = await change(await chapters(), { kind: 'move', path: [1], expected: 'Two', by: 1 });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Three'), leaf('Two', [leaf('Two.a'), leaf('Two.b')])]);
	});

	it('reorders within a level, leaving the rest of the tree alone', async () => {
		const bytes = await change(await chapters(), { kind: 'move', path: [1, 0], expected: 'Two.a', by: 1 });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Two', [leaf('Two.b'), leaf('Two.a')]), leaf('Three')]);
	});

	it('refuses to move the first one up, or the last one down', async () => {
		const bytes = await chapters();
		const up = await changeBookmarks(bytes, { kind: 'move', path: [0], expected: 'One', by: -1 });
		const down = await changeBookmarks(bytes, { kind: 'move', path: [2], expected: 'Three', by: 1 });
		expect(up.kind).toBe('refused');
		expect(down.kind).toBe('refused');
	});

	it('will not move an entry that is no longer the one on the list', async () => {
		const result = await changeBookmarks(await chapters(), { kind: 'move', path: [0], expected: 'Stale', by: 1 });
		expect(result.kind).toBe('refused');
	});
});

describe('the hierarchy of bookmarks', () => {
	it('indents one under the sibling above it, at the end of its children', async () => {
		const bytes = await change(await chapters(), { kind: 'indent', path: [2], expected: 'Three' });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Two', [leaf('Two.a'), leaf('Two.b'), leaf('Three')])]);
	});

	it('indents one that becomes the first child of a leaf', async () => {
		const bytes = await change(await chapters(), { kind: 'indent', path: [1], expected: 'Two' });
		expect(await outline(bytes)).toEqual([leaf('One', [leaf('Two', [leaf('Two.a'), leaf('Two.b')])]), leaf('Three')]);
	});

	it('refuses to indent the first of its level, having nothing to go under', async () => {
		const result = await changeBookmarks(await chapters(), { kind: 'indent', path: [0], expected: 'One' });
		expect(result.kind).toBe('refused');
	});

	it('outdents one to sit after what it was under', async () => {
		const bytes = await change(await chapters(), { kind: 'outdent', path: [1, 0], expected: 'Two.a' });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Two', [leaf('Two.b')]), leaf('Two.a'), leaf('Three')]);
	});

	// The last one out leaves its parent a leaf, with no empty /First left
	// behind to make a reader show a twisty that opens on nothing.
	it('leaves a parent childless when its last child is outdented', async () => {
		let bytes = await change(await chapters(), { kind: 'outdent', path: [1, 0], expected: 'Two.a' });
		bytes = await change(bytes, { kind: 'outdent', path: [1, 0], expected: 'Two.b' });
		expect(await outline(bytes)).toEqual([leaf('One'), leaf('Two'), leaf('Two.b'), leaf('Two.a'), leaf('Three')]);
	});

	it('refuses to outdent one already at the top level', async () => {
		const result = await changeBookmarks(await chapters(), { kind: 'outdent', path: [0], expected: 'One' });
		expect(result.kind).toBe('refused');
	});

	// Indented past the depth the panel walks, an entry would simply vanish
	// from the list it was being rearranged in.
	it('refuses to indent deeper than the outline is read', async () => {
		let bytes = await blank(2);
		bytes = await change(bytes, add('d0', 1));
		const path: number[] = [0];
		for (let depth = 1; depth <= MAX_OUTLINE_DEPTH; depth++) {
			bytes = await change(bytes, add(`d${depth}`, 1, [...path]));
			path.push(0);
		}
		// The deepest entry sits at the limit; a sibling beside it cannot be
		// pushed under it.
		bytes = await change(bytes, add('beside', 1, path.slice(0, -1)));
		const result = await changeBookmarks(bytes, { kind: 'indent', path: [...path.slice(0, -1), 1], expected: 'beside' });
		expect(result.kind).toBe('refused');
	});

	it('keeps the counts a reader folds by in step', async () => {
		const bytes = await change(await chapters(), { kind: 'indent', path: [2], expected: 'Three' });
		const doc = await PDFDocument.load(bytes);
		const root = doc.context.lookup(doc.catalog.get(PDFName.of('Outlines')), PDFDict);
		// One, Two, and Two's three children.
		expect(root.get(PDFName.of('Count'))?.toString()).toBe('5');
	});
});
