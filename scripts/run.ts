// `node scripts/run.ts <config> <file> [arguments]`: runs a file with its settings, for the npm scripts.
//
// With a .env file (or without Doppler on this machine) the file simply runs: it reads .env itself
// (services/env.ts). Otherwise it runs under `doppler run` with that config of the "finalbot" project.
const { spawn, spawnSync }: typeof import('node:child_process') = require('node:child_process');
const fs: typeof import('node:fs') = require('node:fs');
const path: typeof import('node:path') = require('node:path');

const ROOT = path.join(__dirname, '..');
const [config, ...command] = process.argv.slice(2);
// Doppler reads PWD, which Git Bash on Windows sets to a path it can't follow.
const { PWD: _, ...env } = process.env;

const useDoppler = !fs.existsSync(path.join(ROOT, '.env')) && spawnSync('doppler', ['--version'], { stdio: 'ignore' }).status === 0;
const [file, ...args] = useDoppler
	? ['doppler', 'run', '-p', 'finalbot', '-c', config, '--', process.execPath, ...command]
	: [process.execPath, ...command];

const child = spawn(file, args, { cwd: ROOT, env, stdio: 'inherit' });
// Ctrl+C reaches the child too; wait for it to finish cleaning up.
process.on('SIGINT', () => undefined);
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('error', (error) => {
	console.error(error.message);
	process.exitCode = 1;
});
child.on('exit', (code) => {
	process.exitCode = code ?? 1;
});
