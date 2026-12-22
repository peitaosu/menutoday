import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { jobRuns } from "@menu-today/db";
import { buildApp } from "./app.js";
import { runIdempotentJob } from "./scheduler.js";

describe("HouseholdScheduler job_runs idempotency", () => {
  it("executes once per (job_name, run_key) and skips duplicates", async () => {
    const { app, runtime } = await buildApp({ dbPath: ":memory:" });
    try {
      let calls = 0;
      const first = await runIdempotentJob(
        runtime,
        "hot_backup",
        "hot_backup:2026-12-15",
        async () => {
          calls += 1;
          return "ok";
        }
      );
      const second = await runIdempotentJob(
        runtime,
        "hot_backup",
        "hot_backup:2026-12-15",
        async () => {
          calls += 1;
          return "ok";
        }
      );
      expect(first).toBe("executed");
      expect(second).toBe("skipped");
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("records failures and re-runs a job whose previous attempt failed", async () => {
    const { app, runtime } = await buildApp({ dbPath: ":memory:" });
    try {
      const failing = await runIdempotentJob(
        runtime,
        "hot_backup",
        "hot_backup:2026-12-16",
        async () => {
          throw new Error("disk full");
        }
      );
      expect(failing).toBe("failed");

      const row = runtime.db
        .select()
        .from(jobRuns)
        .where(and(eq(jobRuns.jobName, "hot_backup"), eq(jobRuns.runKey, "hot_backup:2026-12-16")))
        .get();
      expect(row?.status).toBe("failed");
      expect(row?.detail).toBe("disk full");

      let calls = 0;
      const retry = await runIdempotentJob(
        runtime,
        "hot_backup",
        "hot_backup:2026-12-16",
        async () => {
          calls += 1;
          return "ok";
        }
      );
      expect(retry).toBe("executed");
      expect(calls).toBe(1);
    } finally {
      await app.close();
    }
  });
});
