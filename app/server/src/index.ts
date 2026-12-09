/**
 * Entry point. Validates the data directory, loads the metadata and the
 * index once, starts the scan workers with a model each, then serves the API
 * and the built frontend from a single Node process.
 */
import { existsSync, mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { CardStore } from './db.ts';
import { OnnxCardIdentifier, SCAN_WORKERS, startScanWorkers } from './identify.ts';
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

	const starting = timed(`Loaded visual index, and SigLIP2 model in ${SCAN_WORKERS} scan workers`, () =>
		startScanWorkers(
			{
				indexPath: config.indexPath,
				modelPath: config.embedModelPath,
				rotateRetryBelow: ROTATION_RETRY_THRESHOLD,
			},
			// The server cannot work as it should without one: it stops, as it would not have started (exit 1).
			{ stopped: (why) => shutdown(why.message, 1) },
		),
	);
	const [metadata, workers] = await Promise.all([
		timed('Loaded card metadata', () => loadCardMetadata(config.metadataPath)),
		starting,
	]).catch(async (err) => {
		// A start that fails ends the scan workers before the process exits, once their models have loaded: the
		// process ending while a model loads takes it down (see shutdown.ts).
		await starting.then(
			(started) => started.close(),
			() => {},
		);
		throw err;
	});
	const identifier = new OnnxCardIdentifier(workers.scanners, workers.ntotal, metadata);
	const catalog = new CardCatalog(metadata);
	const search = new NameSearch(metadata);
	log(`Ready: ${identifier.indexed} printings indexed, ${cards.count()} cards in library`);

	const app = createApp({
		cards,
		images,
		identifier,
		search,
		catalog,
		modelsDir: config.modelsDir,
		webDist: config.webDist,
	});
	const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
		log(`Listening on http://${info.address}:${info.port}${config.webDist ? '' : ' (API only)'}`);
	});

	// The whole order of the stop is shutdown.ts's. `serve` makes a node:http server unless it is given another
	// kind; it is given none.
	function shutdown(reason: string, code: number): void {
		log(`${reason}, shutting down`);
		void shutDown({ server: server as Server, workers, cards }, code);
	}
	process.once('SIGINT', () => shutdown('SIGINT received', 0));
	process.once('SIGTERM', () => shutdown('SIGTERM received', 0));
}

main().catch((err) => {
	console.error('Fatal:', err);
	process.exit(1);
});
