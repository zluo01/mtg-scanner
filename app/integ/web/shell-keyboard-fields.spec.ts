import type { Locator, Page } from '@playwright/test';
import { importCards, photo } from '../harness/server.ts';
import { ALL_VIEWPORTS, expect, press, test, VIEWPORTS, type Viewport, viewportOf } from '../harness/web.ts';

/** Ten sets and eleven artists, so that both find boxes of the filter sheet exist (past six entries). */
const ELEVEN = `Count,Name,Edition,Collector Number
1,Inferno Titan,m11,146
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
`;

/**
 * The on-screen keyboard, simulated as in Phase 5 and the judge's B7: the visual viewport reported
 * `height` px tall from `offsetTop`, and its `resize` (the keyboard) or `scroll` (a pan); `null` takes
 * the keyboard away. Returns after two frames, once the page has laid out what followed.
 */
const visualViewport = (
	page: Page,
	height: number | null,
	offsetTop = 0,
	event: 'resize' | 'scroll' = 'resize',
) =>
	page.evaluate(
		([h, o, e]) => {
			const vv = window.visualViewport!;
			if (h === null) {
				delete (vv as unknown as Record<string, unknown>).height;
				delete (vv as unknown as Record<string, unknown>).offsetTop;
			} else {
				Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
				Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => o });
			}
			vv.dispatchEvent(new Event(e));
			return new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
		},
		[height, offsetTop, event] as const,
	);

/** The visible height with the keyboard up: 58.6 % of the screen, Phase 5's phone ratio. */
const keyboardUp = (vp: Viewport) => Math.round(VIEWPORTS[vp].viewport.height * 0.586);

/**
 * Where the open sheet and its field are: the sheet's box, the field's box, the box of every element
 * between them that clips (its scrolling area among them), that area's scroll position, whether the
 * field is what is found at its centre and 2 px inside its top and bottom, the focus, its value.
 */
const where = (page: Page, placeholder: string) =>
	page.evaluate((ph) => {
		const sheet = document.querySelector('dialog[open]')!;
		const field = sheet.querySelector<HTMLInputElement>(`input[placeholder="${ph}"]`)!;
		const box = (el: Element) => {
			const r = el.getBoundingClientRect();
			return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
		};
		const clips: { top: number; bottom: number }[] = [];
		let scroller: Element | null = null;
		for (let el = field.parentElement; el && el !== sheet; el = el.parentElement) {
			const overflow = getComputedStyle(el).overflowY;
			if (overflow !== 'visible') clips.push(box(el));
			if (!scroller && (overflow === 'auto' || overflow === 'scroll')) scroller = el;
		}
		const f = field.getBoundingClientRect();
		const x = f.left + f.width / 2;
		return {
			sheet: box(sheet),
			field: box(field),
			clips,
			scrollTop: scroller?.scrollTop ?? null,
			seen: [f.top + 2, f.top + f.height / 2, f.bottom - 2].every(
				(y) => document.elementFromPoint(x, y) === field,
			),
			focused: document.activeElement === field,
			value: field.value,
		};
	}, placeholder);

type Where = Awaited<ReturnType<typeof where>>;

/** What keeps the field from being wholly in sight in the band `top`..`bottom`; less than 1 px does not count. */
function hidden(w: Where, top: number, bottom: number): string[] {
	const out = (
		what: string,
		inner: { top: number; bottom: number },
		outer: { top: number; bottom: number },
	) =>
		inner.top <= outer.top - 1 || inner.bottom >= outer.bottom + 1
			? [`${what} ${inner.top}-${inner.bottom} outside ${outer.top}-${outer.bottom}`]
			: [];
	return [
		...out('the sheet', w.sheet, { top, bottom }),
		...out('the field', w.field, { top, bottom }),
		...out('the field, in its sheet', w.field, w.sheet),
		...w.clips.flatMap((c) => out('the field, in a box that clips it', w.field, c)),
		...(w.seen ? [] : ['the field is not what is seen at its centre, top and bottom']),
		...(w.focused ? [] : ['the field has lost the focus']),
	];
}

/** A tap at the phone and the tablet, a click elsewhere, at the field's centre, as a finger lands. */
async function tapField(page: Page, placeholder: string) {
	const box = (await page.locator(`dialog[open] input[placeholder="${placeholder}"]`).boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	if (VIEWPORTS[viewportOf(page)].hasTouch) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

/**
 * B7 steps 2 to 6 for a field of the open sheet: tapped, the keyboard up, the field wholly in sight
 * (and, below 640 px, the sheet on the visible bottom at most 92 % of it); a pan of 100 px moves the
 * sheet 100 px with its own scroll position kept; the keyboard gone, the sheet back where it was.
 */
async function keyboardOver(page: Page, placeholder: string) {
	const vp = viewportOf(page);
	const h = keyboardUp(vp);
	await tapField(page, placeholder);
	const before = await where(page, placeholder);
	expect(before.focused, 'focused by the tap').toBe(true);

	await visualViewport(page, h);
	const up = await where(page, placeholder);
	expect(hidden(up, 0, h), `${placeholder}, keyboard up`).toEqual([]);
	if (VIEWPORTS[vp].viewport.width < 640) {
		expect(up.sheet.bottom, 'on the bottom of the visible area').toBe(h);
		expect(up.sheet.bottom - up.sheet.top, 'at most 92 % of it').toBeLessThanOrEqual(0.92 * h);
	}

	await visualViewport(page, h, 100, 'scroll');
	const panned = await where(page, placeholder);
	expect(panned.sheet, `${placeholder}, panned: the sheet 100 px lower`).toEqual({
		...up.sheet,
		top: up.sheet.top + 100,
		bottom: up.sheet.bottom + 100,
	});
	expect(panned.scrollTop, 'its own scroll position kept').toBe(up.scrollTop);

	await visualViewport(page, null);
	expect((await where(page, placeholder)).sheet, `${placeholder}, keyboard gone: where it was`).toEqual(
		before.sheet,
	);
}

/** B7 step 7: tapped, the keyboard up, one letter typed: it is in the field, and the field still wholly in sight. */
async function typeOne(page: Page, placeholder: string) {
	const h = keyboardUp(viewportOf(page));
	await tapField(page, placeholder);
	await visualViewport(page, h);
	await page.keyboard.type('a');
	await page.evaluate(
		() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
	const typed = await where(page, placeholder);
	expect(typed.value.endsWith('a'), 'the letter typed into the field').toBe(true);
	expect(hidden(typed, 0, h), `${placeholder}, a letter typed`).toEqual([]);
	await visualViewport(page, null);
}

/** Open Filters with the sheet's own scrolling area moved to put the find box `placeholder` where it is asked. */
async function filtersWith(page: Page, placeholder: string, at: 'just in sight' | 'sheet at its end') {
	await press(page.getByRole('button', { name: /^Filters/ }));
	await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
	await page.evaluate(
		([ph, end]) => {
			const field = document.querySelector<HTMLInputElement>(`dialog[open] input[placeholder="${ph}"]`)!;
			let area = field.parentElement!;
			while (getComputedStyle(area).overflowY !== 'auto') area = area.parentElement!;
			if (end) area.scrollTop = area.scrollHeight;
			else
				area.scrollTop += Math.max(
					0,
					Math.ceil(field.getBoundingClientRect().bottom - area.getBoundingClientRect().bottom),
				);
			return new Promise<void>((done) => requestAnimationFrame(() => done()));
		},
		[placeholder, at === 'sheet at its end'] as const,
	);
}

/** Both find boxes of the filter sheet, at both places the judge found them lost (B7 step 1), then a letter typed. */
async function findBoxes(page: Page) {
	const filters = page.getByRole('dialog', { name: 'Filters' });
	for (const placeholder of ['Find a set', 'Find an artist']) {
		for (const at of ['just in sight', 'sheet at its end'] as const) {
			await filtersWith(page, placeholder, at);
			await keyboardOver(page, placeholder);
			await press(filters.getByRole('button', { name: 'Close' }));
			await expect(filters).toBeHidden();
		}
		await filtersWith(page, placeholder, 'just in sight');
		await typeOne(page, placeholder);
		await press(filters.getByRole('button', { name: 'Close' }));
		await expect(filters).toBeHidden();
	}
}

const SEARCH = 'Card name, or set and number';

/**
 * The card search opens searching for the card's name; until its printings are listed the sheet is
 * still growing, and the field moves with it.
 */
async function listed(sheet: Locator) {
	await expect(sheet.locator('ul > li').first()).toBeVisible();
	await expect(sheet.getByRole('status')).toHaveCount(0);
}

// The phone's bottom sheet with a text field and the on-screen keyboard.
test(`2b.vv.filters-find.keyboard-up at phone: with the keyboard up the filter sheet sits on the bottom of the visible area, at most 92 % of it, and the find box just tapped is wholly in sight, wherever it was; a pan moves the sheet with it; it goes back when the keyboard goes`, async ({
	server,
	open,
}) => {
	await importCards(server, ELEVEN);
	await findBoxes(await open(server, 'phone'));
});

// Ruling 19: every viewport is supported, and a centred sheet is placed above the keyboard as well.
for (const vp of ['tablet', '1080p', '2k', '4k'] as const) {
	test(`2b.vv.modal-not-fitted at ${vp}: with the keyboard up the centred filter sheet is placed inside the visible area and the find box just tapped is wholly in sight, wherever it was; a pan moves the sheet with it; it goes back when the keyboard goes`, async ({
		server,
		open,
	}) => {
		await importCards(server, ELEVEN);
		await findBoxes(await open(server, vp));
	});
}

// The card search in the card detail and in the scan review: their fields exist at every viewport.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.vv.change-printing.keyboard-up at ${vp}: with the keyboard up the card detail's Change printing sheet lies inside the visible area with its search field wholly in sight, also after a letter; a pan moves it; it goes back when the keyboard goes`, async ({
		server,
		open,
	}) => {
		await importCards(server, 'Count,Name,Edition,Collector Number\n1,Kor Outfitter,zen,21\n');
		const page = await open(server, vp);
		const detail = page.getByRole('dialog', { name: 'Card details' });
		await press(page.locator('main').getByRole('button', { name: 'Kor Outfitter', exact: true }));
		await press(detail.getByRole('button', { name: 'Wrong card?' }));
		await expect(detail.getByRole('heading', { name: 'Change printing' })).toBeVisible();
		await listed(detail);
		await keyboardOver(page, SEARCH);
		await typeOne(page, SEARCH);
	});

	test(`2b.vv.find-the-card.keyboard-up at ${vp}: with the keyboard up the scan review's Find the card sheet lies inside the visible area with its search field wholly in sight, also after a letter; a pan moves it; it goes back when the keyboard goes`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		await press(page.getByRole('button', { name: 'Scan a card' }));
		const scanner = page.getByRole('dialog', { name: 'Scan cards' });
		await scanner.locator('input[type=file]').setInputFiles(photo('single-zen-21.jpg'));
		await press(scanner.getByRole('button', { name: 'Wrong card' }));
		await press(scanner.getByRole('button', { name: 'Search instead' }));
		await expect(scanner.getByRole('heading', { name: 'Find the card' })).toBeVisible();
		await listed(scanner);
		await keyboardOver(page, SEARCH);
		await typeOne(page, SEARCH);
	});
}
