import { describe, expect, it } from "vitest";
import { formatElapsed, SEANCE_STAGES, visibleStages } from "@/components/seance-stages";

describe("séance stages", () => {
  it("reveals the real lookup steps in order as time passes", () => {
    expect(visibleStages(0).map((s) => s.id)).toEqual(["live"]);
    expect(visibleStages(599).map((s) => s.id)).toEqual(["live"]);
    expect(visibleStages(600).map((s) => s.id)).toEqual(["live", "index"]);
    expect(visibleStages(1_500).map((s) => s.id)).toEqual(["live", "index", "latest"]);
    expect(visibleStages(11_999).map((s) => s.id)).toEqual(["live", "index", "latest"]);
    expect(visibleStages(12_000).map((s) => s.id)).toEqual(["live", "index", "latest", "slow"]);
  });

  it("treats negative time as the start", () => {
    expect(visibleStages(-50).map((s) => s.id)).toEqual(["live"]);
  });

  it("uses the agreed wording and never claims a result", () => {
    expect(SEANCE_STAGES.map((s) => s.text)).toEqual([
      "Knocking on the door (checking the live site)…",
      "Searching the Archive’s index — big sites take ~10 s…",
      "Reading the last words (latest capture)…",
      "Still listening — the Archive is slow right now…",
    ]);
    for (const s of SEANCE_STAGES) expect(s.text).not.toMatch(/found|done|alive|dead|born|died/i);
  });

  it("keeps stages sorted by start time", () => {
    const starts = SEANCE_STAGES.map((s) => s.startsAtMs);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("formats elapsed time", () => {
    expect(formatElapsed(0)).toBe("0 s");
    expect(formatElapsed(7_900)).toBe("7 s");
    expect(formatElapsed(65_000)).toBe("1 min 5 s");
    expect(formatElapsed(-10)).toBe("0 s");
  });
});
