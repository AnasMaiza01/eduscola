import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

/** VITE_GATEWAY_URL of the component tests (vitest.config.mts). */
export const GATEWAY = 'http://gateway.test';

/**
 * The network edge of the component tests. Only answers what a test declares; every other call
 * gets a 501, which the app shows as an error rather than as invented data.
 */
export const server = setupServer(http.all(`${GATEWAY}/*`, () => HttpResponse.json({ message: 'not mocked' }, { status: 501 })));
