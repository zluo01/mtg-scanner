/**
 * Entry point. Validates the data directory, loads the metadata and the
 * index once, starts the scan worker with the model and the find worker with
 * the detector, then serves the API and the built frontend from a single Node
 * process.
 */
import { existsSync, mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { CardStore } from './db.ts';
import { startFindWorker } from './find.ts';
import { OnnxCardIdentifier, startScanWorker } from './identify.ts';
import { ImageStore } from './images.ts';
import { Library } from './library.ts';
import { CardCatalog, loadCardMetadata } from './metadata.ts';
import { ROTATION_RETRY_THRESHOLD } from './scan.ts';
import { NameSearch } from './search.ts';
import { shutDown } from './shutdown.ts';

const log = (msg: string): void => console.log(`[${new Date().toISOString()}] ${msg}`);

async function timed<T>(label: string, work: () => Promise<T>): Promise<T> {
	const started = performance.now();
	const result = await work();
	log(`${label} (${((performance.now() - started) / 1000).toFixed(1)}s)`);
	return result;
}

async function main(): Promise<void> {
	const config = loadConfig();
	log(`Data directory: ${config.dataDir}`);

	const { indexPath, metadataPath, embedModelPath, detectorModelPath } = config;
	const missing = [indexPath, metadataPath, embedModelPath, detectorModelPath].filter((p) => !existsSync(p));
	if (missing.length > 0) {
		console.error('Missing required files:');
		for (const p of missing) console.error(`  - ${p}`);
		console.error(
			'\nProvision them from the training pipeline (see docs/phase5-interface.md), then start the server again.',
		);
		process.exit(2);
	}
	if (config.webDist && !existsSync(path.join(config.webDist, 'index.html'))) {
		console.error(
			`Frontend build not found at ${config.webDist}. Run "pnpm build" or set WEB_DIST= for API-only mode.`,
		);
		process.exit(2);
	}

	mkdirSync(config.scansDir, { recursive: true });
	const cards = CardStore.open(config.dbPath);
	const images = new ImageStore(config.scansDir);
	// One row per printing + foil, enforced by the database. A database from
	// before the rule is folded once here, then gets the index for good.
	if (!cards.printingRuleEnforced()) {
		const folded = await new Library(cards, images).dedupeAll();
		cards.enforcePrintingRule();
		log(`Folded ${folded} duplicate rows and enforced one row per printing + foil`);
	}

	// Either worker stopping by itself leaves the server unable to scan: it stops, as it would not have started
	// (exit 1).
	const stopped = (why: Error) => shutdown(why.message, 1);
	const scanning = timed('Loaded visual index, and SigLIP2 model in the scan worker', () =>
		startScanWorker(
			{
				indexPath: config.indexPath,
				modelPath: config.embedModelPath,
				rotateRetryBelow: ROTATION_RETRY_THRESHOLD,
			},
			{ stopped },
		),
	);
	const finding = timed('Loaded the card detector in the find worker', () =>
		startFindWorker(config.detectorModelPath, { stopped }),
	);
	const [metadata, worker, finder] = await Promise.all([
		timed('Loaded card metadata', () => loadCardMetadata(config.metadataPath)),
		scanning,
		finding,
	]).catch(async (err) => {
		// A start that fails ends the workers that started before the process exits, once their models have
		// loaded: the process ending while a model loads takes it down (see shutdown.ts).
		const close = (started: Promise<{ close(): Promise<void> }>) =>
			started.then(
				(w) => w.close(),
				() => {},
			);
		await Promise.all([close(scanning), close(finding)]);
		throw err;
	});
	const identifier = new OnnxCardIdentifier(worker.scan, worker.ntotal, metadata);
	const catalog = new CardCatalog(metadata);
	const search = new NameSearch(metadata);
	log(`Ready: ${identifier.indexed} printings indexed, ${cards.count()} cards in library`);

	const app = createApp({
		cards,
		images,
		identifier,
		finder,
		search,
		catalog,
		webDist: config.webDist,
	});
	const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
		log(`Listening on http://${info.address}:${info.port}${config.webDist ? '' : ' (API only)'}`);
	});

	// The whole order of the stop is shutdown.ts's. `serve` makes a node:http server unless it is given another
	// kind; it is given none.
	function shutdown(reason: string, code: number): void {
		log(`${reason}, shutting down`);
		void shutDown({ server: server as Server, workers: [worker, finder], cards }, code);
	}
	process.once('SIGINT', () => shutdown('SIGINT received', 0));
	process.once('SIGTERM', () => shutdown('SIGTERM received', 0));
}

main().catch((err) => {
	console.error('Fatal:', err);
	process.exit(1);
});
