import type { Page } from '@playwright/test';
import { addCard, importCards, library, printing, request, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, type Viewport } from '../harness/web.ts';

/**
 * Coming back to the app's tab (Phase 6, decision 24). `back()` is a real return: the window's focus
 * moves to another tab and back, with Playwright's focus emulation switched off once the app has
 * loaded (before that, no `blur` or `focus` ever fires). The page counts the library's loads: started
 * (in the very event that starts one) and handled (a task after the app has read the answer, by any of
 * the body's readers, or after the request failed). That task is the page's own timer, taken here, so
 * that a test that installs the page's clock afterwards still counts.
 */
type Seen = { started: number; handled: number; blurs: number; focuses: number };
async function returnable(page: Page) {
	await page.evaluate(() => {
		const seen: Seen = { started: 0, handled: 0, blurs: 0, focuses: 0 };
		Object.assign(window, { seen });
		const later = setTimeout.bind(window);
		const fetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			if (new URL(String(input), location.href).pathname !== '/api/library') return fetch(input, init);
			seen.started++;
			let counted = false;
			const handled = () => {
				if (counted) return;
				counted = true;
				later(() => seen.handled++);
			};
			try {
				const res = await fetch(input, init);
				const body = res as unknown as Record<string, () => Promise<unknown>>;
				for (const reader of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text']) {
					const read = body[reader]?.bind(res);
					if (read) body[reader] = () => read().finally(handled);
				}
				return res;
			} catch (err) {
				handled();
				throw err;
			}
		};
		addEventListener('blur', () => seen.blurs++);
		addEventListener('focus', () => seen.focuses++);
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: Seen }).seen);
	const handled = () => expect.poll(async () => ((s) => s.handled === s.started)(await seen())).toBe(true);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
	const other = await page.context().newPage();
	await page.bringToFront();
	await expect.poll(async () => (await seen()).focuses, 'the app has the focus').toBe(1);
	await handled();
	/** A real return; the number of loads it started, once they are handled. */
	return async () => {
		const before = await seen();
		await other.bringToFront();
		await expect.poll(async () => (await seen()).blurs).toBe(before.blurs + 1);
		await page.bringToFront();
		await expect.poll(async () => (await seen()).focuses).toBe(before.focuses + 1);
		const started = (await seen()).started - before.started;
		await handled();
		return started;
	};
}

/** The judge's eleven cards, Inferno Titan at ×2, and Kor Outfitter scanned with its photo. */
async function seed(server: Server) {
	await importCards(
		server,
		`Count,Name,Edition,Collector Number
2,Inferno Titan,m11,146
1,Azusa's Many Journeys,neo,172
1,Wings of Aesthir,me2,199
1,Lightning Bolt,2ed,162
1,Llanowar Elves,2ed,211
1,Karn Scion of Urza,dom,1
1,Karn the Great Creator,war,1
1,Acclaimed Contender,eld,1
1,Alseid of Life's Bounty,thb,1
1,Adaptive Shimmerer,iko,1
1,Axgard Braggart,khm,1
`,
	);
	await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
}

/** Another device: one copy more of a card, or the card deleted. */
async function otherDevice(server: Server, name: string, change: 'plus' | 'delete') {
	const card = (await library(server)).find((c) => c.name === name)!;
	const reply = await request(server, `/api/cards/${card.card_id}`, {
		method: change === 'plus' ? 'PUT' : 'DELETE',
		headers: { 'content-type': 'application/json' },
		body: change === 'plus' ? JSON.stringify({ count_change: 1 }) : undefined,
	});
	expect(reply.status).toBe(200);
}

/** The card's detail, opened from its tile; its title, and the number of copies it shows. */
async function detailOf(page: Page, name: string) {
	await press(page.locator('main .grid > button', { hasText: name }));
	const detail = page.getByRole('dialog', { name: 'Card details' });
	await expect(detail.getByRole('heading', { level: 2, name })).toBeVisible();
	return {
		detail,
		title: detail.getByRole('heading', { level: 2 }),
		copies: detail.getByRole('button', { name: 'One more copy' }).locator('xpath=preceding-sibling::span[1]'),
	};
}

/** The theme alternates over the viewports, so that both are seen. */
const scheme = (vp: Viewport) => (['tablet', '2k'].includes(vp) ? 'light' : 'dark');

// Coming back to the tab exists at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.return.detail-search at ${vp}: the card's "Change printing" open with a search typed and answered stays as it is through a return, and through one after another device added a copy, which Back then shows`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const back = await returnable(page);
		const { detail, title, copies } = await detailOf(page, 'Inferno Titan');
		await press(detail.getByRole('button', { name: 'Wrong card?' }));
		const field = detail.getByRole('searchbox');
		// The search for the text typed, not the one the sheet starts with for the card's name.
		const typed = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'inferno ti');
		await field.fill('inferno ti');
		await typed;
		const results = detail.locator('ul > li');
		await expect(detail.locator('[role="status"]'), 'answered').toHaveCount(0);
		await expect(results.first()).toBeVisible();
		const count = await results.count();
		await results.evaluateAll((all) => {
			for (const r of all) Object.assign(r, { kept: true });
		});

		for (const change of [false, true]) {
			if (change) await otherDevice(server, 'Inferno Titan', 'plus');
			expect(await back()).toBe(1);
			await expect(title).toHaveText('Change printing');
			await expect(field).toHaveValue('inferno ti');
			await expect(results).toHaveCount(count);
			expect(
				await results.evaluateAll((all) => all.filter((r) => !('kept' in r)).length),
				'the same rows',
			).toBe(0);
		}
		await press(detail.getByRole('button', { name: 'Back' }));
		await expect(copies, 'the copy added elsewhere').toHaveText('3');
	});

	test(`2b.library.return.detail-confirm at ${vp}: the card's delete confirmation stays shown through a return, and through one after another device added a copy, whose count it then shows`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const back = await returnable(page);
		const { detail, copies } = await detailOf(page, 'Inferno Titan');
		await press(detail.getByRole('button', { name: 'Delete from library' }));
		const confirm = detail.getByText('Delete this card?');
		await expect(confirm).toBeVisible();

		expect(await back()).toBe(1);
		await expect(confirm).toBeVisible();
		await otherDevice(server, 'Inferno Titan', 'plus');
		expect(await back()).toBe(1);
		await expect(copies).toHaveText('3');
		await expect(confirm).toBeVisible();
	});

	test(`2b.library.return.detail-photo at ${vp}: "Your photo" chosen in a card's detail stays chosen through a return, and through one after another device added a copy, whose count it then shows`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const back = await returnable(page);
		const { detail, copies } = await detailOf(page, 'Kor Outfitter');
		const photo = detail.getByRole('button', { name: 'Your photo' });
		await press(photo);
		await expect(photo).toHaveAttribute('aria-pressed', 'true');

		expect(await back()).toBe(1);
		await expect(photo).toHaveAttribute('aria-pressed', 'true');
		await otherDevice(server, 'Kor Outfitter', 'plus');
		expect(await back()).toBe(1);
		await expect(copies).toHaveText('2');
		await expect(photo).toHaveAttribute('aria-pressed', 'true');
	});

	test(`2b.library.return.detail-gone at ${vp}: a card's detail open while another device deletes the card closes at the return`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const back = await returnable(page);
		const { detail } = await detailOf(page, 'Llanowar Elves');

		await otherDevice(server, 'Llanowar Elves', 'delete');
		expect(await back()).toBe(1);
		await expect(detail).toBeHidden();
		await expect(page.locator('main .grid > button', { hasText: 'Llanowar Elves' })).toHaveCount(0);
	});

	test(`2b.library.return.detail-own-change at ${vp}: a copy added in a card's own detail neither puts "Card art" back nor dismisses the delete confirmation, which names the photo`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp, { path: '/?sort=name', colorScheme: scheme(vp) });
		const { detail, copies } = await detailOf(page, 'Kor Outfitter');
		const photo = detail.getByRole('button', { name: 'Your photo' });
		const more = detail.getByRole('button', { name: 'One more copy' });
		await press(photo);

		await press(more);
		await expect(copies).toHaveText('2');
		await expect(more, 'answered').toBeEnabled();
		await expect(photo).toHaveAttribute('aria-pressed', 'true');

		await press(detail.getByRole('button', { name: 'Delete from library' }));
		const confirm = detail.getByText('Delete this card and its photo?');
		await expect(confirm).toBeVisible();
		await press(more);
		await expect(copies).toHaveText('3');
		await expect(more, 'answered').toBeEnabled();
		await expect(confirm).toBeVisible();
	});
}
