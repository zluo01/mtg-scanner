import fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { bounded, importCards, indexOf, printing, request, rows, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test } from '../harness/web.ts';

/** Four cards: a double-faced one, a collector number with a star, and a foil. */
const LIBRARY = `Count,Name,Edition,Collector Number,Foil
3,Azusa's Many Journeys // Likeness of the Seeker,neo,172,
1,Inferno Titan,m11,146,
2,Colossus of Sardia,10e,317★,
1,Kor Outfitter,zen,21,foil
`;
const CARDS = [
	['neo', '172', 3, false],
	['m11', '146', 1, false],
	['10e', '317★', 2, false],
	['zen', '21', 1, true],
] as const;

/**
 * Settings opened by the gear; one of its export links pressed; the file the browser saved, and the
 * sheet. "The sheet stays" is a look at something that must not happen, so what the press set going
 * is run out first (`runClockOut`, README, "Where the expectation is that something does not
 * happen"). The press reaches only an `<a href download>` in `SettingsSheet.tsx`: no handler of the
 * app's, so the browser saves the file and the page sets going nothing but the link's own CSS
 * transition (`buttonClass`), which a turn waits for; nothing the turns do not wait for (no SVG or
 * shadow-root animation, no endless one in the sheet, no smooth scroll, no worker or `postTask`).
 */
async function exported(
	page: Page,
	link: 'Moxfield CSV' | 'Full CSV',
): Promise<{ text: string; sheet: Locator }> {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const sheet = page.getByRole('dialog', { name: 'Settings' });
	await page.clock.install();
	const saved = page.waitForEvent('download');
	await press(sheet.getByRole('link', { name: link }));
	const file = await bounded('the download', (await saved).path());
	await runClockOut(page);
	return { text: fs.readFileSync(file, 'utf8'), sheet };
}

/** The file's rows as records by column name (RFC 4180 quoting). */
function records(text: string): Record<string, string>[] {
	const cells = (line: string) =>
		[...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) =>
			m[1]!.startsWith('"') ? m[1]!.slice(1, -1).replaceAll('""', '"') : m[1]!,
		);
	const [head, ...lines] = text.split('\n').filter(Boolean);
	const columns = cells(head!);
	return lines.map((line) => Object.fromEntries(cells(line).map((v, i) => [columns[i], v])));
}

/** What the server exports itself, read straight from it. */
const serverExport = async (server: Server, format: 'full' | 'moxfield') =>
	(await request(server, `/api/export?format=${format}`)).body as string;

// The export links exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.settings.export.moxfield.empty-library at ${vp}: "Moxfield CSV" saves the Moxfield export, here its header alone; the sheet stays`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { text, sheet } = await exported(page, 'Moxfield CSV');

		expect(text, "the server's Moxfield export").toBe(await serverExport(server, 'moxfield'));
		expect(records(text), 'no card').toEqual([]);
		expect(text.split('\n')[0], 'the columns a Moxfield collection is read by').toMatch(
			/^(?=.*"Count")(?=.*"Name")(?=.*"Edition")(?=.*"Collector Number")(?=.*"Foil")/,
		);
		await expect(sheet).toBeVisible();
		expect(new URL(page.url()).pathname).toBe('/');
	});

	test(`2b.settings.export.moxfield.full-library at ${vp}: "Moxfield CSV" saves a row per card in Moxfield's columns, a double-faced card named "Front // Back"; the sheet stays`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const { byId } = await indexOf();
		const page = await open(server, vp);
		const { text, sheet } = await exported(page, 'Moxfield CSV');

		expect(text, "the server's Moxfield export").toBe(await serverExport(server, 'moxfield'));
		const expected = await Promise.all(
			CARDS.map(async ([set, number, count, foil]) => {
				const faces = byId.get((await printing(set, number)).scryfall_id)!.map((p) => p.name);
				return [String(count), faces.join(' // '), set, number, foil ? 'foil' : ''];
			}),
		);
		expect(
			records(text)
				.map((r) => [r.Count, r.Name, r.Edition, r['Collector Number'], r.Foil])
				.sort(),
		).toEqual([...expected].sort());
		expect(expected[0]![1], 'neo 172 named by its two faces').toContain(' // ');
		await expect(sheet).toBeVisible();
	});

	test(`2b.settings.export.full.empty-library at ${vp}: "Full CSV" saves the app's full export, here its header alone; the sheet stays`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const { text, sheet } = await exported(page, 'Full CSV');

		expect(text, "the server's full export").toBe(await serverExport(server, 'full'));
		expect(records(text), 'no card').toEqual([]);
		await expect(sheet).toBeVisible();
		expect(new URL(page.url()).pathname).toBe('/');
	});

	test(`2b.settings.export.full.full-library at ${vp}: "Full CSV" saves each card with its rarity, colours, mana value and ids; the sheet stays`, async ({
		server,
		open,
	}) => {
		await importCards(server, LIBRARY);
		const page = await open(server, vp);
		const { text, sheet } = await exported(page, 'Full CSV');

		expect(text, "the server's full export").toBe(await serverExport(server, 'full'));
		const expected = await Promise.all(
			rows(server).map(async (r) => {
				const p = await printing(r.set_code!, r.collector_number!);
				return [r.card_id, r.scryfall_id, p.rarity, p.colors, String(p.mana_value), String(r.count)];
			}),
		);
		expect(
			records(text)
				.map((r) => [r.card_id, r.scryfall_id, r.rarity, r.colors, r.mana_value, r.count])
				.sort(),
		).toEqual(expected.sort());
		await expect(sheet).toBeVisible();
	});
}
