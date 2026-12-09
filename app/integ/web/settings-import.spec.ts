import type { Locator, Page, Request } from '@playwright/test';
import { importCards, rows, type Server, snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, runClockOut, test, VIEWPORTS } from '../harness/web.ts';

/** Four rows the index knows: a double-faced card, a collector number with a star, and a foil. */
const VALID = `Count,Name,Edition,Collector Number,Foil
3,Azusa's Many Journeys // Likeness of the Seeker,neo,172,
1,Inferno Titan,m11,146,
2,Colossus of Sardia,10e,317★,
1,Kor Outfitter,zen,21,foil
`;
/** One row the index knows and two it does not, one of them named with a comma. */
const UNKNOWN = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
1,Made Up Card,zzz,999
1,"Another, Fake Card",qqq,1
`;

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

/** A file chosen as the picker gives it; resolves with the import request once the server has answered. */
async function choose(section: Locator, name: string, text: string): Promise<Request> {
	const answered = section.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await section
		.locator('input[type=file]')
		.setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
	return (await answered).request();
}

const modeOf = (request: Request) => new URL(request.url()).searchParams.get('mode');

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

/** The stored cards: set, number, foil and count. */
const stored = (server: Server) =>
	rows(server)
		.map((r) => `${r.set_code} ${r.collector_number}${r.foil ? ' foil' : ''} x${r.count}`)
		.sort();

// Choosing a file and the two modes exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.settings.import.valid.set.empty-library at ${vp}: the file is posted as it is, as text/csv, with the file's count; the sheet reports 4 rows read, 4 new cards, none held; the library is loaded again, and while it is the toolbar does not read "No cards yet"; then "4 cards"`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		// The library asked for again after the import's answer, that answer held until the toolbar is read.
		let answered = false;
		page.on('response', (r) => {
			if (new URL(r.url()).pathname === '/api/import') answered = true;
		});
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(
			(url) => url.pathname === '/api/library',
			async (route) => {
				if (answered) await held;
				await route.continue();
			},
		);
		const reloaded = page.waitForRequest((r) => answered && new URL(r.url()).pathname === '/api/library');
		const section = await importSection(page);
		await page.clock.install();

		const sent = await choose(section, 'valid.csv', VALID);
		expect([sent.method(), modeOf(sent), await sent.headerValue('content-type')]).toEqual([
			'POST',
			'set',
			'text/csv',
		]);
		expect(sent.postData(), 'the file as chosen').toBe(VALID);
		await expectReport(section, [4, 4, 0]);
		await reloaded;
		expect(stored(server)).toEqual(['10e 317★ x2', 'm11 146 x1', 'neo 172 x3', 'zen 21 foil x1']);
		// A look at something that must not happen (README, "Where the expectation is that something does
		// not happen"): what the import set going is run out first. It goes through `SettingsSheet.tsx`'s
		// `importFile` (the result, `library.refetch()`, the notice's timer of `lib/toast.ts`) and
		// `lib/library.ts`'s resource, whose reload is the held request; the main area's spinner turns for
		// ever (an end of `Infinity`, which no turn counts and nothing waits on). Nothing else is set going
		// but CSS transitions, which a turn waits for; none of what the turns do not wait for.
		await runClockOut(page);
		await expect(page.locator('header'), 'not while the library is fetched again').not.toContainText(
			'No cards yet',
		);
		release();
		await expect(
			page.locator('header').getByText('4 cards', { exact: true }),
			'once it has loaded',
		).toBeVisible();
		// The grid behind the sheet is compared with /api/library when the test ends.
	});

	test(`2b.settings.import.valid.set.again at ${vp}: the same file again with the file's count: the 4 cards are reported as held, and nothing stored changes`, async ({
		server,
		open,
	}) => {
		await importCards(server, VALID);
		const before = snapshot(server);
		const page = await open(server, vp);
		const section = await importSection(page);

		expect(modeOf(await choose(section, 'valid.csv', VALID))).toBe('set');
		await expectReport(section, [4, 0, 4]);
		expect(snapshot(server), 'the same counts and dates').toEqual(before);
	});

	test(`2b.settings.import.valid.add at ${vp}: with "Add its copies" the cards already held gain the file's copies`, async ({
		server,
		open,
	}) => {
		await importCards(server, VALID);
		const page = await open(server, vp);
		const section = await importSection(page);

		await press(section.getByRole('button', { name: 'Add its copies' }));
		expect(modeOf(await choose(section, 'valid.csv', VALID))).toBe('add');
		await expectReport(section, [4, 0, 4]);
		expect(stored(server)).toEqual(['10e 317★ x4', 'm11 146 x2', 'neo 172 x6', 'zen 21 foil x2']);
	});

	test(`2b.settings.import.set-after-add at ${vp}: after two imports adding copies, "Use the file's count" makes the card in the next file take its count; the others keep theirs`, async ({
		server,
		open,
	}) => {
		await importCards(server, VALID);
		const page = await open(server, vp);
		const section = await importSection(page);
		await press(section.getByRole('button', { name: 'Add its copies' }));
		await choose(section, 'valid.csv', VALID);
		await choose(section, 'valid.csv', VALID);
		expect(stored(server), 'the counts raised twice').toEqual([
			'10e 317★ x6',
			'm11 146 x3',
			'neo 172 x9',
			'zen 21 foil x3',
		]);

		await press(section.getByRole('button', { name: "Use the file's count" }));
		await choose(section, 'unknown.csv', UNKNOWN);
		await expectReport(section, [3, 0, 1], 2);
		expect(stored(server)).toEqual(['10e 317★ x6', 'm11 146 x1', 'neo 172 x9', 'zen 21 foil x3']);
	});

	test(`2b.settings.import.mode-select at ${vp}: two modes, the file's count by default or add its copies, chosen ${VIEWPORTS[vp].hasTouch ? 'by a tap' : 'by a click and by Space'}; the import sends the one chosen`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const section = await importSection(page);
		const counted = section.getByRole('button', { name: "Use the file's count" });
		const added = section.getByRole('button', { name: 'Add its copies' });
		const one = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';

		await expect(counted, 'the default').toHaveAttribute('aria-pressed', 'true');
		await expect(added).toHaveAttribute('aria-pressed', 'false');
		expect(modeOf(await choose(section, 'one.csv', one))).toBe('set');

		await press(added);
		await expect(added).toHaveAttribute('aria-pressed', 'true');
		await expect(counted).toHaveAttribute('aria-pressed', 'false');
		expect(modeOf(await choose(section, 'one.csv', one))).toBe('add');

		// Where there is a keyboard, the way back is Space on the focused mode.
		if (VIEWPORTS[vp].hasTouch) await press(counted);
		else {
			await counted.focus();
			await page.keyboard.press('Space');
		}
		await expect(counted).toHaveAttribute('aria-pressed', 'true');
		await expect(added).toHaveAttribute('aria-pressed', 'false');
		expect(modeOf(await choose(section, 'one.csv', one))).toBe('set');
		expect(stored(server), 'set to 1, 1 added, set to 1').toEqual(['zen 21 x1']);
	});
}
