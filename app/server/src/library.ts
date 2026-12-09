/**
 * The library's one rule: a printing + foil lives in exactly one row.
 *
 * The database enforces it (a unique index over printing + foil, see
 * `db.ts`), so adding is a single upsert: counts add and the survivor takes
 * the newest added date. What the database cannot do is move a photo, so
 * this service sits above the store for the cases that involve one: a
 * scan's photo when it folds into a card without one, a photo following a
 * row that folds after an edit, and the one-time fold of rows written
 * before the rule existed. Imports fold on the same key in `moxfield.ts`.
 */
import type { UpdateCardRequest } from '../../shared/api.ts';
import type { CardStore, NewCard, StoredCard } from './db.ts';
import { notFound } from './errors.ts';
import type { ImageStore } from './images.ts';

export interface Added {
	card: StoredCard;
	/** The copy was added to a card already in the library. */
	merged: boolean;
}

export class Library {
	readonly #cards: CardStore;
	readonly #images: ImageStore;

	constructor(cards: CardStore, images: ImageStore) {
		this.#cards = cards;
		this.#images = images;
	}

	get(cardId: string): StoredCard | null {
		return this.#cards.get(cardId);
	}

	hasPhoto(cardId: string): boolean {
		return this.#images.has(cardId);
	}

	/** The card holding this printing + foil, other than `except`. */
	find(scryfallId: string, foil: boolean, except?: string): StoredCard | undefined {
		return this.#cards.findDuplicates(scryfallId, foil).find((c) => c.card_id !== except);
	}

	/** Insert, or fold into the card that already holds this printing + foil. */
	add(card: NewCard): Added {
		return this.#cards.upsert(card);
	}

	/**
	 * A scan: store its photo, then add the row (or fold). The photo comes
	 * first, so a write that fails leaves nothing behind: no copy was added
	 * and there is nothing to undo. A card that already has a photo keeps
	 * it and only gains the copy. If the row cannot be added, the photo
	 * just written is removed again.
	 */
	async addScan(card: NewCard, photo: Uint8Array): Promise<Added> {
		// The card that will hold this copy: the one owning the printing + foil, or the new one.
		const holder = this.find(card.scryfall_id, card.foil)?.card_id ?? card.card_id;
		const wrote = !this.#images.has(holder);
		if (wrote) await this.#images.write(holder, photo);
		let added: Added;
		try {
			added = this.add(card);
		} catch (err) {
			if (wrote) await this.#images.remove(holder);
			throw err;
		}
		// Another scan of the same new printing got in first, and this copy folded into its card.
		if (added.card.card_id !== holder) await this.#movePhoto(holder, added.card.card_id);
		return added;
	}

	/**
	 * Apply a change. If it would move the card onto a printing + foil
	 * another card already holds, the card folds into that one instead
	 * (the index would refuse the plain update). Returns the row now
	 * holding the copies, which may not be `cardId`.
	 */
	async change(cardId: string, patch: UpdateCardRequest): Promise<StoredCard> {
		const { survivor, folded } = this.#cards.transaction(() => {
			const current = this.#cards.get(cardId);
			if (!current) throw notFound(`Card ${cardId} not found`);
			const next = { ...current, ...patch };
			const twin = this.find(next.scryfall_id, next.foil, cardId);
			if (!twin) return { survivor: this.#cards.update(cardId, patch), folded: false };
			if (patch.count_change !== undefined) this.#cards.update(cardId, { count_change: patch.count_change });
			return { survivor: this.#cards.merge(twin.card_id, cardId), folded: true };
		});
		if (folded) await this.#movePhoto(cardId, survivor.card_id);
		return survivor;
	}

	/** Remove a card and its photo. `false` if it does not exist. */
	async remove(cardId: string): Promise<boolean> {
		if (!this.#cards.delete(cardId)) return false;
		await this.#images.remove(cardId);
		return true;
	}

	/**
	 * One-time fold of rows written before the database enforced the rule.
	 * The oldest row survives with the newest added date. Returns how many
	 * rows were folded away; the caller then enforces the rule.
	 */
	async dedupeAll(): Promise<number> {
		const groups = new Map<string, StoredCard[]>();
		for (const c of this.#cards.list()) {
			// A row without a printing, from a database older than that rule: it is nobody's duplicate.
			if (!c.scryfall_id) continue;
			const key = `${c.scryfall_id}|${c.foil ? 1 : 0}`;
			const list = groups.get(key);
			if (list) list.push(c);
			else groups.set(key, [c]);
		}
		let folded = 0;
		for (const rows of groups.values()) {
			if (rows.length < 2) continue;
			const keep = rows[rows.length - 1]!; // list() is newest first
			for (const extra of rows.slice(0, -1)) {
				this.#cards.transaction(() => this.#cards.merge(keep.card_id, extra.card_id));
				await this.#movePhoto(extra.card_id, keep.card_id);
				folded++;
			}
		}
		return folded;
	}

	/** After a fold: the survivor keeps its photo, or inherits the folded row's. */
	async #movePhoto(from: string, to: string): Promise<void> {
		if (!this.#images.has(from)) return;
		if (!this.#images.has(to)) await this.#images.copy(from, to);
		await this.#images.remove(from);
	}
}
