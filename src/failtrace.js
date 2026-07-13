const SHANNONS_PER_CKB = 100000000n;

const KNOWN_SCRIPTS = new Map(
  [
    {
      codeHash: '00000000000000000000000000000000000000000000000000545950455f4944',
      name: 'TypeId',
      docs: 'https://docs.nervos.org/docs/script/type-id',
      errorCodes: {
        '-1': { name: 'ERROR_ARGS', meaning: 'Type ID args are invalid.' },
        '-2': { name: 'ERROR_TOO_MANY_CELLS', meaning: 'Type ID group has too many input/output cells.' },
        '-3': { name: 'ERROR_INVALID_INPUT_HASH', meaning: 'Type ID creation hash does not match the first input.' }
      }
    },
    {
      codeHash: '9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
      name: 'Secp256k1Blake160SighashAll',
      docs: 'https://docs.nervos.org/docs/ecosystem-scripts/secp256k1_blake160_sighash_all',
      errorCodes: {
        '-1': { name: 'ERROR_ARGUMENTS_LEN', meaning: 'Lock args length is invalid.' },
        '-31': { name: 'SECP_SIGNATURE_ERROR', meaning: 'Signature verification failed or witness is malformed.' }
      }
    },
    {
      codeHash: '709f3fda12f561cfacf92273c57a98fede188a3f1a59b1f888d113f9cce08649',
      name: 'Secp256k1Blake160SighashAll',
      docs: 'https://github.com/nervosnetwork/ckb-script-error-codes'
    },
    {
      codeHash: '5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8',
      name: 'Secp256k1Blake160MultisigAll',
      docs: 'https://docs.nervos.org/docs/ecosystem-scripts/secp256k1_blake160_multisig_all'
    },
    {
      codeHash: '50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95',
      name: 'XUdt',
      docs: 'https://docs.nervos.org/docs/ecosystem-scripts/xudt',
      errorCodes: {
        '-1': { name: 'ERROR_ARGUMENTS_LEN', meaning: 'xUDT script args length is invalid.' },
        '-2': { name: 'ERROR_ENCODING', meaning: 'xUDT cell data or extension encoding is invalid.' },
        '-52': { name: 'ERROR_AMOUNT', meaning: 'xUDT output amount exceeds input amount.' }
      }
    },
    {
      codeHash: '9b819793a64463aed77c615d6cb226eea5487ccfc0783043a587254cda2b6f26',
      name: 'Omnilock',
      docs: 'https://docs.nervos.org/docs/ecosystem-scripts/omnilock',
      errorCodes: {
        '-1': { name: 'ERROR_IDENTITY_ARGUMENTS_LEN', meaning: 'Omnilock identity args length is invalid.' },
        '-2': { name: 'ERROR_ENCODING', meaning: 'Omnilock witness or args encoding is invalid.' }
      }
    }
  ].map((entry) => [entry.codeHash, entry])
);

const SEVERITY_ORDER = {
  error: 0,
  warning: 1,
  info: 2
};

const FINGERPRINTS = {
  'output-lock-not-executed': 'FT-GROUP-OUTPUT-LOCK-001',
  'raw-tx-missing-input-context': 'FT-RAW-CONTEXT-001',
  'outputs-data-length-mismatch': 'FT-TX-SHAPE-001',
  'raw-transaction-lacks-resolved-inputs': 'FT-RAW-CONTEXT-002',
  'missing-cell-deps': 'FT-CELLDEP-MISSING-001',
  'capacity-created-from-nothing': 'FT-CAPACITY-BALANCE-001',
  'no-fee-detected': 'FT-FEE-ZERO-001',
  'xudt-amount-underflow': 'FT-XUDT-AMOUNT-001',
  'xudt-possible-missing-change': 'FT-XUDT-CHANGE-001'
};

export function explainTransaction(document, options = {}) {
  const model = normalizeDocument(document, options);
  const groups = enumerateScriptGroups(model);
  const findings = [];

  analyzeSelectedGroup(model, options, findings);
  analyzeTransactionShape(model, findings);
  analyzeCellDeps(model, groups, findings);
  analyzeCapacity(model, findings);
  analyzeWitnesses(model, groups, findings);
  analyzeXudt(model, groups, findings);
  analyzeDebuggerResults(model, groups, options, findings);

  findings.sort((a, b) => {
    const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    return bySeverity || a.id.localeCompare(b.id);
  });

  return {
    tool: 'ckb-failtrace-prototype',
    version: '0.1.0',
    source: model.source,
    transaction: {
      format: model.format,
      inputs: model.inputs.length,
      resolvedInputs: model.inputCells.filter(Boolean).length,
      outputs: model.outputs.length,
      outputsData: model.outputsData.length,
      cellDeps: model.cellDeps.length,
      witnesses: model.witnesses.length
    },
    groups,
    commands: groups.map((group) => group.debuggerCommand),
    findings,
    summary: summarize(findings)
  };
}

export function normalizeDocument(document, options = {}) {
  const hasMockInfo = Boolean(document.mock_info);
  const tx = document.tx || document.transaction || document;
  const inputMocks = document.mock_info?.inputs || [];

  return {
    source: {
      txFile: options.txFile || null,
      note: hasMockInfo ? 'ckb-debugger mock transaction' : 'raw transaction or transaction-like JSON'
    },
    format: hasMockInfo ? 'mock-transaction' : 'raw-transaction',
    raw: document,
    failtrace: document.failtrace || {},
    tx,
    inputs: tx.inputs || [],
    inputCells: inputMocks.map((entry) => ({
      input: entry.input,
      output: normalizeOutput(entry.output),
      data: entry.data || '0x'
    })),
    outputs: (tx.outputs || []).map(normalizeOutput),
    outputsData: tx.outputs_data || tx.outputsData || [],
    cellDeps: tx.cell_deps || tx.cellDeps || [],
    cellDepMocks: document.mock_info?.cell_deps || [],
    witnesses: tx.witnesses || []
  };
}

export function enumerateScriptGroups(model) {
  const groupsByKey = new Map();

  const addGroupMember = ({ kind, cellType, index, script }) => {
    if (!script) return;
    const key = `${kind}:${scriptKey(script)}`;
    let group = groupsByKey.get(key);
    if (!group) {
      const knownScript = identifyKnownScript(script);
      group = {
        id: `group-${groupsByKey.size + 1}`,
        kind,
        script,
        scriptKey: key,
        knownScript,
        inputIndexes: [],
        outputIndexes: [],
        selectors: []
      };
      groupsByKey.set(key, group);
    }

    if (cellType === 'input') group.inputIndexes.push(index);
    if (cellType === 'output') group.outputIndexes.push(index);
    group.selectors.push(selectorFor(cellType, index, kind));
  };

  for (const [index, cell] of model.inputCells.entries()) {
    if (!cell?.output) continue;
    addGroupMember({ kind: 'lock', cellType: 'input', index, script: cell.output.lock });
    addGroupMember({ kind: 'type', cellType: 'input', index, script: cell.output.type });
  }

  for (const [index, output] of model.outputs.entries()) {
    addGroupMember({ kind: 'type', cellType: 'output', index, script: output.type });
  }

  return [...groupsByKey.values()].map((group, index) => {
    const selector = chooseRepresentativeSelector(group);
    return {
      ...group,
      id: `group-${index + 1}`,
      selector,
      debuggerSelector: toDebuggerSelector(selector),
      debuggerCommand: buildDebuggerCommand(model.source.txFile, selector)
    };
  });
}

export function formatTerminalReport(report) {
  const lines = [];
  lines.push('CKB FailTrace Prototype');
  lines.push('');
  lines.push('Summary:');
  lines.push(`  status: ${report.summary.status}`);
  lines.push(`  findings: ${report.findings.length} (${report.summary.errors} errors, ${report.summary.warnings} warnings)`);
  if (report.summary.topFinding) lines.push(`  top finding: ${report.summary.topFinding}`);
  lines.push('');
  lines.push('Source:');
  lines.push(`  tx file: ${report.source.txFile || '<in-memory>'}`);
  lines.push(`  format: ${report.transaction.format}`);
  lines.push('');
  lines.push('Transaction:');
  lines.push(`  inputs: ${report.transaction.inputs} (${report.transaction.resolvedInputs} resolved)`);
  lines.push(`  outputs: ${report.transaction.outputs}`);
  lines.push(`  cell_deps: ${report.transaction.cellDeps}`);
  lines.push(`  witnesses: ${report.transaction.witnesses}`);
  lines.push('');
  lines.push('Executable script groups:');
  if (report.groups.length === 0) {
    lines.push('  none found; raw transactions need resolved input cells for lock/input type groups');
  } else {
    for (const group of report.groups) {
      lines.push(
        `  ${group.id} ${group.selector.padEnd(16)} ${group.knownScript?.name || 'UnknownScript'} ` +
          `inputs=[${group.inputIndexes.join(',')}] outputs=[${group.outputIndexes.join(',')}]`
      );
    }
  }
  lines.push('');
  lines.push('Findings:');
  if (report.findings.length === 0) {
    lines.push('  No findings. This prototype may still miss custom script failures.');
  } else {
    for (const finding of report.findings) {
      lines.push(`  [${finding.severity.toUpperCase()}] ${finding.title}`);
      lines.push(`    id: ${finding.id}`);
      lines.push(`    fingerprint: ${finding.fingerprint}`);
      lines.push(`    confidence: ${finding.confidence}`);
      if (finding.scriptGroup) lines.push(`    script group: ${finding.scriptGroup}`);
      for (const evidence of finding.evidence || []) {
        lines.push(`    evidence: ${evidence}`);
      }
      if (finding.knownError) {
        lines.push(`    known error: ${finding.knownError.code} ${finding.knownError.name}`);
        lines.push(`    meaning: ${finding.knownError.meaning}`);
      }
      if (finding.suggestedFix) lines.push(`    suggested fix: ${finding.suggestedFix}`);
    }
  }
  lines.push('');
  lines.push('Debugger commands:');
  if (report.commands.length === 0) {
    lines.push('  none');
  } else {
    for (const command of report.commands) lines.push(`  ${command}`);
  }
  return `${lines.join('\n')}\n`;
}

export function formatMarkdownReport(report) {
  const lines = [];
  lines.push('# CKB FailTrace Report');
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Source: \`${report.source.txFile || '<in-memory>'}\``);
  lines.push(`- Format: \`${report.transaction.format}\``);
  lines.push(`- Findings: ${report.findings.length}`);
  lines.push(`- Errors: ${report.summary.errors}`);
  lines.push(`- Warnings: ${report.summary.warnings}`);
  lines.push(`- Status: \`${report.summary.status}\``);
  if (report.summary.topFinding) lines.push(`- Top finding: ${report.summary.topFinding}`);
  lines.push('');
  lines.push('## Script Groups');
  lines.push('');
  lines.push('| ID | Selector | Known Script | Inputs | Outputs | Debugger Command |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const group of report.groups) {
    lines.push(
      `| ${group.id} | \`${group.selector}\` | ${group.knownScript?.name || 'UnknownScript'} | ` +
        `${group.inputIndexes.join(', ')} | ${group.outputIndexes.join(', ')} | \`${group.debuggerCommand}\` |`
    );
  }
  if (report.groups.length === 0) lines.push('| - | - | - | - | - | - |');
  lines.push('');
  lines.push('## Findings');
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('No findings.');
  }
  for (const finding of report.findings) {
    lines.push(`### ${finding.severity.toUpperCase()}: ${finding.title}`);
    lines.push('');
    lines.push(`- ID: \`${finding.id}\``);
    lines.push(`- Fingerprint: \`${finding.fingerprint}\``);
    lines.push(`- Confidence: \`${finding.confidence}\``);
    if (finding.scriptGroup) lines.push(`- Script group: \`${finding.scriptGroup}\``);
    if (finding.knownError) {
      lines.push(`- Known error: \`${finding.knownError.code} ${finding.knownError.name}\``);
      lines.push(`- Meaning: ${finding.knownError.meaning}`);
    }
    if (finding.evidence?.length) {
      lines.push('- Evidence:');
      for (const evidence of finding.evidence) lines.push(`  - ${evidence}`);
    }
    if (finding.suggestedFix) lines.push(`- Suggested fix: ${finding.suggestedFix}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function toJsonSafe(value) {
  return JSON.parse(
    JSON.stringify(value, (_key, nestedValue) => (typeof nestedValue === 'bigint' ? nestedValue.toString() : nestedValue))
  );
}

function analyzeSelectedGroup(model, options, findings) {
  if (!options.group) return;
  if (/^output\[\d+\]\.lock$/i.test(options.group)) {
    addFinding(findings, {
      id: 'output-lock-not-executed',
      severity: 'error',
      confidence: 'high',
      title: 'Output lock scripts are not executable script groups',
      scriptGroup: options.group,
      evidence: ['CKB executes input lock scripts and input/output type scripts, but not output lock scripts.'],
      suggestedFix: 'Choose an input lock group or an input/output type group, such as input[0].lock or output[0].type.'
    });
  }
  if (model.inputCells.length === 0 && /^input\[\d+\]\./i.test(options.group)) {
    addFinding(findings, {
      id: 'raw-tx-missing-input-context',
      severity: 'warning',
      confidence: 'high',
      title: 'Raw transaction lacks resolved input cells',
      scriptGroup: options.group,
      evidence: ['The transaction has no mock_info.inputs section, so input locks and input types cannot be inspected.'],
      suggestedFix: 'Provide a ckb-debugger mock transaction dump or use RPC-backed dumping before explaining.'
    });
  }
}

function analyzeTransactionShape(model, findings) {
  if (model.outputs.length !== model.outputsData.length) {
    addFinding(findings, {
      id: 'outputs-data-length-mismatch',
      severity: 'error',
      confidence: 'high',
      title: 'outputs and outputs_data length mismatch',
      evidence: [`outputs=${model.outputs.length}`, `outputs_data=${model.outputsData.length}`],
      suggestedFix: 'Make outputs_data a parallel array with exactly one data item for each output cell.'
    });
  }

  if (model.format === 'raw-transaction' && model.inputs.length > 0 && model.inputCells.length === 0) {
    addFinding(findings, {
      id: 'raw-transaction-lacks-resolved-inputs',
      severity: 'warning',
      confidence: 'high',
      title: 'Raw transaction has no resolved input cell context',
      evidence: ['Input lock/type script groups require previous output cells, which raw tx JSON does not include.'],
      suggestedFix: 'Create a full mocked transaction with ckb-transaction-dumper, ckb-cli mock-tx dump, or OffCKB.'
    });
  }
}

function analyzeCellDeps(model, groups, findings) {
  if (groups.length === 0 || model.cellDeps.length > 0) return;
  const knownNames = [...new Set(groups.map((group) => group.knownScript?.name).filter(Boolean))];
  addFinding(findings, {
    id: 'missing-cell-deps',
    severity: 'error',
    confidence: 'medium',
    title: 'Transaction has executable scripts but no cell_deps',
    evidence: [
      `executable script groups=${groups.length}`,
      `known scripts=${knownNames.length ? knownNames.join(', ') : 'none detected'}`
    ],
    suggestedFix: 'Add the code cell or dep group for each executable lock/type script.'
  });
}

function analyzeCapacity(model, findings) {
  for (const [index, output] of model.outputs.entries()) {
    const data = model.outputsData[index] || '0x';
    const capacity = parseHexBigInt(output.capacity);
    const occupiedBytes = estimateOccupiedBytes(output, data);
    const required = BigInt(occupiedBytes) * SHANNONS_PER_CKB;
    if (capacity < required) {
      addFinding(findings, {
        id: `output-${index}-capacity-too-low`,
        severity: 'error',
        confidence: 'high',
        title: `Output ${index} capacity is below estimated occupied capacity`,
        evidence: [
          `capacity=${formatCkb(capacity)} CKB`,
          `estimated occupied bytes=${occupiedBytes}`,
          `estimated minimum=${formatCkb(required)} CKB`
        ],
        suggestedFix: 'Increase the output capacity or reduce lock/type args or cell data size.'
      });
    }
  }

  if (model.inputCells.length === model.inputs.length && model.inputCells.length > 0) {
    const inputTotal = model.inputCells.reduce((sum, cell) => sum + parseHexBigInt(cell.output.capacity), 0n);
    const outputTotal = model.outputs.reduce((sum, output) => sum + parseHexBigInt(output.capacity), 0n);
    if (inputTotal < outputTotal) {
      addFinding(findings, {
        id: 'capacity-created-from-nothing',
        severity: 'error',
        confidence: 'high',
        title: 'Output capacity exceeds input capacity',
        evidence: [`input capacity=${formatCkb(inputTotal)} CKB`, `output capacity=${formatCkb(outputTotal)} CKB`],
        suggestedFix: 'Add enough input capacity, reduce outputs, or correct change calculation.'
      });
    } else if (inputTotal === outputTotal) {
      addFinding(findings, {
        id: 'no-fee-detected',
        severity: 'warning',
        confidence: 'medium',
        title: 'No transaction fee detected',
        evidence: [`input capacity=${formatCkb(inputTotal)} CKB`, `output capacity=${formatCkb(outputTotal)} CKB`],
        suggestedFix: 'Make sure fee completion ran after capacity completion.'
      });
    }
  }
}

function analyzeWitnesses(model, groups, findings) {
  for (const group of groups.filter((candidate) => candidate.kind === 'lock')) {
    const firstInput = group.inputIndexes[0];
    const witness = model.witnesses[firstInput];
    if (isEmptyHex(witness)) {
      addFinding(findings, {
        id: `missing-witness-${group.selector}`,
        severity: 'error',
        confidence: group.knownScript?.name?.startsWith('Secp256k1') ? 'high' : 'medium',
        title: `Lock group ${group.selector} has no witness at input index ${firstInput}`,
        scriptGroup: group.selector,
        evidence: [`witnesses[${firstInput}]=${witness || '<missing>'}`, `known script=${group.knownScript?.name || 'UnknownScript'}`],
        suggestedFix: 'Sign the completed transaction and place the lock witness at the first input index in the lock group.'
      });
    }
  }
}

function analyzeXudt(model, groups, findings) {
  for (const group of groups.filter((candidate) => candidate.knownScript?.name === 'XUdt')) {
    const inputAmounts = [];
    const outputAmounts = [];

    for (const index of group.inputIndexes) {
      const data = model.inputCells[index]?.data || '0x';
      if (hexByteLength(data) !== 16) {
        addFinding(findings, {
          id: `xudt-input-${index}-data-length`,
          severity: 'error',
          confidence: 'high',
          title: `xUDT input ${index} data is not 16 bytes`,
          scriptGroup: group.selector,
          evidence: [`data bytes=${hexByteLength(data)}`],
          knownError: knownError(group.knownScript, '-2'),
          suggestedFix: 'Encode xUDT amounts as a 16-byte little-endian unsigned integer.'
        });
      } else {
        inputAmounts.push(readLeUint128(data));
      }
    }

    for (const index of group.outputIndexes) {
      const data = model.outputsData[index] || '0x';
      if (hexByteLength(data) !== 16) {
        addFinding(findings, {
          id: `xudt-output-${index}-data-length`,
          severity: 'error',
          confidence: 'high',
          title: `xUDT output ${index} data is not 16 bytes`,
          scriptGroup: group.selector,
          evidence: [`data bytes=${hexByteLength(data)}`],
          knownError: knownError(group.knownScript, '-2'),
          suggestedFix: 'Encode xUDT amounts as a 16-byte little-endian unsigned integer.'
        });
      } else {
        outputAmounts.push(readLeUint128(data));
      }
    }

    if (inputAmounts.length === group.inputIndexes.length && outputAmounts.length === group.outputIndexes.length) {
      const inputTotal = inputAmounts.reduce((sum, amount) => sum + amount, 0n);
      const outputTotal = outputAmounts.reduce((sum, amount) => sum + amount, 0n);
      if (inputTotal < outputTotal) {
        addFinding(findings, {
          id: 'xudt-amount-underflow',
          severity: 'error',
          confidence: 'high',
          title: 'xUDT output amount exceeds input amount',
          scriptGroup: group.selector,
          evidence: [`input token amount=${inputTotal}`, `output token amount=${outputTotal}`],
          knownError: knownError(group.knownScript, '-52'),
          suggestedFix: 'Add enough xUDT input cells or fix the recipient/change outputs. In CCC, call udt.completeBy before completing CKB capacity and fee.'
        });
      } else if (inputTotal > outputTotal && outputTotal > 0n) {
        addFinding(findings, {
          id: 'xudt-possible-missing-change',
          severity: 'warning',
          confidence: 'low',
          title: 'xUDT input amount is greater than output amount',
          scriptGroup: group.selector,
          evidence: [`input token amount=${inputTotal}`, `output token amount=${outputTotal}`],
          suggestedFix: 'If this is a transfer rather than an intentional burn, add a token change output. In CCC, call udt.completeBy.'
        });
      }
    }
  }
}

function analyzeDebuggerResults(model, groups, options, findings) {
  const debuggerResults = {
    ...(model.failtrace.debuggerResults || {}),
    ...(options.debugResults || {})
  };

  for (const group of groups) {
    const result = debuggerResults[group.selector] || debuggerResults[group.debuggerSelector];
    if (result == null) continue;
    const runResult = typeof result === 'object' ? String(result.runResult ?? result.result) : String(result);
    if (runResult === '0') continue;
    addFinding(findings, {
      id: `debugger-nonzero-${group.selector}`,
      severity: 'error',
      confidence: 'high',
      title: `Debugger returned non-zero for ${group.selector}`,
      scriptGroup: group.selector,
      evidence: [`Run result: ${runResult}`],
      knownError: knownError(group.knownScript, runResult),
      suggestedFix: 'Inspect this script group first; the generated debugger command reproduces the failing execution.'
    });
  }
}

function summarize(findings) {
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  const warnings = findings.filter((finding) => finding.severity === 'warning').length;
  return {
    errors,
    warnings,
    infos: findings.filter((finding) => finding.severity === 'info').length,
    status: errors > 0 ? 'failing' : warnings > 0 ? 'needs-review' : 'no-findings',
    topFinding: findings[0]?.title || null
  };
}

function addFinding(findings, finding) {
  const id = finding.id;
  findings.push({
    evidence: [],
    fingerprint: fingerprintFor(id),
    ...finding
  });
}

function fingerprintFor(id) {
  if (FINGERPRINTS[id]) return FINGERPRINTS[id];
  if (id.startsWith('output-') && id.endsWith('-capacity-too-low')) return 'FT-CAPACITY-OCCUPIED-001';
  if (id.startsWith('missing-witness-')) return 'FT-WITNESS-MISSING-001';
  if (id.startsWith('xudt-input-') || id.startsWith('xudt-output-')) return 'FT-XUDT-DATA-001';
  if (id.startsWith('debugger-nonzero-')) return 'FT-DEBUGGER-NONZERO-001';
  return `FT-${id.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

function normalizeOutput(output = {}) {
  return {
    capacity: output.capacity || '0x0',
    lock: normalizeScript(output.lock),
    type: output.type ? normalizeScript(output.type) : null
  };
}

function normalizeScript(script = {}) {
  return {
    codeHash: script.code_hash || script.codeHash || '0x',
    hashType: script.hash_type || script.hashType || 'data',
    args: script.args || '0x'
  };
}

function identifyKnownScript(script) {
  return KNOWN_SCRIPTS.get(strip0x(script.codeHash).toLowerCase()) || null;
}

function knownError(knownScript, code) {
  if (!knownScript?.errorCodes?.[String(code)]) return null;
  return {
    code: String(code),
    ...knownScript.errorCodes[String(code)]
  };
}

function selectorFor(cellType, index, kind) {
  return `${cellType}[${index}].${kind}`;
}

function chooseRepresentativeSelector(group) {
  if (group.kind === 'lock') return selectorFor('input', group.inputIndexes[0], 'lock');
  if (group.inputIndexes.length > 0) return selectorFor('input', group.inputIndexes[0], 'type');
  return selectorFor('output', group.outputIndexes[0], 'type');
}

function toDebuggerSelector(selector) {
  return selector.replace(/\[(\d+)\]/g, '.$1').replace(/\s+/g, '');
}

function buildDebuggerCommand(txFile, selector) {
  return `ckb-debugger --tx-file ${shellQuote(txFile || '<tx-file>')} --script ${toDebuggerSelector(selector)}`;
}

function shellQuote(value) {
  if (value === '<tx-file>') return value;
  return /[\s"`]/.test(value) ? `"${String(value).replace(/"/g, '\\"')}"` : String(value);
}

function scriptKey(script) {
  return `${strip0x(script.codeHash).toLowerCase()}:${String(script.hashType).toLowerCase()}:${strip0x(script.args).toLowerCase()}`;
}

function parseHexBigInt(hex) {
  const stripped = strip0x(hex);
  if (!stripped) return 0n;
  return BigInt(`0x${stripped}`);
}

function strip0x(value = '') {
  return String(value).startsWith('0x') || String(value).startsWith('0X') ? String(value).slice(2) : String(value);
}

function hexByteLength(value = '0x') {
  const stripped = strip0x(value);
  if (stripped.length === 0) return 0;
  return Math.ceil(stripped.length / 2);
}

function isEmptyHex(value) {
  return value == null || strip0x(value).length === 0;
}

function estimateOccupiedBytes(output, data) {
  return 8 + scriptOccupiedBytes(output.lock) + scriptOccupiedBytes(output.type) + hexByteLength(data);
}

function scriptOccupiedBytes(script) {
  if (!script) return 0;
  return 32 + 1 + hexByteLength(script.args);
}

function formatCkb(shannons) {
  const whole = shannons / SHANNONS_PER_CKB;
  const fraction = (shannons % SHANNONS_PER_CKB).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

function readLeUint128(hex) {
  const stripped = strip0x(hex).padEnd(32, '0').slice(0, 32);
  const bytes = stripped.match(/../g) || [];
  return BigInt(`0x${bytes.reverse().join('')}`);
}
