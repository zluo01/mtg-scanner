import type { Page } from '@playwright/test';
import { addCard, importCards, library, printing, type Server } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, MOUSE_VIEWPORTS, press, ready, test } from '../harness/web.ts';

/** Two scanned cards with their photos, and two imported ones, which have none. */
async function seed(server: Server) {
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	await addCard(server, (await printing('zen', '21')).scryfall_id, { photo: 'single-zen-21.jpg' });
	await importCards(
		server,
		'Count,Name,Edition,Collector Number\n1,Lightning Bolt,2ed,162\n1,Llanowar Elves,2ed,211\n',
	);
}

/** The header's switch between the printings' art and the owner's photos. */
const toggle = (page: Page) => page.locator('header').getByRole('button', { name: /card art|your photos/i });

/**
 * What every tile shows, by card id: `photo` (its own `/scans/<card id>.jpg`) or `art` (its printing's
 * art, by printing id), once loaded.
 */
async function shown(page: Page, server: Server) {
	const cards = await library(server);
	const images = await page.locator('main .grid > button').evaluateAll((all) =>
		all.map((tile) => {
			const img = tile.querySelector('img')!;
			return {
				label: tile.getAttribute('aria-label'),
				src: img.src,
				loaded: img.complete && img.naturalWidth > 0,
			};
		}),
	);
	return Object.fromEntries(
		cards.map((c) => {
			const img = images.find((i) => i.label === c.name);
			const url = new URL(img!.src);
			const what =
				url.pathname === `/scans/${c.card_id}.jpg`
					? 'photo'
					: url.host === 'cards.scryfall.io' && url.pathname.endsWith(`/${c.scryfall_id}.jpg`)
						? 'art'
						: img!.src;
			return [c.card_id, `${what}${img!.loaded ? '' : ' (not loaded)'}`];
		}),
	);
}

/** Photos for the cards that have one, art for the others. */
const expecting = async (server: Server, photos: boolean) =>
	Object.fromEntries(
		(await library(server)).map((c) => [c.card_id, photos && c.has_photo ? 'photo' : 'art']),
	);

// The header's switch is pressed at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.library.image.toggle-on at ${vp}: switched to photos, the cards that have a photo show it and the others their printing's art; another tab of the browser opens on photos`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp);
		await expect.poll(() => shown(page, server), 'art before').toEqual(await expecting(server, false));

		await press(toggle(page));
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => shown(page, server)).toEqual(await expecting(server, true));

		const tab = await page.context().newPage();
		await tab.goto(page.url());
		await ready(tab);
		await expect(toggle(tab), 'the choice kept in this browser').toHaveAttribute('aria-pressed', 'true');
	});

	test(`2b.library.image.toggle-off at ${vp}: switched back from photos, every tile shows its printing's art; another tab of the browser opens on art`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp);
		await press(toggle(page));
		await expect.poll(() => shown(page, server), 'photos before').toEqual(await expecting(server, true));

		await press(toggle(page));
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(() => shown(page, server)).toEqual(await expecting(server, false));

		const tab = await page.context().newPage();
		await tab.goto(page.url());
		await ready(tab);
		await expect(toggle(tab), 'the choice kept in this browser').toHaveAttribute('aria-pressed', 'false');
	});

	test(`2b.library.image.reload at ${vp}: photos chosen, a reload opens on photos again`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp);
		await press(toggle(page));
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');

		await page.reload();
		await ready(page);
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => shown(page, server)).toEqual(await expecting(server, true));
	});

	test(`2b.library.image.new-context at ${vp}: photos chosen in one browser profile, a new one opens on the printings' art`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const first = await open(server, vp);
		await press(toggle(first));
		await expect(toggle(first)).toHaveAttribute('aria-pressed', 'true');

		const page = await open(server, vp);
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(() => shown(page, server)).toEqual(await expecting(server, false));
	});
}

// A key exists at the three viewports with a keyboard.
for (const vp of MOUSE_VIEWPORTS) {
	test(`2b.library.image.keyboard at ${vp}: on the focused switch, Enter switches to photos and then Space back to art`, async ({
		server,
		open,
	}) => {
		await seed(server);
		const page = await open(server, vp);
		await toggle(page).focus();
		await page.keyboard.press('Enter');
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => shown(page, server), 'Enter: photos').toEqual(await expecting(server, true));
		await page.keyboard.press('Space');
		await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(() => shown(page, server), 'Space: art').toEqual(await expecting(server, false));
	});
}
