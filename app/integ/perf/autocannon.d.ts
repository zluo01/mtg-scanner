/** The part of autocannon's documented API (its README, "API") the check uses; the package ships no types. */
declare module 'autocannon' {
	/** One request of `requests`: what it gives takes the place of the options'. */
	export interface Request {
		method?: string;
		path?: string;
		headers?: Record<string, string>;
		body?: string | Buffer;
		setupRequest?: (request: Request, context: Record<string, unknown>) => Request;
	}
	export interface Options {
		/** The target, its path included. */
		url: string;
		method?: string;
		headers?: Record<string, string>;
		body?: string | Buffer;
		requests?: Request[];
		connections?: number;
		/** The number of requests to make; duration is then ignored. */
		amount?: number;
	}
	/** A histogram of a statistic (hdr-histogram-percentiles-obj). */
	export interface Histogram {
		average: number;
		mean: number;
		stddev: number;
		p50: number;
		p90: number;
		p97_5: number;
		p99: number;
	}
	export interface Result {
		requests: Histogram & { total: number };
		latency: Histogram;
		throughput: Histogram;
		duration: number;
		errors: number;
		timeouts: number;
		non2xx: number;
		statusCodeStats: Record<string, { count: number }>;
	}
	export default function autocannon(options: Options): Promise<Result>;
}
