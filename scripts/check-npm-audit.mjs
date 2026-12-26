#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const policyPath = resolve(root, ".github/npm-audit-allowlist.json");
const policy = JSON.parse(readFileSync(policyPath, "utf8"));
const allowed = new Set(Object.keys(policy.advisories ?? {}));
const workspaces = [
  ".",
  "agent",
  "frontend",
  "whatsapp",
  "packages/admin-panel",
  "packages/bridge",
  "packages/monitoring",
  "packages/vault-client",
  "packages/vault-ui",
];
const selectedWorkspace = process.argv[2];
if (selectedWorkspace && !workspaces.includes(selectedWorkspace)) {
  console.error(`Unknown workspace: ${selectedWorkspace}`);
  process.exit(2);
}
const workspacesToCheck = selectedWorkspace ? [selectedWorkspace] : workspaces;
const blockedSeverities = new Set(["high", "critical"]);
const failures = [];

for (const workspace of workspacesToCheck) {
  const result = spawnSync("npm", ["audit", "--package-lock-only", "--json"], {
    cwd: resolve(root, workspace),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    failures.push(`${workspace}: npm audit did not return valid JSON`);
    continue;
  }

  for (const [name, vulnerability] of Object.entries(report.vulnerabilities ?? {})) {
    if (!blockedSeverities.has(vulnerability.severity)) continue;

    const advisories = (vulnerability.via ?? [])
      .filter((entry) => typeof entry === "object" && entry !== null)
      .map((entry) => entry.url ?? String(entry.source ?? ""))
      .filter(Boolean);
    const unapproved = advisories.filter((advisory) => !allowed.has(advisory));

    if (unapproved.length > 0) {
      failures.push(
        `${workspace}: ${name} (${vulnerability.severity}) -> ${unapproved.join(", ")}`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error("npm audit policy violations:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`npm audit policy passed for ${workspacesToCheck.length} JavaScript workspace(s).`);
