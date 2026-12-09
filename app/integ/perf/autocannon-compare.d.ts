/** autocannon-compare's documented API (its README, "API"); the package ships no types. */
declare module 'autocannon-compare' {
	import type { Result } from 'autocannon';

	/** One of the three comparisons (compare.js `calculate`): Welch's t-test, alpha 0.10. */
	export interface Comparison {
		/** False when the difference is significant at alpha 0.10. */
		valid: boolean;
		/** (a - b) / b of the means, e.g. "-3.2%". */
		difference: string;
		pValue: number;
		/** "***" below p 0.001, "**" below 0.01, "*" below 0.05, else "". */
		significant: string;
	}
	export interface Compared {
		requests: Comparison;
		throughput: Comparison;
		latency: Comparison;
		/** a's throughput significantly more than 5% above b's. */
		aWins: boolean;
		bWins: boolean;
		equal: boolean;
	}
	/** How the `a` run differs from the `b` run. */
	export default function compare(a: Result, b: Result): Compared;
}
