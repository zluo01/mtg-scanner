/**
 * The scans waiting in the scanner, and their rules (Phase 5, the scanner). Every photo taken joins the
 * list in the order it was taken and is worked on in that order: the browser finds and straightens its
 * card (`cut`), then the server identifies it (`identify`). One photo is worked on in the browser at a time
 * and one identify request is on its way at a time, so a device never asks the server for more than one
 * scan at once; the browser goes on to the next photo while the server identifies the one before. Nothing
 * here stores anything: a scan is stored only by its Add.
 *
 * Plain functions over an immutable list, with the work handed in, so that the rules are tested without a
 * browser (`web/test/scan-queue.test.ts`).
 */
import type { IdentifyResponse, ScryfallCard } from '@shared/api';

/** A card cut out of a photo: the 488x680 JPEG, its object URL, and the id the card will get. */
export interface CutOut {
	cardId: string;
	jpeg: Blob;
	previewUrl: string;
}

/**
 * Where a scan is: its photo waiting to be worked on, its card being found, its card cut out and waiting
 * for its identify, being identified, identified; or no card found, more than one, or failed.
 */
export type Stage =
	| 'waiting'
	| 'finding'
	| 'cut'
	| 'identifying'
	| 'identified'
	| 'no-card'
	| 'several'
	| 'failed';

export interface Scan {
	/** The scan's place in the session, from 1. */
	readonly key: number;
	readonly stage: Stage;
	/** The photo, until its card is cut out: then it is let go. */
	readonly photo: Blob | null;
	readonly card: CutOut | null;
	/** The server's answer. */
	readonly result: IdentifyResponse | null;
	/** Why it failed. */
	readonly error: string | null;
	/** Set from the scanner's switch when the photo was taken; the review changes it. */
	readonly foil: boolean;
	/** The printing the person picked in the review. */
	readonly chosen: ScryfallCard | null;
	/** Its Add is on its way: set when Add is sent, cleared if it fails; once it succeeds the scan goes. */
	readonly adding: boolean;
}

/** What a scan is, as the list says it. */
export type Kind = 'identifying' | 'match' | 'guess' | 'none' | 'chosen' | 'no-card' | 'several' | 'failed';

export function kindOf(scan: Scan): Kind {
	switch (scan.stage) {
		case 'no-card':
		case 'several':
		case 'failed':
			return scan.stage;
		case 'identified':
			if (scan.chosen) return 'chosen';
			if (scan.result?.confidence === 'CONFIDENT') return 'match';
			return scan.result?.confidence === 'AMBIGUOUS' ? 'guess' : 'none';
		default:
			return 'identifying';
	}
}

/** The printing a scan stands for: the one picked, else the server's first unless it matched nothing. */
export function printingOf(scan: Scan): ScryfallCard | null {
	if (scan.chosen) return scan.chosen;
	const top = scan.result?.candidates[0];
	return !top || scan.result?.confidence === 'NO_MATCH' ? null : top;
}

/**
 * What "Add N" takes: a match, or a scan whose card the person chose, unless its Add is already on its way.
 * A best guess needs its own look.
 */
export const addable = (scan: Scan): boolean => {
	const kind = kindOf(scan);
	return (kind === 'match' || kind === 'chosen') && !scan.adding;
};

/** The photos in the list, and how many of them are still being worked on. */
export function counts(list: readonly Scan[]): { photos: number; working: number } {
	return { photos: list.length, working: list.filter((s) => kindOf(s) === 'identifying').length };
}

export interface QueueWork {
	/** Find the card in a photo: how many cards were found, and the card cut out when there is one. */
	cut: (photo: Blob) => Promise<{ found: number; card: CutOut | null }>;
	identify: (jpeg: Blob) => Promise<IdentifyResponse>;
	/** A cut-out no longer kept (its object URL is let go). */
	release: (card: CutOut) => void;
	/** The list has changed. */
	changed: (list: readonly Scan[]) => void;
	/** A scan's work has ended: its result, or why there is none, is in the list. */
	settled?: (scan: Scan) => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

export function createScanQueue(work: QueueWork) {
	let list: readonly Scan[] = [];
	let taken = 0;
	let finding = false;
	let identifying = false;

	const find = (key: number) => list.find((s) => s.key === key);
	/** Change a scan still in the list; tells the list's change. */
	const put = (key: number, change: Partial<Scan>): Scan | undefined => {
		const held = find(key);
		if (!held) return undefined;
		const scan = { ...held, ...change };
		list = list.map((s) => (s.key === key ? scan : s));
		work.changed(list);
		return scan;
	};
	const ended = (scan: Scan | undefined) => {
		if (scan) work.settled?.(scan);
	};

	/** Start what may start: the first photo waiting, the first card cut out, each in its own lane. */
	const pump = () => {
		const waiting = finding ? undefined : list.find((s) => s.stage === 'waiting');
		if (waiting) void cutOut(waiting);
		const cut = identifying ? undefined : list.find((s) => s.stage === 'cut');
		if (cut) void ask(cut);
	};

	const cutOut = async (scan: Scan) => {
		finding = true;
		put(scan.key, { stage: 'finding' });
		try {
			const { found, card } = await work.cut(scan.photo!);
			if (!find(scan.key)) {
				if (card) work.release(card);
			} else if (card) {
				put(scan.key, { stage: 'cut', card, photo: null });
			} else {
				ended(put(scan.key, { stage: found === 0 ? 'no-card' : 'several', photo: null }));
			}
		} catch (err) {
			// The photo is kept: Try again looks for its card again.
			ended(put(scan.key, { stage: 'failed', error: message(err) }));
		} finally {
			finding = false;
			pump();
		}
	};

	const ask = async (scan: Scan) => {
		identifying = true;
		put(scan.key, { stage: 'identifying' });
		try {
			const result = await work.identify(scan.card!.jpeg);
			ended(put(scan.key, { stage: 'identified', result }));
		} catch (err) {
			ended(put(scan.key, { stage: 'failed', error: message(err) }));
		} finally {
			// A scan discarded meanwhile is not in the list: its answer is dropped. Only now, with no request
			// on its way, may the next one go.
			identifying = false;
			pump();
		}
	};

	const remove = (keys: number[]) => {
		const going = list.filter((s) => keys.includes(s.key));
		if (going.length === 0) return;
		list = list.filter((s) => !keys.includes(s.key));
		for (const s of going) if (s.card) work.release(s.card);
		work.changed(list);
	};

	return {
		list: () => list,
		/** A photo taken: it joins the end of the list. */
		take(photo: Blob, foil: boolean) {
			taken++;
			list = [
				...list,
				{
					key: taken,
					stage: 'waiting',
					photo,
					card: null,
					result: null,
					error: null,
					foil,
					chosen: null,
					adding: false,
				},
			];
			work.changed(list);
			pump();
		},
		/** A failed scan worked on again: its cut-out sent again, or its card looked for again. */
		retry(key: number) {
			const scan = find(key);
			if (scan?.stage !== 'failed') return;
			put(key, { stage: scan.card ? 'cut' : 'waiting', error: null });
			pump();
		},
		choose: (key: number, printing: ScryfallCard) => void put(key, { chosen: printing }),
		setFoil: (key: number, foil: boolean) => void put(key, { foil }),
		/**
		 * A scan's Add, `send` making the request. While it is on its way the scan is marked as being added,
		 * and another Add of it, from wherever, sends nothing and resolves undefined. Added, the scan leaves
		 * the list; failed, it stays as it was and the failure is passed on.
		 */
		async add<T>(key: number, send: (scan: Scan) => Promise<T>): Promise<T | undefined> {
			const scan = find(key);
			if (!scan || scan.adding) return undefined;
			put(key, { adding: true });
			try {
				const added = await send(scan);
				remove([key]);
				return added;
			} catch (err) {
				put(key, { adding: false });
				throw err;
			}
		},
		/** Scans taken out of the list; the answer of one still in work is dropped. */
		remove: (...keys: number[]) => remove(keys),
	};
}
