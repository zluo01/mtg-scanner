-- The library. One row per card: what identifies it and what the user chose.
-- Everything else about a printing is attached at read time from the index
-- metadata (metadata.ts), never stored twice.
CREATE TABLE IF NOT EXISTS cards (
	card_id          TEXT PRIMARY KEY,
	scryfall_id      TEXT,
	name             TEXT NOT NULL,
	set_code         TEXT,
	collector_number TEXT,
	foil             INTEGER NOT NULL DEFAULT 0,
	count            INTEGER NOT NULL DEFAULT 1,
	created_at       TEXT NOT NULL,
	updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_scryfall_id ON cards (scryfall_id);
-- Every card has a printing. The column predates the rule and SQLite cannot
-- add NOT NULL to an existing column, so the rule is two triggers, which a
-- database from before the rule gets the next time it is opened.
CREATE TRIGGER IF NOT EXISTS cards_printing_on_insert BEFORE INSERT ON cards
WHEN NEW.scryfall_id IS NULL
BEGIN SELECT RAISE(ABORT, 'a card needs a printing'); END;
CREATE TRIGGER IF NOT EXISTS cards_printing_on_update BEFORE UPDATE OF scryfall_id ON cards
WHEN NEW.scryfall_id IS NULL
BEGIN SELECT RAISE(ABORT, 'a card needs a printing'); END;
