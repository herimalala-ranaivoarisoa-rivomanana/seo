import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, describe, expect, it } from "vitest";
import {
  SsrfBlockedError,
  SsrfProtectionService,
} from "../src/crawler/ssrf-protection.service.js";

/**
 * Phase 9 resilience/security (worker):
 * - SSRF policy: private/reserved/localhost/metadata targets and hosts
 *   resolving to them are refused; public hosts pass; redirect targets are
 *   re-validated per hop (resolveRedirect + assertUrlAllowed composition).
 * - BullMQ idempotency: duplicate jobId executes exactly once.
 * - BullMQ retry: transient processor failure succeeds on retry attempt.
 * Redis suites use unique queue names (a locally running worker must not
 * steal test jobs) and skip when REDIS_URL is unset.
 */

const fakeResolver = async (hostname: string): Promise<string[]> => {
  const table: Record<string, string[]> = {
    "example.com": ["93.184.216.34"],
    "evil.example": ["10.0.0.8"],
    "meta.example": ["169.254.169.254"],
    "dual.example": ["93.184.216.34", "192.168.1.1"],
  };
  const found = table[hostname];
  if (!found) throw new Error(`ENOTFOUND ${hostname}`);
  return found;
};

describe("SSRF protection policy", () => {
  const ssrf = new SsrfProtectionService(fakeResolver);

  it("allows public hosts and public IP literals", async () => {
    await expect(ssrf.assertUrlAllowed("https://example.com/path?q=1")).resolves.toBeInstanceOf(URL);
    await expect(ssrf.assertUrlAllowed("http://8.8.8.8/")).resolves.toBeInstanceOf(URL);
  });

  it("blocks localhost and .local names", async () => {
    for (const url of ["http://localhost/admin", "http://api.localhost/", "http://printer.local/"]) {
      await expect(ssrf.assertUrlAllowed(url)).rejects.toBeInstanceOf(SsrfBlockedError);
    }
  });

  it("blocks private/reserved/metadata IP literals", async () => {
    for (const url of [
      "http://127.0.0.1:4000/api/v1/health",
      "http://10.0.0.5/",
      "http://172.16.4.4/",
      "http://192.168.1.1/router",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://0.0.0.0/",
    ]) {
      await expect(ssrf.assertUrlAllowed(url)).rejects.toBeInstanceOf(SsrfBlockedError);
    }
  });

  it("blocks hosts resolving to private addresses (incl. mixed public+private)", async () => {
    await expect(ssrf.assertUrlAllowed("https://evil.example/")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("https://meta.example/")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("https://dual.example/")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("blocks non-HTTP schemes, invalid URLs and DNS failures (fail closed)", async () => {
    await expect(ssrf.assertUrlAllowed("file:///etc/passwd")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("not a url")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("https://unknown-host.invalid/")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("re-validates redirect targets per hop", async () => {
    const hop = ssrf.resolveRedirect("https://example.com/start", "http://169.254.169.254/latest/meta-data");
    expect(hop).toBe("http://169.254.169.254/latest/meta-data");
    await expect(ssrf.assertUrlAllowed(hop)).rejects.toBeInstanceOf(SsrfBlockedError);
    const relative = ssrf.resolveRedirect("https://example.com/a/b", "../c");
    await expect(ssrf.assertUrlAllowed(relative)).resolves.toBeInstanceOf(URL);
  });
});

const describeRedis = process.env.REDIS_URL ? describe : describe.skip;

describeRedis("BullMQ idempotency + retry behavior", () => {
  const makeConnection = () =>
    new Redis(process.env.REDIS_URL as string, { maxRetriesPerRequest: null });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const idemQueueName = `phase9-idem-${suffix}`;
  const retryQueueName = `phase9-retry-${suffix}`;

  const idemQueue = new Queue(idemQueueName, { connection: makeConnection() });
  const idemEvents = new QueueEvents(idemQueueName, { connection: makeConnection() });
  const retryQueue = new Queue(retryQueueName, { connection: makeConnection() });
  const retryEvents = new QueueEvents(retryQueueName, { connection: makeConnection() });

  let idemExecutions = 0;
  const idemWorker = new Worker(
    idemQueueName,
    async () => {
      idemExecutions += 1;
      return { executions: idemExecutions };
    },
    { connection: makeConnection() },
  );

  let retryAttempts = 0;
  const retryWorker = new Worker(
    retryQueueName,
    async () => {
      retryAttempts += 1;
      if (retryAttempts === 1) throw new Error("transient failure (test)");
      return { attempts: retryAttempts };
    },
    { connection: makeConnection() },
  );

  afterAll(async () => {
    await idemWorker.close();
    await retryWorker.close();
    await idemEvents.close();
    await retryEvents.close();
    await idemQueue.close();
    await retryQueue.close();
  });

  it("duplicate jobId executes exactly once (idempotent enqueue)", async () => {
    await idemEvents.waitUntilReady();
    const jobId = `idem-${suffix}`;
    const first = await idemQueue.add("probe", { organizationId: "org-1", idempotencyKey: jobId }, { jobId });
    const second = await idemQueue.add("probe", { organizationId: "org-1", idempotencyKey: jobId }, { jobId });
    expect(second.id).toBe(first.id);
    const result = await first.waitUntilFinished(idemEvents, 30_000);
    expect(result).toMatchObject({ executions: 1 });
    expect(idemExecutions).toBe(1);
  });

  it("failed attempt is retried with backoff and then succeeds", async () => {
    await retryEvents.waitUntilReady();
    const job = await retryQueue.add(
      "flaky",
      { organizationId: "org-1", idempotencyKey: `flaky-${suffix}` },
      { jobId: `flaky-${suffix}`, attempts: 2, backoff: { type: "exponential", delay: 200 } },
    );
    const result = await job.waitUntilFinished(retryEvents, 30_000);
    expect(result).toMatchObject({ attempts: 2 });
    expect(retryAttempts).toBe(2);
  });
});
