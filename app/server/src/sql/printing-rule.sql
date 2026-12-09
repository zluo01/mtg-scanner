-- The library's one rule, stated to the database: a printing + foil lives in
-- exactly one row. upsert.sql folds through this index, and names its WHERE
-- clause, which dates from when a row could lack a printing. A database written before the rule existed is folded
-- once at startup (Library.dedupeAll) before this runs.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cards_printing
	ON cards (scryfall_id, foil)
	WHERE scryfall_id IS NOT NULL;
