import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { DESIGN_IDS } from '../../../packages/contracts/src/look.js';

// ci.yml's `looks` job runs tests/looks.spec.ts in groups, each picked by LOOK, and LOOK silently
// drops a design no group names. So the groups must be the designs, each once.

test('every design is in exactly one looks group in CI', () => {
  const ci = parse(
    readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  );
  const groups: string[] = ci.jobs.looks?.strategy.matrix.designs ?? [];
  assert.deepEqual(groups.flatMap((g) => g.split(',')).sort(), [...DESIGN_IDS].sort());
});
