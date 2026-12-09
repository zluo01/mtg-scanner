import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { ImageStore } from '../src/images.ts';
import { tempDir } from './helpers.ts';

const PHOTO = new Uint8Array([1, 2, 3]);

test('a store opened on an existing directory knows the photos already there, and only the photos', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		// What a restart finds: a photo written by the previous process, and a file that is not a photo.
		await new ImageStore(dir).write('a', PHOTO);
		await writeFile(path.join(dir, 'notes.txt'), 'not a photo');

		const images = new ImageStore(dir);
		assert.equal(images.has('a'), true);
		assert.equal(images.has('notes'), false);
		assert.equal(images.has('notes.txt'), false);
		assert.equal(images.has('b'), false);
	} finally {
		await cleanup();
	}
});

test('remove reports whether a photo was removed', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		const images = new ImageStore(dir);
		await images.write('a', PHOTO);
		assert.equal(await images.remove('a'), true);
		assert.equal(images.has('a'), false);
		assert.equal(existsSync(images.pathFor('a')), false);
		assert.equal(await images.remove('a'), false, 'a missing file is not an error');
		assert.equal(await images.remove('never-there'), false);
	} finally {
		await cleanup();
	}
});

test('a copy that fails leaves the target without a photo', async () => {
	const { dir, cleanup } = await tempDir();
	try {
		const images = new ImageStore(dir);
		await assert.rejects(images.copy('missing', 'z'), { code: 'ENOENT' });
		assert.equal(images.has('z'), false);
		assert.equal(existsSync(images.pathFor('z')), false);
	} finally {
		await cleanup();
	}
});
