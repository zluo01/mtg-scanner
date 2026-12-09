import type { Locator } from '@playwright/test';
import { importCards, printing, type Server } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	type Fixtures,
	press,
	runClockOut,
	test,
	type Viewport,
} from '../harness/web.ts';

/**
 * Wings of Aesthir in the library, its detail open, "Wrong card?" pressed and the search for its name answered:
 * the card search; from then on, the text of every GET /api/search the page sends.
 */
async function searchOpen(server: Server, open: Fixtures['open'], vp: Viewport) {
	const wings = await printing('me2', '199');
	await importCards(server, `Count,Name,Edition,Collector Number\n1,${wings.name},me2,199\n`);
	const page = await open(server, vp);
	await press(page.locator('main').getByRole('button', { name: wings.name, exact: true }));
	const sheet = page.getByRole('dialog', { name: 'Card details' });
	await press(sheet.getByRole('button', { name: 'Wrong card?' }));
	await expect(sheet.getByRole('listitem').first()).toBeVisible();
	const sent: string[] = [];
	page.on('request', (r) => {
		const url = new URL(r.url());
		if (url.pathname === '/api/search') sent.push(url.searchParams.get('q') ?? '');
	});
	return { page, sheet, field: sheet.getByRole('searchbox'), sent };
}

/** What the sheet says in words, outside the list: the help text, an error or "No printings found". */
const said = (sheet: Locator) => sheet.locator('p:not(li p)').allTextContents();

// `one-char` and `clear` look for something that must not happen after the text changes (a request sent,
// the list left on screen). Each takes the page's clock before the change and runs it out (runClockOut,
// README.md, "Where the expectation is that something does not happen") before it looks. What a change of
// the text sets going: the field's input handler (CardSearch.tsx), which for less than two characters
// clears the list and any timer and aborts a search on its way, and otherwise sets the 300 ms timer of a
// search, which the turns run; no animation but the spinner, which only turns (its end is Infinity). None
// of it is on the README's list of what a turn does not wait for.

// Typing into the card search exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.search.one-char at ${vp}: "a" sends no request and shows the help text, as an empty field does`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field, sent } = await searchOpen(server, open, vp);
		await field.fill('');
		await expect(sheet.getByRole('listitem')).toHaveCount(0);
		const help = await said(sheet);
		expect(help.join(''), 'an empty field shows the help text').not.toBe('');
		await page.clock.install();

		await field.fill('a');

		await runClockOut(page);
		expect(sent, 'no request').toEqual([]);
		await expect.poll(() => said(sheet)).toEqual(help);
		await expect(sheet.getByRole('listitem')).toHaveCount(0);
	});

	test(`2b.cards.search.two-chars at ${vp}: "zz" sends a request and lists what it answers, at most 50 printings`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field, sent } = await searchOpen(server, open, vp);
		const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'zz');

		await field.fill('zz');

		const cards = (await (await answered).json()).cards as unknown[];
		expect(sent).toEqual(['zz']);
		expect(cards.length).toBeLessThanOrEqual(50);
		await expect(sheet.getByRole('listitem')).toHaveCount(cards.length);
	});

	test(`2b.cards.search.clear at ${vp}: clearing the field, with the printings of "inferno titan" listed, sends no request and the list goes`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field, sent } = await searchOpen(server, open, vp);
		const answered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'inferno titan');
		await field.fill('inferno titan');
		const cards = (await (await answered).json()).cards as unknown[];
		await expect(sheet.getByRole('listitem')).toHaveCount(cards.length);
		const before = sent.length;
		await page.clock.install();

		await field.fill('');

		await runClockOut(page);
		expect(sent.slice(before), 'nothing searched').toEqual([]);
		await expect(sheet.getByRole('listitem'), 'the results go').toHaveCount(0);
	});

	test(`2b.cards.search.fast at ${vp}: "inferno titan" typed one key every 40 ms sends one request, for the whole text, 300 ms after the last key`, async ({
		server,
		open,
	}) => {
		const { page, sheet, field, sent } = await searchOpen(server, open, vp);
		await field.fill('');
		// The page's clock stopped: the keys come exactly 40 ms apart by it, whatever the machine's load.
		await page.clock.install();
		await page.clock.pauseAt(Date.now() + 1000);
		const text = 'inferno titan';

		for (const [i, key] of [...text].entries()) {
			await page.keyboard.type(key);
			if (i < text.length - 1) await page.clock.runFor(40);
		}

		await page.clock.runFor(299);
		await page.evaluate(() => 0);
		expect(sent, 'nothing before 300 ms').toEqual([]);
		await page.clock.runFor(1);
		await expect.poll(() => sent, 'at 300 ms').toEqual([text]);
		await expect(sheet.getByRole('listitem').first()).toBeVisible();
		expect(sent, 'and no other').toEqual([text]);
		await expect(field).toHaveValue(text);
	});
}
