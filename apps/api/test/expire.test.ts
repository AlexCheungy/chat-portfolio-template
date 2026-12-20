import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { DAY, flagsOf, seedThread } from "./seed";

const daysAgo = (d: number) => new Date(Date.now() - d * DAY).toISOString();

describe("scheduled: flag expiry (real local D1)", () => {
  it("closes only open flags older than 14 days", async () => {
    const { id } = await seedThread({
      messages: [{ sender: "visitor", text: "q" }],
      flags: [
        { message: 0, reason: "no_match", createdAt: daysAgo(15) },
        { message: 0, reason: "sensitive_topic", createdAt: daysAgo(1) },
        { message: 0, reason: "asked_for_human", status: "dismissed", createdAt: daysAgo(15) },
      ],
    });
    await worker.scheduled(
      createScheduledController({ cron: "0 6 * * *", scheduledTime: Date.now() }),
      env,
    );
    const flags = await flagsOf(id);
    const statuses = flags.map((f) => `${f.status}/${f.resolution}`).sort();
    expect(statuses).toEqual(["closed/expired", "dismissed/null", "open/null"]);
  });
});
