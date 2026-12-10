/**
 * The user's card library as reactive state. One store holds the list as the
 * server answered it, and the server's answer to a change (which is
 * authoritative) is merged into it. The open card's detail shows a change at
 * once with an optimistic value of its own (CardDetail).
 */
import type { CardEntry, LibraryResponse } from '@shared/api';
import {
	type Accessor,
	action,
	createContext,
	createOptimistic,
	createStore,
	onFlush,
	onSettled,
	reconcile,
} from 'solid-js';
import { api } from './api.ts';
import { markPainted } from './marks.ts';

export interface Library {
	/** What the server holds. */
	cards: Accessor<CardEntry[]>;
	/** The list is loading: the first time, or again after an import. A failed first load reaches App's `Errored`. */
	loading: Accessor<boolean>;
	refetch: () => void;
	/** Load the list again the quiet way a return to the app does (`createReload`). */
	reload: () => void;
	/** Insert or replace a card in place. */
	upsert: (card: CardEntry) => void;
	remove: (cardId: string) => void;
}

/** Insert or replace a card in place, keeping the object of a card already held. */
const put = (card: CardEntry) => (list: CardEntry[]) => {
	const held = list.find((c) => c.card_id === card.card_id);
	if (held) reconcile(card, 'card_id')(held);
	else list.unshift(card);
};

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

export function createLibrary(): Library {
	/**
	 * The list as the server answers it: loaded the first time by the store itself, and every later time
	 * (a return to the app, an import) written by its setter, reconciled by card id, so that a list loaded
	 * again keeps each card's own object, as query libraries do. A card that did not change is left as it
	 * is, and one that did is changed in place, so nothing on screen is drawn again but what changed: not
	 * the grid's tiles, not an open card's sheet (Phase 6, decision 24). Until the first answer the seed
	 * stands, an empty list not yet loaded, so that nothing waits for it.
	 */
	const [held, setHeld] = createStore(
		async () => {
			const list = (await api.library()).cards;
			markPainted('library:shown');
			return { list, loaded: true };
		},
		{ list: [] as CardEntry[], loaded: false },
		{ key: 'card_id', seedLoadingValue: true },
	);
	const set = (change: (list: CardEntry[]) => void) => {
		setHeld((draft) => {
			change(draft.list);
		});
		markPainted('library:shown');
	};
	const replace = (list: CardEntry[]) => set(reconcile(list, 'card_id'));
	/**
	 * Loading again after an import: the answer written by the setter's keyed `reconcile`, as a return to the
	 * app writes it, in an action whose optimistic flag reads "loading" until it lands. A load that fails
	 * leaves the list as it was.
	 */
	const [reloading, setReloading] = createOptimistic(false);
	const reloadAll = action(function* () {
		setReloading(true);
		try {
			const { cards: list }: LibraryResponse = yield api.library();
			replace(list);
		} catch {
			// What is on screen stays; the next return to the app loads it again.
		}
	});
	const fresh = createReload(async () => (await api.library()).cards, replace);
	// The tab or the app shown again, or the window focused again.
	onSettled(() => {
		const onVisible = () => {
			if (document.visibilityState === 'visible') void fresh.reload();
		};
		const onFocus = () => void fresh.reload();
		document.addEventListener('visibilitychange', onVisible);
		window.addEventListener('focus', onFocus);
		return () => {
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener('focus', onFocus);
		};
	});
	return {
		cards: () => held.list,
		loading: () => !held.loaded || reloading(),
		refetch: () => {
			fresh.changed(); // after an import: its own load is the one that counts
			// Its own update, after what the import wrote, which would otherwise wait for the load (`onFlush`).
			onFlush(() => void reloadAll());
		},
		reload: () => void fresh.reload(),
		upsert: (card) => {
			fresh.changed();
			set(put(card));
		},
		remove: (cardId) => {
			fresh.changed();
			// Spliced out: a filtered list written over this one would make the next reconcile redraw every row.
			set((list) => {
				const i = list.findIndex((c) => c.card_id === cardId);
				if (i >= 0) list.splice(i, 1);
			});
		},
	};
}

/** Read with `useContext`, which throws when no provider is above (the context has no default). */
export const LibraryContext = createContext<Library>();
