import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkgJson = JSON.parse(
  fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"),
);

// Next.js and React runtime packages are referenced via the framework and JSX transform.
const FRAMEWORK_RUNTIME_DEPS = new Set(["next", "react", "react-dom"]);

function collectSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      files.push(fullPath);
    }
  }
  return files;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPackageImported(pkgName, sources) {
  const escaped = escapeRegExp(pkgName);
  const pattern = new RegExp(
    `(?:from\\s+|import\\s*\\(|require\\s*\\()["']${escaped}(?:/[^"']*)?["']`,
  );
  return sources.some((source) => pattern.test(source));
}

const sourceFiles = collectSourceFiles(path.join(pkgRoot, "src"));
const sourceContents = sourceFiles.map((file) => fs.readFileSync(file, "utf8"));

test("admin-panel does not declare or import unused framer-motion", () => {
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      pkgJson.dependencies ?? {},
      "framer-motion",
    ),
    false,
    "framer-motion must not be listed in dependencies",
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      pkgJson.devDependencies ?? {},
      "framer-motion",
    ),
    false,
    "framer-motion must not be listed in devDependencies",
  );
  assert.equal(
    isPackageImported("framer-motion", sourceContents),
    false,
    "framer-motion should not be imported without being explicitly wired up",
  );
});

test("every non-framework runtime dependency in admin-panel is imported in src/", () => {
  assert.ok(sourceFiles.length > 0, "expected source files under src/");
  const runtimeDeps = Object.keys(pkgJson.dependencies ?? {}).filter(
    (dep) => !FRAMEWORK_RUNTIME_DEPS.has(dep),
  );

  for (const dep of runtimeDeps) {
    assert.equal(
      isPackageImported(dep, sourceContents),
      true,
      `declared dependency "${dep}" is not imported anywhere under packages/admin-panel/src/`,
    );
  }
});
