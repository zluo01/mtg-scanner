/** `GET /api/export`: the card names each layout carries, and the empty library. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv } from '../src/csv.ts';
import { CardCatalog } from '../src/metadata.ts';
import { meta } from './helpers.ts';
import { harness } from './http-harness.ts';

const KONGMING = 'Kongming, "Sleeping Dragon"';
/** A catalog holding one double-faced printing (a row per face, same id, set and number) and one awkward name. */
const twoFaced = () =>
	new CardCatalog([
		meta({ scryfall_id: 'sf-dfc', name: 'Fell the Profane', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'sf-dfc', name: 'Fell Mire', set_code: 'mh3', collector_number: '244' }),
		meta({ scryfall_id: 'sf-kong', name: KONGMING, set_code: 'ptk', collector_number: '4' }),
	]);

const exportLines = async (h: Awaited<ReturnType<typeof harness>>, query = '') => {
	const res = await h.app.request(`/api/export${query}`);
	assert.equal(res.status, 200);
	const text = await res.text();
	return { text, lines: text.trimEnd().split('\n') };
};

test('Moxfield export: "Front // Back" for two-faced cards, and quotes inside a name doubled', async () => {
	const h = await harness({ catalog: twoFaced() });
	try {
		await h.add('d1', false, 'sf-dfc');
		await h.add('k1', false, 'sf-kong');

		const mox = await exportLines(h, '?format=moxfield');
		const names = parseCsv(mox.text)
			.slice(1)
			.map((row) => row[2]);
		assert.deepEqual(names.sort(), ['Fell the Profane // Fell Mire', KONGMING]);
		// On the wire the quotes inside a name are doubled.
		assert.ok(
			mox.lines.some((line) => line.startsWith('"1","1","Kongming, ""Sleeping Dragon""",')),
			mox.text,
		);
	} finally {
		await h.cleanup();
	}
});

test('the full export keeps the stored front-face name of a two-faced card', async () => {
	const h = await harness({ catalog: twoFaced() });
	try {
		await h.add('d1', false, 'sf-dfc');
		const full = await exportLines(h);
		assert.ok(
			full.lines.some((line) => line.startsWith('Fell the Profane,mh3,')),
			full.text,
		);
	} finally {
		await h.cleanup();
	}
});

test('an empty library exports the header line only, in both layouts', async () => {
	const h = await harness();
	try {
		const full = await exportLines(h);
		assert.equal(
			full.text,
			'name,set_code,set_name,collector_number,rarity,artist,colors,mana_value,foil,count,' +
				'scryfall_id,card_id,created_at\n',
		);
		const mox = await exportLines(h, '?format=moxfield');
		assert.equal(
			mox.text,
			'"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified",' +
				'"Collector Number","Alter","Proxy","Purchase Price"\n',
		);
	} finally {
		await h.cleanup();
	}
});
