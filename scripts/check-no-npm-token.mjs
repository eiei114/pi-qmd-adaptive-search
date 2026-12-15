#!/usr/bin/env node
/**
 * CI guard: reject workflows that reintroduce npm token-based publishing.
 *
 * Reads .github/workflows/*.yml and exits non-zero when a file contains
 * NPM_TOKEN, NODE_AUTH_TOKEN or secrets.NPM_TOKEN, naming the file and line.
 *
 * Usage:
 *   node scripts/check-no-npm-token.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const TOKEN_PATTERNS = ["NPM_TOKEN", "NODE_AUTH_TOKEN", "secrets.NPM_TOKEN"];
const WORKFLOW_DIR = join(process.cwd(), ".github", "workflows");

function main() {
  if (!existsSync(WORKFLOW_DIR)) {
    console.log("publish:guard: no .github/workflows directory; nothing to scan.");
    return 0;
  }

  const files = readdirSync(WORKFLOW_DIR)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort();

  let failed = false;
  for (const file of files) {
    const fullPath = join(WORKFLOW_DIR, file);
    const content = readFileSync(fullPath, "utf8");
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pattern of TOKEN_PATTERNS) {
        if (line.includes(pattern)) {
          console.error(
            `publish:guard: ${file}:${i + 1}: contains npm token identifier "${pattern}"`,
          );
          failed = true;
        }
      }
    }
  }

  if (failed) {
    console.error(
      "publish:guard: token-based npm publish path detected in workflows.",
    );
    return 1;
  }

  console.log(
    "publish:guard: no npm token identifiers found in workflows.",
  );
  return 0;
}

process.exit(main());
