/**
 * The user's card library as reactive state. One resource holds the list;
 * mutations patch it locally for instant feedback and the server response
 * (which is authoritative) is merged back in.
 */
import type { CardEntry } from '@shared/api';
import { type Accessor, createContext, createResource, onCleanup, type Signal, useContext } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { api } from './api.ts';
import { markPainted } from './marks.ts';

export interface Library {
	cards: Accessor<CardEntry[]>;
	loading: Accessor<boolean>;
	error: Accessor<unknown>;
	refetch: () => void;
	/** Load the list again the quiet way a return to the app does (`createReload`). */
	reload: () => void;
	/** Insert or replace a card in place. */
	upsert: (card: CardEntry) => void;
	remove: (cardId: string) => void;
}

/**
 * Loading the list again when the app comes back into view (Phase 6,
 * decision 24), as query libraries do: one load at a time, and nothing on
 * screen changes until it arrives. A load that fails leaves the list as it
 * was. A change made on this screen while the load is on its way wins: the
 * load is dropped, and the change's own answer from the server stands.
 */
export function createReload(load: () => Promise<CardEntry[]>, apply: (cards: CardEntry[]) => void) {
	let changes = 0;
	let loading = false;
	return {
		/** A change was made on this screen. */
		changed: () => void changes++,
		reload: async () => {
			if (loading) return;
			performance.mark('return-reload:taken');
			loading = true;
			const at = changes;
			try {
				const cards = await load();
				if (changes === at) apply(cards);
			} catch {
				// What is on screen stays; the next return to the app tries again.
			} finally {
				loading = false;
			}
		},
	};
}

/**
 * Where the resource keeps the list: a store, reconciled by card id (Solid's
 * `storage` option), so that a list loaded again keeps each card's own
 * object, as query libraries do. A card that did not change is left as it
 * is, and one that did is changed in place, so nothing on screen is drawn
 * again but what changed: not the grid's tiles, not an open card's sheet
 * (Phase 6, decision 24).
 */
function keptByCardId(initial: CardEntry[] | undefined): Signal<CardEntry[] | undefined> {
	const [store, setStore] = createStore({ list: initial });
	const set = (next: CardEntry[] | ((prev: CardEntry[] | undefined) => CardEntry[])) => {
		const list = typeof next === 'function' ? next(unwrap(store.list)) : next;
		setStore('list', reconcile(list, { key: 'card_id' }));
		markPainted('library:shown');
		return store.list;
	};
	return [() => store.list, set] as Signal<CardEntry[] | undefined>;
}

export function createLibrary(): Library {
	const [cards, { refetch, mutate }] = createResource<CardEntry[]>(async () => (await api.library()).cards, {
		initialValue: [],
		storage: keptByCardId,
	});
	const fresh = createReload(
		async () => (await api.library()).cards,
		(list) => mutate(list),
	);
	// The tab or the app shown again, or the window focused again.
	const onVisible = () => {
		if (document.visibilityState === 'visible') void fresh.reload();
	};
	const onFocus = () => void fresh.reload();
	document.addEventListener('visibilitychange', onVisible);
	window.addEventListener('focus', onFocus);
	onCleanup(() => {
		document.removeEventListener('visibilitychange', onVisible);
		window.removeEventListener('focus', onFocus);
	});
	return {
		cards: () => cards() ?? [],
		loading: () => cards.loading,
		error: () => cards.error,
		refetch: () => {
			fresh.changed(); // after an import: its own load is the one that counts
			void refetch();
		},
		reload: () => void fresh.reload(),
		upsert: (card) => {
			fresh.changed();
			mutate((list = []) => {
				const i = list.findIndex((c) => c.card_id === card.card_id);
				if (i < 0) return [card, ...list];
				const next = list.slice();
				next[i] = card;
				return next;
			});
		},
		remove: (cardId) => {
			fresh.changed();
			mutate((list = []) => list.filter((c) => c.card_id !== cardId));
		},
	};
}

export const LibraryContext = createContext<Library>();

export function useLibrary(): Library {
	const lib = useContext(LibraryContext);
	if (!lib) throw new Error('useLibrary must be used inside LibraryContext');
	return lib;
}
