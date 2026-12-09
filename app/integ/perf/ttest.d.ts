/**
 * The part of ttest's documented API (its README, "Documentation") the check uses; the package ships no
 * types.
 */
declare module 'ttest' {
	export interface Options {
		/** False (the default): Welch's test, the variances not taken as equal. */
		varEqual?: boolean;
	}
	export interface Test {
		pValue(): number;
		/** The interval of the difference of the means (left - right): [lower, upper]. */
		confidence(): [number, number];
	}
	/** Two samples: a test of the difference of their means, left - right. */
	export default function ttest(left: number[], right: number[], options?: Options): Test;
}
