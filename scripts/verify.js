import { spawnSync } from 'node:child_process';

const checks = [
  ['npm', ['test']],
  ['npm', ['run', 'failtrace', '--', 'fixtures']],
  ['npm', ['run', 'failtrace', '--', 'explain', '--tx', 'fixtures/xudt-output-exceeds-input/full-tx.json']],
  ['npm', ['run', 'failtrace', '--', 'report', '--tx', 'fixtures/xudt-output-exceeds-input/full-tx.json']]
];

for (const [command, args] of checks) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], { stdio: 'inherit' })
      : spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
  }
  if (result.status !== 0) process.exit(result.status || 1);
}

console.log('\nVerification complete.');
