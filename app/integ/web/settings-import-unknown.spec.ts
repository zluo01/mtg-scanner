import type { Locator, Page, Request } from '@playwright/test';
import { importCards, indexOf, rows, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test } from '../harness/web.ts';

/** Settings, opened by the gear, and its import section. */
async function importSection(page: Page): Promise<Locator> {
	await press(page.locator('header').getByRole('button', { name: 'Settings' }));
	const section = page
		.getByRole('dialog', { name: 'Settings' })
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: 'Import from Moxfield' }) });
	await expect(section).toBeVisible();
	return section;
}

/** A file chosen as the picker gives it, once the server has answered the import. */
async function choose(section: Locator, name: string, text: string): Promise<void> {
	const answered = section.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await section
		.locator('input[type=file]')
		.setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
	await answered;
}

/**
 * What the sheet reports, one number per line, in Phase 5's order: rows read, new cards and cards
 * already held; and, given `unknown`, the rows the index does not know. Where the file has none, what
 * the sheet says of them is not stated, so that line is not looked at.
 */
async function expectReport(section: Locator, [read, added, updated]: number[], unknown?: number) {
	const lines = section.locator('div:has(> ul)').locator('p, li');
	const numbers = async () =>
		(await lines.allInnerTexts())
			.map((line) => Number(/\d+/.exec(line)?.[0]))
			.slice(0, unknown === undefined ? 3 : 4);
	await expect
		.poll(numbers)
		.toEqual(unknown === undefined ? [read, added, updated] : [read, added, updated, unknown]);
}

/** Resolves when the page asks for the library after the import has been answered. */
function libraryAfterImport(page: Page): Promise<Request> {
	let answered = false;
	page.on('response', (r) => {
		if (new URL(r.url()).pathname === '/api/import') answered = true;
	});
	return page.waitForRequest((r) => answered && new URL(r.url()).pathname === '/api/library');
}

const held = (server: Server) =>
	rows(server)
		.map((r) => `${r.set_code} ${r.collector_number} x${r.count}`)
		.sort();

/** A CSV field, quoted. */
const q = (s: string) => `"${s.replaceAll('"', '""')}"`;

/**
 * Real printings the file names unambiguously: English, one index row each, the only row with their
 * set and number, and none of the cards in `except`.
 */
async function printings(n: number, except: string[]) {
	const { rows: all, byId } = await indexOf();
	const key = (p: { set_code: string; collector_number: string }) =>
		`${p.set_code} ${p.collector_number.toLowerCase()}`;
	const seen = new Map<string, number>();
	for (const p of all) seen.set(key(p), (seen.get(key(p)) ?? 0) + 1);
	return all
		.filter((p) => p.lang === 'en' && byId.get(p.scryfall_id)!.length === 1 && seen.get(key(p)) === 1)
		.filter((p) => !except.includes(key(p)))
		.slice(0, n);
}

// Choosing a file exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.settings.import.unknown-rows at ${vp}: the rows the index does not know are skipped and listed by name, a name with a comma kept whole; the known row is imported`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const section = await importSection(page);

		await choose(
			section,
			'unknown.csv',
			'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n1,Made Up Card,zzz,999\n1,"Another, Fake Card",qqq,1\n',
		);
		await expectReport(section, [3, 1, 0], 2);
		const skipped = section.getByRole('listitem').filter({ hasText: 'Made Up Card' });
		await expect(skipped).toContainText('Another, Fake Card');
		expect(held(server), 'only the known row').toEqual(['m11 146 x1']);
	});

	test(`2b.settings.import.large-valid at ${vp}: a file of 3,000 printings is imported beside the 4 cards held; the sheet reports 3,000 rows and 3,000 new cards, and the library is loaded again`, async ({
		server,
		open,
	}) => {
		const own = ['m11 146', 'zen 21', 'neo 172', '10e 317★'];
		await importCards(
			server,
			`Count,Name,Edition,Collector Number\n${own.map((p) => `1,x,${p.replace(' ', ',')}`).join('\n')}\n`,
		);
		const big = await printings(3000, own);
		const file = `Count,Name,Edition,Collector Number\n${big.map((p) => `1,${q(p.name)},${p.set_code},${q(p.collector_number)}`).join('\n')}\n`;
		const page = await open(server, vp);
		const reloaded = libraryAfterImport(page);
		const section = await importSection(page);

		await choose(section, 'big-3000.csv', file);
		await expectReport(section, [3000, 3000, 0]);
		await reloaded;
		expect(rows(server)).toHaveLength(3004);
		// The grid behind the sheet is compared with /api/library when the test ends.
	});
}
