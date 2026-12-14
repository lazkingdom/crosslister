/**
 * Runs once when the server starts. Schedules the background jobs (eBay sale check,
 * stuck-task cleanup) so no outside scheduler is needed.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.DISABLE_SCHEDULER === "1") return;
  const g = globalThis as { __clScheduler?: boolean };
  if (g.__clScheduler) return;
  g.__clScheduler = true;

  const { randomBytes } = await import("crypto");
  // The job route checks CRON_SECRET; make one up for this process if none is configured.
  if (!process.env.CRON_SECRET) process.env.CRON_SECRET = randomBytes(24).toString("hex");

  const EVERY_MINUTES = 10;
  const run = async () => {
    try {
      const port = process.env.PORT || "3000";
      const res = await fetch(`http://127.0.0.1:${port}/api/cron/sync`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      const body = await res.text();
      console.log(`[scheduler] sale check ${res.status} ${body.slice(0, 300)}`);
    } catch (e) {
      console.error("[scheduler] sale check failed", e);
    }
  };
  // First run a minute after start (the server must be listening), then every 10 minutes.
  setTimeout(() => {
    run();
    setInterval(run, EVERY_MINUTES * 60 * 1000);
  }, 60 * 1000);
}
