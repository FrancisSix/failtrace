# Review Checklist

Use this file when sharing the prototype for Spark review.

## One-command Verification

```bash
npm run verify
```

Expected result:

- 8 tests pass.
- Fixture list prints 5 fixtures.
- The xUDT fixture reports `FT-XUDT-AMOUNT-001`.
- The generated debugger commands include `input.0.lock` and `input.0.type`.
- The Markdown report contains a script group table and finding fingerprint.

## Manual Checks

```bash
npm run failtrace -- explain --tx fixtures/capacity-too-low/full-tx.json
npm run failtrace -- explain --tx fixtures/secp-missing-witness/full-tx.json
npm run failtrace -- explain --tx fixtures/raw-outputs-data-mismatch/full-tx.json
npm run failtrace -- explain --tx fixtures/capacity-too-low/full-tx.json --group output[0].lock
```

Expected findings:

- `capacity-too-low`: `output-0-capacity-too-low`
- `secp-missing-witness`: `missing-witness-input[0].lock`
- `raw-outputs-data-mismatch`: `outputs-data-length-mismatch`, `raw-transaction-lacks-resolved-inputs`
- `--group output[0].lock`: `output-lock-not-executed`

## Reviewer Framing

This prototype proves the core product shape:

- CKB transaction artifacts in.
- Executable script groups out.
- Exact debugger commands out.
- Deterministic failure fingerprints out.
- Fixture-backed expected diagnoses out.

It intentionally does not yet run live RPC dumping or native `ckb-debugger`.
