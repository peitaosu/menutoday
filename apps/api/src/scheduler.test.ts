import { and, eq } from "drizzle-orm";
import cron from "node-cron";
import { describe, expect, it, vi } from "vitest";
import { families, jobRuns, settings } from "@menu-today/db";
import { DEFAULT_SETTINGS } from "@menu-today/domain";
import { buildApp } from "./app.js";
import { HouseholdScheduler, runIdempotentJob } from "./scheduler.js";

describe("HouseholdScheduler", () => {
  it("keeps the first family's backup timezone when another household saves settings", async () => {
    const { app, runtime } = await buildApp({ dbPath: ":memory:" });
    const scheduler = new HouseholdScheduler(runtime);
    const schedule = vi.spyOn(cron, "schedule");
    try {
      for (const [id, timezone] of [["a", "Asia/Tokyo"], ["b", "Europe/Paris"]] as const) {
        const now = new Date().toISOString();
        runtime.db.insert(families).values({ id, name: id, createdAt: now, updatedAt: now }).run();
        runtime.db.insert(settings).values({
          familyId: id,
          payload: JSON.stringify({ ...DEFAULT_SETTINGS, timezone }),
          updatedAt: now
        }).run();
      }
      const onSettingsUpdated: (timezone: string) => void = scheduler.start.bind(scheduler);
      onSettingsUpdated("Europe/Paris");
      expect(schedule).toHaveBeenCalledWith("30 3 * * *", expect.any(Function), { timezone: "Asia/Tokyo" });
    } finally {
      scheduler.stop();
      schedule.mockRestore();
      await app.close();
    }
  });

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
