import type { Locator, Page } from '@playwright/test';
import { addCard, printing, request, rows, type Server } from '../harness/server.ts';
import {
	ALL_VIEWPORTS,
	expect,
	press,
	runClockOut,
	TOUCH_VIEWPORTS,
	test,
	VIEWPORTS,
	viewportOf,
} from '../harness/web.ts';

// `count.minus-limit` looks for something that must not happen after a press at one copy (a number below
// one shown, a copy taken from the store). It takes the page's clock before that press and runs it out
// (runClockOut, README.md, "Where the expectation is that something does not happen") before the next
// press and the look. What the press sets going: nothing at all while One fewer copy is disabled; were it
// pressed, CardDetail.tsx's update would send a PUT and draw its answer in place, with no timer and no
// animation. None of it is on the README's list of what a turn does not wait for: the answer to the PUT
// of One more copy, pressed next, is waited for and comes after anything the press at one copy sent.

/** Kor Outfitter scanned `n` times: one card of `n` copies, with a photo. Its card id. */
async function korOf(server: Server, n: number): Promise<string> {
	const kor = await printing('zen', '21');
	let id = '';
	for (let i = 0; i < n; i++)
		id = (await addCard(server, kor.scryfall_id, { photo: 'single-zen-21.jpg' })).card.card_id;
	return id;
}

/** Another device takes a copy more or fewer: straight to the server, which this screen does not hear of. */
const elsewhere = (server: Server, id: string, change: 1 | -1) =>
	request(server, `/api/cards/${id}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ count_change: change }),
	});

/**
 * Kor Outfitter's detail opened from its tile, and the bodies of the PUT requests the page sends from now
 * on. `copies` is the number between One fewer copy and One more copy.
 */
async function openKor(page: Page, copies: number) {
	const puts: unknown[] = [];
	page.on('request', (r) => {
		if (r.method() === 'PUT') puts.push(r.postDataJSON());
	});
	const label = copies > 1 ? `Kor Outfitter, ${copies} copies` : 'Kor Outfitter';
	await press(page.locator('main').getByRole('button', { name: label, exact: true }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	const plus = detail.getByRole('button', { name: 'One more copy' });
	const shown = plus.locator('xpath=preceding-sibling::span[1]');
	await expect(shown).toHaveText(String(copies));
	return { puts, detail, plus, minus: detail.getByRole('button', { name: 'One fewer copy' }), shown };
}

/** Press, and wait for the server's answer to the PUT it sends. */
async function pressAndWait(target: Locator) {
	const answered = target.page().waitForResponse((r) => r.request().method() === 'PUT');
	await press(target);
	return answered;
}

/** Hold this card's next PUT until `release()`: what the screen shows before the answer can be read. */
async function holdNextPut(page: Page, id: string) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(
		`**/api/cards/${id}`,
		async (route) => {
			await held;
			await route.continue();
		},
		{ times: 1 },
	);
	return () => release();
}

// The copy buttons exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.detail.count.plus at ${vp}: One more copy sends {count_change: 1}, never a total; the detail shows one more at once, then the server's count, which another device had raised`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 3);
		await addCard(server, (await printing('m11', '146')).scryfall_id);
		const page = await open(server, vp);
		const { puts, plus, shown } = await openKor(page, 3);
		// Another device adds two copies; this screen still shows three.
		await elsewhere(server, id, 1);
		await elsewhere(server, id, 1);
		const others = rows(server).filter((r) => r.card_id !== id);
		const release = await holdNextPut(page, id);

		const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
		await press(plus);
		await expect(shown, 'one more at once').toHaveText('4');
		release();
		const reply = await answered;

		expect(puts, 'one copy more, never the total').toEqual([{ count_change: 1 }]);
		expect(reply.status()).toBe(200);
		expect((await reply.json()).card).toMatchObject({ card_id: id, count: 6 });
		await expect(shown, 'then the count the server holds').toHaveText('6');
		expect(rows(server).find((r) => r.card_id === id)?.count).toBe(6);
		expect(
			rows(server).filter((r) => r.card_id !== id),
			'no other row changes',
		).toEqual(others);
	});

	test(`2b.cards.detail.count.minus at ${vp}: One fewer copy sends {count_change: -1}, never a total; the detail shows one fewer at once, then the server's count, which another device had raised`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 4);
		const page = await open(server, vp);
		const { puts, minus, shown } = await openKor(page, 4);
		// Another device adds two copies; this screen still shows four. The server's answer (5) then differs
		// both from what the screen showed (4) and from what it shows at once (3).
		await elsewhere(server, id, 1);
		await elsewhere(server, id, 1);
		const release = await holdNextPut(page, id);

		const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
		await press(minus);
		await expect(shown, 'one fewer at once').toHaveText('3');
		release();
		const reply = await answered;

		expect(puts, 'one copy fewer, never the total').toEqual([{ count_change: -1 }]);
		expect(reply.status()).toBe(200);
		expect((await reply.json()).card).toMatchObject({ card_id: id, count: 5 });
		await expect(shown, 'then the count the server holds').toHaveText('5');
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[id, 5]]);
	});

	test(`2b.cards.detail.count.minus-limit at ${vp}: One fewer copy takes x3 to x1, {count_change: -1} each time, and goes no lower: after a press at x1 the detail never shows less than 1 and the store holds 1`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 3);
		const page = await open(server, vp);
		const { puts, plus, minus, shown } = await openKor(page, 3);

		await pressAndWait(minus);
		await expect(shown).toHaveText('2');
		await pressAndWait(minus);
		await expect(shown).toHaveText('1');
		expect(puts, 'one copy fewer each time').toEqual([{ count_change: -1 }, { count_change: -1 }]);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[id, 1]]);
		// Every number the detail shows from now on, however briefly.
		await shown.evaluate((el) => {
			const seen: string[] = [];
			Object.assign(window, { copiesSeen: seen });
			new MutationObserver(() => seen.push(el.textContent ?? '')).observe(el, {
				characterData: true,
				childList: true,
				subtree: true,
			});
		});

		// A press at one copy, however the button looks: forced, so that it is made even if it cannot be used.
		await page.clock.install();
		if (VIEWPORTS[viewportOf(page)].hasTouch) await minus.tap({ force: true });
		else await minus.click({ force: true });
		await runClockOut(page);
		// One more copy, pressed next, is answered after whatever the press at one copy started, so its answer
		// closes the watch: the store then holds the one copy and this one.
		await pressAndWait(plus);

		const seen = await page.evaluate(() => (window as unknown as { copiesSeen: string[] }).copiesSeen);
		expect(
			seen.filter((n) => Number(n) < 1),
			'never less than one copy on screen',
		).toEqual([]);
		await expect(shown).toHaveText('2');
		expect(
			rows(server).map((r) => [r.card_id, r.count]),
			'one copy held, then one more',
		).toEqual([[id, 2]]);
	});

	test(`2b.cards.detail.count.plus-back at ${vp}: One more copy twice from x1 sends {count_change: 1} twice; the count shows 2, then 3, and the row holds 3`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 1);
		const page = await open(server, vp);
		const { puts, plus, shown } = await openKor(page, 1);

		expect((await pressAndWait(plus)).status()).toBe(200);
		await expect(shown).toHaveText('2');
		expect((await pressAndWait(plus)).status()).toBe(200);
		await expect(shown).toHaveText('3');

		expect(puts).toEqual([{ count_change: 1 }, { count_change: 1 }]);
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[id, 3]]);
	});
}

// Two quick taps exist where touch does; the route states the phone and the tablet.
for (const vp of TOUCH_VIEWPORTS) {
	test(`2b.cards.detail.count.double at ${vp}: a tap on One more copy, and a second the moment the first answer is on screen, add two: One more copy can be tapped then, two PUTs of {count_change: 1}, two copies more on screen and in the store`, async ({
		server,
		open,
	}) => {
		const id = await korOf(server, 2);
		const page = await open(server, vp);
		const { puts, plus, shown } = await openKor(page, 2);
		// Another device adds a copy (the server holds 3), so that the first answer (4) can be told on screen
		// from the 3 this screen shows at once.
		await elsewhere(server, id, 1);
		// Each number the detail shows, with whether One more copy could be tapped at that moment: read in the
		// page, in the very turn the number is written, not when Playwright next looks.
		await plus.evaluate((button) => {
			const count = button.previousElementSibling!;
			const seen: { count: string; enabled: boolean }[] = [];
			Object.assign(window, { countsSeen: seen });
			new MutationObserver(() =>
				seen.push({ count: count.textContent ?? '', enabled: !(button as HTMLButtonElement).disabled }),
			).observe(count, { characterData: true, childList: true, subtree: true });
		});

		await press(plus);
		await expect(shown, 'the first answer on screen').toHaveText('4');
		const seen = await page.evaluate(
			() => (window as unknown as { countsSeen: { count: string; enabled: boolean }[] }).countsSeen,
		);
		expect(
			seen.find((s) => s.count === '4'),
			'One more copy can be tapped as soon as the answer is shown',
		).toEqual({ count: '4', enabled: true });
		await pressAndWait(plus);

		expect(puts).toEqual([{ count_change: 1 }, { count_change: 1 }]);
		await expect(shown).toHaveText('5');
		expect(rows(server).map((r) => [r.card_id, r.count])).toEqual([[id, 5]]);
	});
}
