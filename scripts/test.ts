// Each test file runs in a separate process. Cap the fan-out on large machines
// without increasing Node's default on small runners.
const { availableParallelism }: typeof import('node:os') = require('node:os');
const { spawnSync }: typeof import('node:child_process') = require('node:child_process');

const concurrency = Math.min(4, Math.max(1, availableParallelism() - 1));
const result = spawnSync(
	process.execPath,
	['--test', `--test-concurrency=${concurrency}`, 'test/*.test.js', ...process.argv.slice(2)],
	{ stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
