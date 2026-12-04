import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [directory, count] = process.argv.slice(2);
const shardCount = Number(count);
assert(directory && Number.isSafeInteger(shardCount) && shardCount > 0, "Provide the report directory and shard count.");

function testsIn(suites) {
  return suites.flatMap(suite => [
    ...suite.specs.flatMap(spec => spec.tests.map(test => ({ id: `${test.projectId}/${spec.id}`, test }))),
    ...testsIn(suite.suites ?? []),
  ]);
}

function readTests(filename) {
  const report = JSON.parse(readFileSync(join(directory, filename), "utf8"));
  assert.deepEqual(report.errors, [], `Playwright reported errors in ${filename}.`);
  const tests = testsIn(report.suites);
  assert(tests.length > 0, `No tests in ${filename}.`);
  return tests;
}

const expected = readTests("discovery.json").map(({ id }) => id);
const observed = new Set();
let skipped = 0;
for (let shard = 1; shard <= shardCount; shard++) {
  for (const { id, test } of readTests(`shard-${shard}.json`)) {
    assert(!observed.has(id), `Duplicate Chromium test: ${id}`);
    assert(test.results.length > 0, `No execution result for ${id}`);
    assert(["expected", "skipped"].includes(test.status), `Chromium test ${id} finished ${test.status}.`);
    observed.add(id);
    if (test.status === "skipped") skipped++;
  }
}
assert.deepEqual([...observed].sort(), expected.sort(), "The Chromium shards must cover the entire unsharded inventory exactly once.");
console.log(`Verified ${observed.size} Chromium tests across ${shardCount} shards (${skipped} skipped).`);
