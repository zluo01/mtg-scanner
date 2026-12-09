import type { Locator, Page } from '@playwright/test';
import { importCards, rows } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, ready, runClockOut, test } from '../harness/web.ts';

/** Kor Outfitter once. */
const ONE = 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n';
/** Three rows, two of them unknown to the index. */
const TWO_UNKNOWN =
	'Count,Name,Edition,Collector Number\n1,Inferno Titan,m11,146\n1,Made Up Card,zzz,999\n1,Fake Card,qqq,1\n';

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

/** A file chosen as the picker gives it; resolves with the server's answer to the import. */
async function choose(section: Locator, name: string, text: string) {
	const answered = section.page().waitForResponse((r) => new URL(r.url()).pathname === '/api/import');
	await section
		.locator('input[type=file]')
		.setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
	return answered;
}

/** Settings closed by its Close button, which every viewport has. */
async function close(page: Page): Promise<void> {
	const sheet = page.getByRole('dialog', { name: 'Settings' });
	await press(sheet.getByRole('button', { name: 'Close' }));
	await expect(sheet).toBeHidden();
}

/**
 * The import section as Settings first shows it: "Use the file's count" chosen and the text as it
 * was then (no result, no error, "Choose CSV file").
 */
async function expectFresh(section: Locator, fresh: string): Promise<void> {
	await expect(section.getByRole('button', { name: "Use the file's count" })).toHaveAttribute(
		'aria-pressed',
		'true',
	);
	await expect(section.getByRole('button', { name: 'Add its copies' })).toHaveAttribute(
		'aria-pressed',
		'false',
	);
	await expect(section).toHaveText(fresh);
}

const result = (section: Locator) => section.locator('div:has(> ul)');

// Choosing a file, the two modes and Settings' Close exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.settings.import.result-follows-mode-control at ${vp}: the result keeps the wording of the import that made it: "copies added" stays when "Use the file's count" is pressed, "count set to the file's" when "Add its copies" is, and an import sent to add while the control is switched to the file's count says "copies added"`, async ({
		server,
		open,
	}) => {
		await importCards(server, ONE);
		const page = await open(server, vp);
		const section = await importSection(page);
		const counted = section.getByRole('button', { name: "Use the file's count" });
		const added = section.getByRole('button', { name: 'Add its copies' });

		await press(added);
		await choose(section, 'one.csv', ONE);
		await expect(result(section)).toContainText('1 card already in your library, copies added');
		const afterAdding = await result(section).textContent();
		// "The same words" is a look at something that must not happen: after each press of the control,
		// what it set going is run out first (README, "Where the expectation is that something does not
		// happen"). A press runs `Segmented.tsx`'s `onClick`, which only sets the section's mode
		// (`SettingsSheet.tsx`); the result reads the mode its import was sent with. Nothing else is set
		// going but the options' CSS colour transitions and the import notice's timer (`lib/toast.ts`), both
		// waited for by a turn; none of what the turns do not wait for (no SVG or shadow-root animation, no
		// endless one in the sheet, no smooth scroll, no worker or `postTask`).
		await page.clock.install();
		await press(counted);
		await expect(counted).toHaveAttribute('aria-pressed', 'true');
		await runClockOut(page);
		expect(await result(section).textContent(), 'the same words').toBe(afterAdding);

		await choose(section, 'one.csv', ONE);
		await expect(result(section)).toContainText("1 card already in your library, count set to the file's");
		const afterSetting = await result(section).textContent();
		await press(added);
		await expect(added).toHaveAttribute('aria-pressed', 'true');
		await runClockOut(page);
		expect(await result(section).textContent(), 'the same words').toBe(afterSetting);

		// The control switched while an import sent to add is under way: its answer held until then.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(
			(url) => url.pathname === '/api/import',
			async (route) => {
				await held;
				await route.continue();
			},
		);
		const sent = choose(section, 'one.csv', ONE);
		await expect(section.getByRole('button', { name: 'Importing…' }), 'under way').toBeDisabled();
		await press(counted);
		await expect(counted).toHaveAttribute('aria-pressed', 'true');
		release();
		expect(new URL((await sent).url()).searchParams.get('mode'), 'sent to add').toBe('add');
		await expect(result(section)).toContainText('1 card already in your library, copies added');
		const afterSwitching = await result(section).textContent();
		await runClockOut(page);
		expect(await result(section).textContent(), 'the words of the mode it was sent with').toBe(
			afterSwitching,
		);
	});

	test(`2b.settings.import.reopen-keeps-result at ${vp}: once Settings is closed, opening it again shows the import section afresh: the file's count chosen, no result, no error`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		let section = await importSection(page);
		const fresh = (await section.textContent()) ?? '';
		await expectFresh(section, fresh);

		await press(section.getByRole('button', { name: 'Add its copies' }));
		await choose(section, 'two-unknown.csv', TWO_UNKNOWN);
		await expect(result(section)).toContainText('copies added');
		await close(page);
		section = await importSection(page);
		await expectFresh(section, fresh);

		const refused = await choose(section, 'not-moxfield.csv', 'Name,Price\nLightning Bolt,1\n');
		const { error } = await refused.json();
		await expect(section.getByText(error, { exact: true })).toBeVisible();
		await close(page);
		section = await importSection(page);
		await expectFresh(section, fresh);
	});

	test(`2b.settings.import.closed-midway at ${vp}: Settings closed while the import is under way: it completes, its notice names the file, the library is loaded again, and Settings opens afresh`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		let section = await importSection(page);
		const fresh = (await section.textContent()) ?? '';
		await press(section.getByRole('button', { name: 'Add its copies' }));

		// The import is held until Settings has been closed.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(
			(url) => url.pathname === '/api/import',
			async (route) => {
				await held;
				await route.continue();
			},
		);
		let answered = false;
		page.on('response', (r) => {
			if (new URL(r.url()).pathname === '/api/import') answered = true;
		});
		const reloaded = page.waitForRequest((r) => answered && new URL(r.url()).pathname === '/api/library');
		const done = choose(section, 'late-import.csv', TWO_UNKNOWN);
		await expect(section.getByRole('button', { name: 'Importing…' }), 'under way').toBeDisabled();
		await close(page);
		release();
		await done;

		await expect(page.getByRole('button', { name: /late-import\.csv/ }), 'its notice').toBeVisible();
		await reloaded;
		await expect(page.locator('main .grid > button'), 'its card on the grid').toHaveCount(1);
		expect(rows(server).map((r) => `${r.set_code} ${r.collector_number} x${r.count}`)).toEqual([
			'm11 146 x1',
		]);
		section = await importSection(page);
		await expectFresh(section, fresh);
	});

	test(`2b.settings.import.reload-clears at ${vp}: after a reload, Settings shows no import result and the file's count chosen again`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		let section = await importSection(page);
		const fresh = (await section.textContent()) ?? '';
		await press(section.getByRole('button', { name: 'Add its copies' }));
		await choose(section, 'two-unknown.csv', TWO_UNKNOWN);
		await expect(result(section)).toBeVisible();

		await page.reload();
		await ready(page);
		section = await importSection(page);
		await expectFresh(section, fresh);
	});
}
