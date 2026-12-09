/**
 * A `node:test` reporter for run.ts: one JSON line per test that ended, with its file, its full title
 * and whether it was skipped (`test.skip(`, a `{ skip }` option, `t.skip()`). A test inside a
 * skipped suite never starts and has no line. check.ts counts, for the files a run ran, only the
 * tests that ran.
 */
// A reporter runs in node --test's own process: with the harness's settings it holds a connection to
// the run (config.ts), and so ends when the run is cut off or gone.
import './config.ts';

interface Event {
	type: string;
	data: { file?: string; name: string; skip?: unknown; details?: { type?: string } };
}

export default async function* ran(source: AsyncIterable<Event>): AsyncGenerator<string> {
	for await (const { type, data } of source) {
		if ((type !== 'test:pass' && type !== 'test:fail') || data.details?.type === 'suite') continue;
		yield `${JSON.stringify({ file: data.file, name: data.name, skip: Boolean(data.skip) })}\n`;
	}
}
