/** DC-047: one ID follows a user action from the client, through the API, into its job. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const TRACE_HEADER = 'x-request-id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const store = new AsyncLocalStorage<{ traceId: string }>();

/** A client's ID is used only if it is a UUID, so it cannot carry content into the logs. */
export const traceIdFrom = (header: unknown) => typeof header === 'string' && UUID.test(header) ? header.toLowerCase() : randomUUID();
export const runWithTrace = <T>(traceId: string, run: () => T): T => store.run({ traceId }, run);
export const currentTraceId = () => store.getStore()?.traceId ?? null;
