// CLI entry point for the analysis pipeline.
// Usage: npx tsx src/pipeline-cli.ts <file.slp> [--target player] [--json]

import { processGame, attachAdaptationSignals, assembleUserPrompt, SYSTEM_PROMPT } from "./pipeline/index.js";
import type { GameResult } from "./pipeline/index.js";

function parseArgs(argv: string[]): {
  filePaths: string[];
  targetPlayer: string | null;
  jsonMode: boolean;
  dir: string | null;
  setNumber: number | null;
  listSets: boolean;
} {
  const args = argv.slice(2);
  const filePaths: string[] = [];
  let targetPlayer: string | null = null;
  let jsonMode = false;
  let dir: string | null = null;
  let setNumber: number | null = null;
  let listSets = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--target" && i + 1 < args.length) {
      targetPlayer = args[++i]!;
    } else if (arg === "--json") {
      jsonMode = true;
    } else if (arg === "--dir" && i + 1 < args.length) {
      dir = args[++i]!;
    } else if (arg === "--set" && i + 1 < args.length) {
      setNumber = parseInt(args[++i]!, 10);
    } else if (arg === "--sets") {
      listSets = true;
    } else if (!arg.startsWith("--")) {
      filePaths.push(arg);
    }
  }

  return { filePaths, targetPlayer, jsonMode, dir, setNumber, listSets };
}

function dumpJson(gameResults: GameResult[]): void {
  const output = {
    games: gameResults.map((r) => ({
      gameSummary: r.gameSummary,
      derivedInsights: {
        [r.gameSummary.players[0].tag]: r.derivedInsights[0],
        [r.gameSummary.players[1].tag]: r.derivedInsights[1],
      },
    })),
  };
  console.log(JSON.stringify(output, null, 2));
}

async function main() {
  const { filePaths, targetPlayer, jsonMode, dir, setNumber, listSets } = parseArgs(process.argv);

  // --dir mode: auto-detect sets from a replay folder
  if (dir || listSets) {
    const { detectSets } = require("./detect-sets") as typeof import("./detect-sets");
    const replayDir = dir || "test-replays";
    const sets = detectSets(replayDir);

    if (listSets || setNumber == null) {
      // List all detected sets
      console.error(`Found ${sets.length} sets in ${replayDir}\n`);
      for (let i = 0; i < sets.length; i++) {
        const set = sets[i]!;
        const wins = [0, 0];
        for (const g of set.games) {
          if (g.winner === set.players[0]) wins[0]!++;
          else if (g.winner === set.players[1]) wins[1]!++;
        }
        const chars = set.games.map((g) => `${g.players[0].character}/${g.players[1].character}`);
        console.error(
          `  ${(i + 1).toString().padStart(2)}. ${set.players[0]} vs ${set.players[1]} — ${set.games.length} game${set.games.length > 1 ? "s" : ""} (${wins[0]}-${wins[1]}) [${chars.join(", ")}]`,
        );
      }
      if (!listSets) {
        console.error(
          "\nUse --set <number> to analyze a set, e.g.: npx tsx src/pipeline-cli.ts --dir test-replays --set 9",
        );
      }
      return;
    }

    // Validate set number
    if (setNumber < 1 || setNumber > sets.length) {
      console.error(`Set ${setNumber} not found. There are ${sets.length} sets.`);
      process.exit(1);
    }

    const selectedSet = sets[setNumber - 1]!;

    // Use the set's file paths, fall through to normal processing
    for (const g of selectedSet.games) {
      filePaths.push(g.filePath);
    }
  }

  if (filePaths.length === 0) {
    console.error(
      "Usage:\n" +
        "  npx tsx src/pipeline-cli.ts <file1.slp> [file2.slp ...] [--target player] [--json]\n" +
        "  npx tsx src/pipeline-cli.ts --dir <replay-folder> [--sets]\n" +
        "  npx tsx src/pipeline-cli.ts --dir <replay-folder> --set <number> [--target player] [--json]",
    );
    process.exit(1);
  }

  // Process all games
  const gameResults: GameResult[] = [];
  for (let i = 0; i < filePaths.length; i++) {
    gameResults.push(processGame(filePaths[i]!, i + 1));
  }

  const first = gameResults[0]!.gameSummary.players[0];
  const targetTag = targetPlayer ?? (first.connectCode || first.tag);
  attachAdaptationSignals(gameResults, targetTag);

  // JSON-only mode
  if (jsonMode) {
    dumpJson(gameResults);
    return;
  }

  const userPrompt = assembleUserPrompt(gameResults, targetTag);

  // Status output
  for (const r of gameResults) {
    const g = r.gameSummary;
    console.error(
      `Game ${g.gameNumber}: ${g.stage} — ${g.players[0].tag} (${g.players[0].character}) vs ${g.players[1].tag} (${g.players[1].character})`,
    );
  }
  console.error(`Perspective: ${targetTag}`);

  // Resolve LLM config from user config + env vars
  const configMod = require("./config") as typeof import("./config");
  const llmMod = require("./llm") as typeof import("./llm");
  const userConfig = configMod.loadConfig();
  const llmConfig: import("./llm").LLMConfig = {
    modelId: llmMod.getActiveModelId(userConfig),
    activeProvider: userConfig.activeProvider,
    apiKeys: userConfig.apiKeys,
    localEndpoint: userConfig.localEndpoint,
    azureEndpoint: userConfig.azureEndpoint,
  };

  if (!llmConfig.modelId) {
    console.error("No AI model selected. Run: npx tsx src/setup.ts --model <model-id> --<provider>-key <key>");
    process.exit(1);
  }
  console.error(`Calling ${llmMod.getModelLabel(llmConfig.modelId)}...`);

  try {
    const { gameStudy, writeCoaching } = await import("./investigativeCoaching.js");
    const analysis = await writeCoaching(
      {
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        config: llmConfig,
      },
      gameStudy(gameResults, targetTag),
    );
    console.log(analysis);
  } catch (err) {
    console.error(`\nError: ${err instanceof Error ? err.message : String(err)}`);
    console.error("Game summary data (so your analysis isn't lost):\n");
    dumpJson(gameResults);
    process.exit(1);
  }
}

// Only run when executed directly, not when imported
if (require.main === module) {
  main();
}
