// node --import tsx scripts/evaluate-coaching.ts [CONNECT#CODE replay-folder]
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { evaluationArms } from "../src/coachingEvaluation";
import { decisionHistory, type Moment } from "../src/pipeline/decisionHistory";
import { processGame } from "../src/pipeline/processGame";
import { SYSTEM_PROMPT, SYSTEM_PROMPT_CAREER } from "../src/pipeline/prompt";
import { exactStudySlot, replayTape } from "../src/pipeline/replayInvestigation";

const [code, dir] = process.argv.slice(2);
function run(moments: Moment[], label: string) {
  const kind = code ? "career" : "game";
  const arms = evaluationArms({
    kind,
    systemPrompt: code ? SYSTEM_PROMPT_CAREER : SYSTEM_PROMPT,
    userPrompt: "",
    moments,
  });
  console.log(
    JSON.stringify(
      {
        label,
        decisions: moments.length,
        arms: arms.map((a) => ({
          arm: a.arm,
          checks: a.evidence,
          heldOut: a.heldOutOpportunities,
          subsequentMatches: a.followup?.now ?? null,
          subsequentGuardrail: a.followup?.guardrail ?? null,
        })),
      },
      null,
      2,
    ),
  );
}
if (!code && !dir) {
  // The two bundled files are trims of the same game. Never pool them as
  // independent evidence or use them for a claim about later play.
  for (const n of [1, 2]) {
    const result = processGame(path.join("tests", "fixtures", "game" + n + ".slp"), n);
    for (const slot of [0, 1] as const)
      run(decisionHistory(replayTape(result, slot, "Game " + n)), "fixture " + n + " / seat " + slot);
  }
} else {
  if (!code?.includes("#") || !dir) throw new Error("Pass a connect code and a replay directory together.");
  const rows: Moment[] = [];
  let accepted = 0,
    skipped = 0;
  const hashes = new Set<string>();
  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((n) => /\.slp$/i.test(n))) {
    try {
      const file = path.join(dir, name);
      const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
      if (hashes.has(hash)) {
        skipped++;
        continue;
      }
      hashes.add(hash);
      const game = processGame(file, accepted + 1);
      const slot = exactStudySlot(game, code);
      if (slot == null || !game.startAt || !Number.isFinite(Date.parse(game.startAt))) {
        skipped++;
        continue;
      }
      rows.push(...decisionHistory(replayTape(game, slot, "Game " + ++accepted)));
    } catch {
      skipped++;
    }
  }
  console.log({ accepted, skipped });
  if (!accepted) throw new Error("No dated singles games matched the supplied connect code.");
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.frame - b.frame);
  run(rows, "local history");
}
