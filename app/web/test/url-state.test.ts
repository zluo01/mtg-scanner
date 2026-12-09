import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_VIEW, EMPTY_FILTERS } from '../src/lib/filters.ts';
import { createUrlState } from '../src/lib/url-state.ts';
import { withGlobal } from './helpers.ts';

/**
 * Only reading the URL is covered here. Under Node `solid-js` resolves to its server build,
 * where effects never run, so writing the view back to the URL belongs to the browser tests.
 *
 * The stand-in for `window` is the search string and a note of the listeners: no elements.
 */
function windowAt(search: string) {
	const listeners = new Map<string, () => void>();
	return {
		location: { search },
		addEventListener: (type: string, listener: () => void) => void listeners.set(type, listener),
		listeners,
	};
}

test('the view starts from the URL, each setter changes its own part, and popstate reads the URL again', async () => {
	const window = windowAt('?q=bolt&color=W');
	await withGlobal('window', window, () => {
		const state = createUrlState();
		assert.equal(state.query(), 'bolt');
		assert.deepEqual(state.filters().colors, ['W']);

		state.setQuery('zen');
		state.setSort('name');
		assert.deepEqual([state.query(), state.sort(), state.filters().colors], ['zen', 'name', ['W']]);
		state.setFilters(EMPTY_FILTERS);
		assert.deepEqual(state.view(), { query: 'zen', sort: 'name', filters: EMPTY_FILTERS });

		// Back or forward: the browser has changed the URL and says so.
		const onPopState = window.listeners.get('popstate');
		assert.ok(onPopState, 'a popstate listener is registered');
		window.location.search = '?sort=mana';
		onPopState();
		assert.deepEqual(state.view(), { ...DEFAULT_VIEW, sort: 'mana' });
	});
});
