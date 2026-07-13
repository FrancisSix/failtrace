#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  explainTransaction,
  formatMarkdownReport,
  formatTerminalReport,
  toJsonSafe
} from './failtrace.js';

const args = process.argv.slice(2);

try {
  const { command, options } = parseArgs(args);
  if (options.help) {
    printHelp();
    process.exit(0);
  }

  if (command === 'fixtures') {
    writeOrPrint(formatFixtures(listFixtures()), options.out);
    process.exit(0);
  }

  const txFile = options.tx || options.positionals[0];
  if (!txFile) {
    throw new Error('Missing transaction file. Use --tx <file> or pass a file path.');
  }

  const document = JSON.parse(fs.readFileSync(txFile, 'utf8'));
  const report = explainTransaction(document, {
    txFile,
    group: options.group,
    debugResults: options.debugResults
  });

  if (command === 'groups') {
    if (options.json) {
      writeOrPrint(JSON.stringify(toJsonSafe(report.groups), null, 2), options.out);
    } else {
      writeOrPrint(formatGroups(report), options.out);
    }
    process.exit(0);
  }

  if (command === 'report' || options.markdown) {
    writeOrPrint(formatMarkdownReport(report), options.out);
    process.exit(0);
  }

  if (options.json) {
    writeOrPrint(JSON.stringify(toJsonSafe(report), null, 2), options.out);
  } else {
    writeOrPrint(formatTerminalReport(report), options.out);
  }
} catch (error) {
  console.error(`ckb-failtrace: ${error.message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const commands = new Set(['explain', 'groups', 'report', 'fixtures']);
  const options = {
    tx: null,
    out: null,
    group: null,
    json: false,
    markdown: false,
    help: false,
    debugResults: {},
    positionals: []
  };

  let command = 'explain';
  const tokens = [...argv];
  if (tokens[0] && commands.has(tokens[0])) {
    command = tokens.shift();
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--help' || token === '-h') {
      options.help = true;
    } else if (token === '--tx') {
      options.tx = requireValue(tokens, ++index, '--tx');
    } else if (token === '--out') {
      options.out = requireValue(tokens, ++index, '--out');
    } else if (token === '--group') {
      options.group = requireValue(tokens, ++index, '--group');
    } else if (token === '--json') {
      options.json = true;
    } else if (token === '--markdown') {
      options.markdown = true;
    } else if (token === '--debug-result') {
      const pair = requireValue(tokens, ++index, '--debug-result');
      const [selector, result] = pair.split('=');
      if (!selector || result == null) throw new Error('--debug-result must look like input[0].type=-52');
      options.debugResults[selector] = result;
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    } else {
      options.positionals.push(token);
    }
  }

  return { command, options };
}

function requireValue(tokens, index, optionName) {
  if (!tokens[index]) throw new Error(`${optionName} requires a value`);
  return tokens[index];
}

function writeOrPrint(content, outPath) {
  if (!outPath) {
    process.stdout.write(content);
    return;
  }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, content);
}

function formatGroups(report) {
  const lines = [];
  for (const group of report.groups) {
    lines.push(`${group.id} ${group.selector} ${group.knownScript?.name || 'UnknownScript'}`);
    lines.push(`  command: ${group.debuggerCommand}`);
  }
  return `${lines.join('\n')}\n`;
}

function listFixtures() {
  const fixturesDir = new URL('../fixtures/', import.meta.url);
  return fs
    .readdirSync(fixturesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = new URL(`${entry.name}/`, fixturesDir);
      const expectedPath = new URL('expected.json', dir);
      const txPath = new URL('full-tx.json', dir);
      const expected = fs.existsSync(expectedPath) ? JSON.parse(fs.readFileSync(expectedPath, 'utf8')) : {};
      return {
        name: entry.name,
        description: expected.description || '',
        expectedFindings: expected.expectedFindings || [],
        txFile: path.relative(process.cwd(), fileURLToPath(txPath)).replace(/\\/g, '/')
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function formatFixtures(fixtures) {
  const lines = ['Available fixtures:', ''];
  for (const fixture of fixtures) {
    lines.push(`- ${fixture.name}`);
    if (fixture.description) lines.push(`  ${fixture.description}`);
    lines.push(`  tx: ${fixture.txFile}`);
    lines.push(`  expected findings: ${fixture.expectedFindings.join(', ') || 'none'}`);
  }
  return `${lines.join('\n')}\n`;
}

function printHelp() {
  console.log(`CKB FailTrace Prototype

Usage:
  ckb-failtrace explain --tx <full-tx.json> [--json] [--markdown] [--out <file>]
  ckb-failtrace groups --tx <full-tx.json>
  ckb-failtrace report --tx <full-tx.json> --out failtrace.md
  ckb-failtrace fixtures

Options:
  --tx <file>                  Transaction JSON file
  --group <selector>           Validate a selected script group, e.g. output[0].lock
  --debug-result <sel=code>    Inject debugger result, e.g. input[0].type=-52
  --json                       Print JSON report
  --markdown                   Print Markdown report
  --out <file>                 Write output to file
  -h, --help                   Show help
`);
}
