import { snapshot } from '../harness/server.ts';
import { ALL_VIEWPORTS, choosePhotos, expect, openScanner, scansDone, test } from '../harness/web.ts';

// Choosing photos exists at every viewport. What the test watches starts once the scanner is open, just before
// the photos are chosen: the opening of the scanner itself is not watched.
for (const vp of ALL_VIEWPORTS) {
	test(`2b.cards.scans.answers at ${vp}: while photos are worked on the page still answers: from just before three photos are chosen in the open scanner until every photo has its result, the browser reports no long task of the page's thread (its own measure: the thread busy for 50 ms or longer); nothing stored`, async ({
		server,
		open,
	}) => {
		const page = await open(server, vp);
		const stored = snapshot(server);
		const sheet = await openScanner(page);
		// The browser's own record of the page's long tasks, from here on (Long Tasks API, the `longtask` entry).
		await page.evaluate(() => {
			const seen: number[] = [];
			new PerformanceObserver((list) => {
				for (const e of list.getEntries()) seen.push(Math.round(e.duration));
			}).observe({ type: 'longtask' });
			Object.assign(window, { longTasks: seen });
		});

		await choosePhotos(sheet, 'single-m11-146.jpg', 'single-zen-21.jpg', 'single-neo-172.jpg');
		await scansDone(sheet, 3);

		const long = await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks);
		expect(long, 'the long tasks while the photos were worked on, in ms').toEqual([]);
		expect(snapshot(server), 'nothing stored').toEqual(stored);
	});
}
