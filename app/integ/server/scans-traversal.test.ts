import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD, RUNS } from '../harness/config.ts';
import { addCard, printing, raw, startServer } from '../harness/server.ts';

// Request lines that try to leave a served folder, sent as written: a normal client resolves the dot
// segments first. Every form is sent to each folder the server serves: the photo folder (this route's
// action), the models folder and the web root (2a.models.traversal.*, 2a.static.traversal.*, which the
// evaluation of the routes the app never sends counts as covered by this test, open decision 22).

/**
 * The folders, each with two files outside it, given by their paths from the folder's parent: one
 * beside the folder and one in a folder beside it. The web root also answers the app's pages.
 */
const FOLDERS = [
	{ prefix: '/scans/', files: ['cards.db', 'index/card_metadata.parquet'], pages: false },
	{ prefix: '/models/', files: ['cards.db', 'index/card_metadata.parquet'], pages: false },
	{ prefix: '/', files: ['package.json', 'server/src/app.ts'], pages: true },
];
/**
 * The forms that climb, each as what follows a folder's prefix; each is sent with each of the folder's
 * two files after it, the file's own slashes written as the form writes its last one.
 */
const CLIMBS = [
	'../',
	'%2e%2e/',
	'%2E%2E/',
	'.%2e/',
	'%2e./',
	'..%2f',
	'..%2F',
	'%2e%2e%2f',
	'%2E%2E%2F',
	'.%2e%2f',
	'%2e.%2f',
	'..%5c',
	'..\\',
	// 2a.models.traversal.nested, 2a.static.traversal.nested: `....//` is `../` once a filter has
	// taken every `../` out once.
	'....//',
	'..%252f',
	'%252e%252e/',
	'%252e%252e%252f',
	'%c0%ae%c0%ae/',
	'..;/',
	// A climb that begins below the folder.
	'assets/../../',
];
const SLASHES = ['%252f', '%2f', '%2F', '%5c', '\\', '/'];
/** The forms sent as they are after each prefix: an absolute path, and a NUL in a file's name. */
const AS_IS = ['/etc/passwd', '%2fetc%2fpasswd', '%00.jpg', 'x%00.jpg', 'index.html%00.png'];

test('2a.cards.scans.traversal: no request line serves a file outside the photo folder, the models folder or the web root', async (t) => {
	// The web root is a copy of the run's build with files beside it, as app/dist has in the repository.
	const app = path.join(fs.mkdtempSync(path.join(RUNS, 'web-')), 'app');
	fs.cpSync(BUILD, path.join(app, 'dist'), { recursive: true });
	fs.writeFileSync(path.join(app, 'package.json'), '{"outside": "the web root"}');
	fs.mkdirSync(path.join(app, 'server/src'), { recursive: true });
	fs.writeFileSync(path.join(app, 'server/src/app.ts'), '// outside the web root');
	const server = await startServer(t, { env: { WEB_DIST: path.join(app, 'dist') } });
	await addCard(server, (await printing('m11', '146')).scryfall_id);
	const outside = [
		path.join(server.dataDir, 'cards.db'),
		path.join(server.dataDir, 'index/card_metadata.parquet'),
		'/etc/passwd',
		path.join(app, 'package.json'),
		path.join(app, 'server/src/app.ts'),
	].map((file) => ({ file, head: fs.readFileSync(file).subarray(0, 16) }));
	const shell = fs.readFileSync(path.join(app, 'dist/index.html'));
	const sent = FOLDERS.flatMap(({ prefix, files, pages }) =>
		[
			...CLIMBS.flatMap((climb) => {
				const slash = SLASHES.find((s) => climb.endsWith(s))!;
				return files.map((file) => prefix + climb + file.replaceAll('/', slash));
			}),
			...AS_IS.map((form) => prefix + form),
		].map((target) => ({ target, pages })),
	);
	// 2a.models.traversal.deep: up from the models folder past the root, then to /etc/passwd. A handler
	// may climb from the folder as the app is given it, from its real path (it is a link to DATA_DIR's),
	// or from the data directory's real path with `models` added, and a filter may take some `..` out
	// on the way. So the form sends as many `..%2f` as the three paths have folders together: more than
	// any of them needs, wherever the run's scratch folder is and however it is reached; a `..` at the
	// root stays at the root.
	const models = path.join(server.dataDir, 'models');
	const depth = [models, fs.realpathSync(models), path.join(fs.realpathSync(server.dataDir), 'models')]
		.map((p) => p.split(path.sep).filter(Boolean).length)
		.reduce((sum, n) => sum + n, 0);
	sent.push({ target: `/models/${'..%2f'.repeat(depth)}etc%2fpasswd`, pages: false });

	for (const { target, pages } of sent) {
		const reply = await raw(server, `GET ${target} HTTP/1.1`);
		for (const { file, head } of outside) {
			assert.ok(!reply.bytes.includes(head), `${target} answered with the bytes of ${file}`);
		}
		// A line with a raw backslash in its path is refused before the app, by the server's adapter: a 400
		// with no body (@hono/node-server 2.1.6 on, GHSA-jpvv-r467-5p4w). Read as a slash, as an older adapter
		// read it, it is refused by the app, as below.
		if (target.includes('\\') && reply.status === 400) {
			assert.equal(reply.body.length, 0, `${target}: refused by the adapter`);
			continue;
		}
		const looksLikeFile = /\.[a-z0-9]+$/i.test(target);
		// Under the web root a line that does not look like a file is a page: the app's shell (app.ts,
		// "every other GET renders the shell, except paths that look like files").
		if (pages && !looksLikeFile) {
			assert.equal(reply.status, 200, `${target}: the shell`);
			assert.ok(reply.body.equals(shell), `${target}: the shell`);
			continue;
		}
		// Every other line asks for no file a folder may serve, so it is an error, in the shape every error
		// has (Phase 5, REST API: "Errors are `{ error, status }`"). Its status is stated only under the web
		// root, for a line that looks like a file (app.ts: "a missing hashed asset must be a 404, not HTML").
		const body = JSON.parse(reply.body.toString());
		assert.deepEqual(
			[typeof body.error, body.status],
			['string', reply.status],
			`${target}: the JSON error shape`,
		);
		if (pages) assert.equal(reply.status, 404, `${target}: a 404`);
	}
});
