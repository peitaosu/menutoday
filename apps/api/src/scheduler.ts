import path from "node:path";
import cron, { type ScheduledTask } from "node-cron";
import { and, asc, eq } from "drizzle-orm";
import { families, jobRuns } from "@menu-today/db";
import { DEFAULT_SETTINGS } from "@menu-today/domain";
import { createHotSqliteSnapshot } from "@menu-today/db/backup";
import { loadSettingsRow, type AppRuntime } from "./context.js";

function formatLocalDate(tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export async function runIdempotentJob(
  runtime: AppRuntime,
  jobName: string,
  runKey: string,
  work: () => Promise<string | void>
): Promise<"executed" | "skipped" | "failed"> {
  const existing = runtime.db
    .select()
    .from(jobRuns)
    .where(and(eq(jobRuns.jobName, jobName), eq(jobRuns.runKey, runKey)))
    .get();

  if (existing && existing.status === "ok") {
    return "skipped";
  }

  const now = new Date().toISOString();
  try {
    const detail = (await work()) ?? null;
    runtime.db
      .insert(jobRuns)
      .values({
        jobName,
        runKey,
        ranAt: now,
        status: "ok",
        detail
      })
      .onConflictDoUpdate({
        target: [jobRuns.jobName, jobRuns.runKey],
        set: { ranAt: now, status: "ok", detail }
      })
      .run();
    return "executed";
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Job failed";
    runtime.db
      .insert(jobRuns)
      .values({
        jobName,
        runKey,
        ranAt: now,
        status: "failed",
        detail
      })
      .onConflictDoUpdate({
        target: [jobRuns.jobName, jobRuns.runKey],
        set: { ranAt: now, status: "failed", detail }
      })
      .run();
    return "failed";
  }
}

export class HouseholdScheduler {
  private tasks: ScheduledTask[] = [];

  constructor(private readonly runtime: AppRuntime) {}

  start(timezoneOverride?: string): void {
    this.stop();
    const firstFamily = this.runtime.db
      .select({ id: families.id })
      .from(families)
      .orderBy(asc(families.createdAt), asc(families.id))
      .get();
    const settings = firstFamily
      ? loadSettingsRow(this.runtime.db, firstFamily.id).settings
      : DEFAULT_SETTINGS;
    const tz = timezoneOverride ?? settings.timezone;
    const backupsDir = path.resolve(path.dirname(this.runtime.dbPath), "backups");

    const backupTask = cron.schedule(
      "30 3 * * *",
      () => {
        const day = formatLocalDate(tz);
        void runIdempotentJob(
          this.runtime,
          "hot_backup",
          `hot_backup:${day}`,
          async () => {
            if (this.runtime.dbPath === ":memory:") return "memory-skip";
            return createHotSqliteSnapshot(this.runtime.sqlite, backupsDir);
          }
        );
      },
      { timezone: tz }
    );

    this.tasks.push(backupTask);
  }

  stop(): void {
    for (const task of this.tasks) {
      task.stop();
    }
    this.tasks = [];
  }
}
