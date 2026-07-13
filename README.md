# CKB FailTrace Prototype

Dependency-free prototype for explaining failed Nervos CKB transactions.

CKB FailTrace is not a replacement for `ckb-debugger`, OffCKB, or `ckb-transaction-dumper`. It is the missing explanation layer around them: it reads a transaction artifact, enumerates executable script groups, prints reproducible debugger commands, and reports likely causes from deterministic rules.

## Review Quick Start

Requires Node.js 20 or newer.

```bash
npm run verify
```

That command runs the test suite, lists all fixtures, explains the main xUDT fixture, and renders a Markdown report.

You can also run individual commands:

```bash
npm test
npm run failtrace -- fixtures
npm run failtrace -- explain --tx fixtures/xudt-output-exceeds-input/full-tx.json
npm run failtrace -- explain --tx fixtures/xudt-output-exceeds-input/full-tx.json --json
npm run failtrace -- report --tx fixtures/xudt-output-exceeds-input/full-tx.json --out failtrace-report.md
```

## What It Demonstrates

- Accepts ckb-debugger mock transaction JSON.
- Accepts raw transaction-like JSON with reduced diagnostics.
- Enumerates executable CKB script groups:
  - input lock groups
  - input type groups
  - output type groups
  - never output lock groups
- Identifies a seed set of known scripts:
  - secp256k1-blake160-sighash-all
  - secp256k1-blake160-multisig-all
  - Type ID
  - xUDT
  - Omnilock
- Generates exact `ckb-debugger --tx-file ... --script ...` commands.
- Adds stable finding fingerprints such as `FT-XUDT-AMOUNT-001`.
- Exports terminal, JSON, and Markdown reports.

## Diagnostic Rules In This Prototype

| Finding | What it catches |
| --- | --- |
| `FT-XUDT-AMOUNT-001` | xUDT output amount is greater than input amount |
| `FT-XUDT-DATA-001` | xUDT cell data is not 16 bytes |
| `FT-CAPACITY-OCCUPIED-001` | output capacity is below estimated occupied capacity |
| `FT-CELLDEP-MISSING-001` | executable scripts exist but no `cell_deps` are present |
| `FT-WITNESS-MISSING-001` | lock group has no witness at its first input index |
| `FT-TX-SHAPE-001` | `outputs` and `outputs_data` are not parallel arrays |
| `FT-RAW-CONTEXT-002` | raw transaction lacks resolved input cells |
| `FT-GROUP-OUTPUT-LOCK-001` | user selected an output lock, which CKB does not execute |

## Fixtures

Each fixture has:

- `full-tx.json`: transaction artifact.
- `expected.json`: expected finding IDs and script group selectors.

Run:

```bash
npm run failtrace -- fixtures
```

Current fixture coverage:

| Fixture | Purpose |
| --- | --- |
| `xudt-output-exceeds-input` | maps xUDT amount failure to `ERROR_AMOUNT (-52)` |
| `capacity-too-low` | catches an output below estimated occupied capacity |
| `secp-missing-witness` | catches missing witness for a secp lock group |
| `missing-cell-dep` | catches executable script groups without `cell_deps` |
| `raw-outputs-data-mismatch` | shows raw tx mode and shape diagnostics |

## CLI

```bash
ckb-failtrace explain --tx <full-tx.json>
ckb-failtrace explain --tx <full-tx.json> --json
ckb-failtrace explain --tx <full-tx.json> --group output[0].lock
ckb-failtrace explain --tx <full-tx.json> --debug-result input[0].type=-52
ckb-failtrace groups --tx <full-tx.json>
ckb-failtrace report --tx <full-tx.json> --out failtrace.md
ckb-failtrace fixtures
```

Through npm:

```bash
npm run failtrace -- explain --tx fixtures/xudt-output-exceeds-input/full-tx.json
```

## Design Notes

The script grouping key is structural (`script group type + code_hash + hash_type + args`) rather than the real Molecule script hash. This is good enough for the prototype and keeps it dependency-free. A production version should use CCC or CKB molecule serialization to compute exact hashes.

The occupied-capacity calculation is an estimate based on script/data byte sizes. It catches obvious under-capacity fixtures, but a production version should use canonical CKB occupied-capacity logic.

Raw transaction JSON does not include resolved previous output cells, so FailTrace cannot enumerate input locks or input type groups from raw tx alone. The intended production path is to use OffCKB, `ckb-cli mock-tx dump`, or `ckb-transaction-dumper` to create a full mocked transaction first.

## Next Production Steps

- Add RPC-backed transaction dumping.
- Run native or OffCKB WASM `ckb-debugger` and parse real output.
- Use canonical script hashing and occupied-capacity helpers.
- Expand the known script registry from `ckb-script-error-codes`, OffCKB system scripts, and CCC `KnownScript`.
- Add OffCKB live demo transactions.
- Add redacted issue-report export for maintainer support.

