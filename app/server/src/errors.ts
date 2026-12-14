/** Refusals as Hono's HTTPException: a status and the message the client shows (see `app.ts`, onError). */
import { HTTPException } from 'hono/http-exception';

export const badRequest = (message: string): HTTPException => new HTTPException(400, { message });
export const notFound = (message: string): HTTPException => new HTTPException(404, { message });
export const conflict = (message: string): HTTPException => new HTTPException(409, { message });

/** An error as a worker thread sends it: an error does not cross between threads as its own class. */
export interface WorkerFailure {
	message: string;
	stack?: string;
	status?: HTTPException['status'];
}

/** What a worker thread sends of an error, a refusal's status kept. */
export function toWorkerFailure(err: unknown): WorkerFailure {
	const { message, stack } = err as Error;
	return { message, stack, status: err instanceof HTTPException ? err.status : undefined };
}

/** The error a worker thread sent, on the server's thread: a refusal is made a refusal again. */
export function fromWorkerFailure({ message, stack, status }: WorkerFailure): Error {
	const err = status === undefined ? new Error(message) : new HTTPException(status, { message });
	if (stack !== undefined) err.stack = stack;
	return err;
}
