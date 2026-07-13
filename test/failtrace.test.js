import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { explainTransaction, formatMarkdownReport, toJsonSafe } from '../src/failtrace.js';

function loadFixture(name) {
  return JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}/full-tx.json`, import.meta.url), 'utf8'));
}

function fixtureNames() {
  const fixturesDir = new URL('../fixtures/', import.meta.url);
  return fs
    .readdirSync(fixturesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function loadExpected(name) {
  return JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}/expected.json`, import.meta.url), 'utf8'));
}

test('enumerates CKB script groups and diagnoses xUDT amount underflow', () => {
  const report = explainTransaction(loadFixture('xudt-output-exceeds-input'), {
    txFile: 'fixtures/xudt-output-exceeds-input/full-tx.json'
  });

  assert.equal(report.summary.errors, 1);
  assert.ok(report.groups.some((group) => group.selector === 'input[0].type' && group.knownScript?.name === 'XUdt'));
  assert.ok(report.commands.some((command) => command.includes('--script input.0.type')));

  const xudtFinding = report.findings.find((finding) => finding.id === 'xudt-amount-underflow');
  assert.ok(xudtFinding);
  assert.equal(xudtFinding.knownError.code, '-52');
  assert.equal(xudtFinding.knownError.name, 'ERROR_AMOUNT');
});

test('detects output capacity below estimated occupied capacity', () => {
  const report = explainTransaction(loadFixture('capacity-too-low'), {
    txFile: 'fixtures/capacity-too-low/full-tx.json'
  });

  assert.ok(report.findings.some((finding) => finding.id === 'output-0-capacity-too-low'));
});

test('detects missing witness for lock groups', () => {
  const report = explainTransaction(loadFixture('secp-missing-witness'), {
    txFile: 'fixtures/secp-missing-witness/full-tx.json'
  });

  assert.ok(report.findings.some((finding) => finding.id === 'missing-witness-input[0].lock'));
});

test('detects executable scripts without cell deps', () => {
  const report = explainTransaction(loadFixture('missing-cell-dep'), {
    txFile: 'fixtures/missing-cell-dep/full-tx.json'
  });

  assert.ok(report.findings.some((finding) => finding.id === 'missing-cell-deps'));
});

test('handles raw transactions with reduced diagnostics', () => {
  const report = explainTransaction(loadFixture('raw-outputs-data-mismatch'), {
    txFile: 'fixtures/raw-outputs-data-mismatch/full-tx.json'
  });

  assert.equal(report.transaction.format, 'raw-transaction');
  assert.ok(report.findings.some((finding) => finding.id === 'outputs-data-length-mismatch'));
  assert.ok(report.findings.some((finding) => finding.id === 'raw-transaction-lacks-resolved-inputs'));
});

test('flags output lock selection as invalid', () => {
  const report = explainTransaction(loadFixture('capacity-too-low'), {
    txFile: 'fixtures/capacity-too-low/full-tx.json',
    group: 'output[0].lock'
  });

  assert.ok(report.findings.some((finding) => finding.id === 'output-lock-not-executed'));
});

test('renders markdown and JSON-safe report', () => {
  const report = explainTransaction(loadFixture('xudt-output-exceeds-input'), {
    txFile: 'fixtures/xudt-output-exceeds-input/full-tx.json'
  });
  const markdown = formatMarkdownReport(report);
  const json = toJsonSafe(report);

  assert.match(markdown, /CKB FailTrace Report/);
  assert.match(markdown, /Fingerprint/);
  assert.equal(json.findings[0].id, 'xudt-amount-underflow');
  assert.equal(json.findings[0].fingerprint, 'FT-XUDT-AMOUNT-001');
});

test('all review fixtures match expected findings and groups', () => {
  for (const name of fixtureNames()) {
    const expected = loadExpected(name);
    const txFile = path.join('fixtures', name, 'full-tx.json').replace(/\\/g, '/');
    const report = explainTransaction(loadFixture(name), { txFile });
    const findingIds = report.findings.map((finding) => finding.id);
    const groupSelectors = report.groups.map((group) => group.selector);

    for (const expectedFinding of expected.expectedFindings || []) {
      assert.ok(findingIds.includes(expectedFinding), `${name} should include finding ${expectedFinding}`);
    }
    assert.deepEqual(groupSelectors, expected.expectedGroups || [], `${name} script groups changed`);
  }
});
