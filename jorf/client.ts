import axios from "axios";
import type { AxiosResponse } from "axios";
import { CircuitBreaker, RequestBudget, Semaphore } from "./limiter.ts";

export const JORF_HOST = "jorfsearch.steinertriples.ch";
export const JORF_ORIGIN = `https://${JORF_HOST}`;

/**
 * JORFSearch is run by a volunteer and has no service commitment, so the
 * load sent to it is bounded. Its largest tag answers take about 3 seconds.
 */
const REQUEST_TIMEOUT_MS = 10_000;
const RETRY_MAX = 1;
const BASE_RETRY_DELAY_MS = 300;

/** Ceiling on concurrent upstream requests, whatever the inbound traffic. */
const MAX_CONCURRENT_REQUESTS = 4;

/** Requests allowed to wait for a slot; the following ones fail at once. */
const MAX_QUEUED_REQUESTS = 50;

/** Refuse to buffer a response larger than this. */
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

const BREAKER_THRESHOLD = 5;
const BREAKER_RESET_MS = 60_000;

/** Committed ceiling on requests sent to JORFSearch in any 24 hour window. */
const DAILY_REQUEST_BUDGET = 20_000;
const BUDGET_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Identifies the caller so the maintainer can reach us instead of blocking us. */
const USER_AGENT =
  "JOEL-QR/1.0 (+https://www.joel-officiel.fr; contact@joel-officiel.fr)";

export class UpstreamUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamUnavailableError";
  }
}

const semaphore = new Semaphore(MAX_CONCURRENT_REQUESTS, MAX_QUEUED_REQUESTS);
const breaker = new CircuitBreaker(BREAKER_THRESHOLD, BREAKER_RESET_MS);
const budget = new RequestBudget(DAILY_REQUEST_BUDGET, BUDGET_WINDOW_MS);

const http = axios.create({
  timeout: REQUEST_TIMEOUT_MS,
  maxRedirects: 3,
  maxContentLength: MAX_RESPONSE_BYTES,
  headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
});

/**
 * Only a URL still on the JORFSearch origin may be followed.
 *
 * The people lookup re-requests a URL taken from the upstream response, so
 * without this check the upstream chooses which host we call.
 */
export function isJorfUrl(url: string): boolean {
  try {
    const parsed = new URL(url, JORF_ORIGIN);
    return parsed.protocol === "https:" && parsed.hostname === JORF_HOST;
  } catch {
    return false;
  }
}

function retryable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  if (status === undefined) return true; // network error or timeout
  if (status === 408 || status === 429) return true;
  return status >= 500;
}

function retryDelayMs(attempt: number, error: unknown): number {
  if (axios.isAxiosError(error)) {
    const header = error.response?.headers["retry-after"] as string | undefined;
    const seconds = header === undefined ? NaN : Number(header);
    if (!Number.isNaN(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, 10_000);
    }
  }
  const backoff = BASE_RETRY_DELAY_MS * 2 ** attempt;
  return backoff + Math.random() * backoff; // jitter spreads retries apart
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET a JORFSearch URL, or null when it answers that nothing exists there.
 *
 * Every other failure is an UpstreamUnavailableError, so that a caller cannot
 * mistake an outage for an empty result.
 */
export async function jorfGet<T>(
  url: string,
): Promise<AxiosResponse<T> | null> {
  if (!isJorfUrl(url)) {
    throw new UpstreamUnavailableError(`Refusing to call a non-JORF url.`);
  }
  if (breaker.isOpen) {
    throw new UpstreamUnavailableError("JORFSearch circuit is open.");
  }
  if (semaphore.isFull) {
    throw new UpstreamUnavailableError("Too many requests are waiting.");
  }

  return semaphore.run(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRY_MAX; attempt++) {
      // A request may have waited in the queue while the circuit opened.
      if (breaker.isOpen) {
        throw new UpstreamUnavailableError("JORFSearch circuit is open.");
      }
      if (!budget.tryConsume()) {
        throw new UpstreamUnavailableError(
          "JORFSearch daily budget exhausted.",
        );
      }
      try {
        const response = await http.get<T>(url);
        breaker.recordSuccess();
        return response;
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) {
          breaker.recordSuccess();
          return null;
        }
        lastError = error;
        if (!retryable(error) || attempt === RETRY_MAX) break;
        await wait(retryDelayMs(attempt, error));
      }
    }
    breaker.recordFailure();
    throw new UpstreamUnavailableError(
      lastError instanceof Error ? lastError.message : "Request failed.",
    );
  });
}
