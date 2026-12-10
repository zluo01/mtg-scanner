/** Refusals as Hono's HTTPException: a status and the message the client shows (see `app.ts`, onError). */
import { HTTPException } from 'hono/http-exception';

export const badRequest = (message: string): HTTPException => new HTTPException(400, { message });
export const notFound = (message: string): HTTPException => new HTTPException(404, { message });
export const conflict = (message: string): HTTPException => new HTTPException(409, { message });
