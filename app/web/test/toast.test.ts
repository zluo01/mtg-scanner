import assert from 'node:assert/strict';
import { test } from 'node:test';

type ToastModule = typeof import('../src/lib/toast.ts');
let instances = 0;

/**
 * The list and the id counter are module state, so every test loads its own instance and
 * cannot be upset by what another test left behind. The query is added at run time because
 * tsc rejects it in a literal specifier.
 */
async function freshToasts(): Promise<ToastModule> {
	const specifier = `../src/lib/toast.ts?instance=${++instances}`;
	return (await import(specifier)) as ToastModule;
}

test('a toast is info unless told otherwise and goes after its own time, four seconds by default', async (t) => {
	const { notify, toasts } = await freshToasts();
	t.mock.timers.enable({ apis: ['setTimeout'] });
	notify('first');
	notify('second', 'error', 1000);
	assert.deepEqual(
		toasts().map(({ message, kind }) => [message, kind]),
		[
			['first', 'info'],
			['second', 'error'],
		],
	);
	const [first, second] = toasts();
	assert.ok(first && second && second.id > first.id, 'ids increase');

	t.mock.timers.tick(1000);
	assert.deepEqual(
		toasts().map((toast) => toast.message),
		['first'],
	);
	t.mock.timers.tick(2999);
	assert.equal(toasts().length, 1, 'still there one millisecond short of four seconds');
	t.mock.timers.tick(1);
	assert.deepEqual(toasts(), []);
});

test('dismiss removes the toast with that id and no other', async (t) => {
	const { dismiss, notify, toasts } = await freshToasts();
	t.mock.timers.enable({ apis: ['setTimeout'] });
	notify('only');
	const only = toasts()[0];
	assert.ok(only);
	dismiss(only.id + 1000);
	assert.deepEqual(toasts(), [only], 'an unknown id removes nothing');
	dismiss(only.id);
	assert.deepEqual(toasts(), []);
});
