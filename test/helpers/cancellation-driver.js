const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runWithSignal } = require('../../services/sites/deadline.ts');

async function checkCancellation(prepare) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cancel-driver-'));
	const run = prepare(dir);
	const controller = new AbortController();
	setTimeout(() => controller.abort(new Error('budget spent')), 300);
	const started = Date.now();
	let outcome;
	try {
		await runWithSignal(controller.signal, run);
		outcome = { rejected: false };
	}
	catch (error) {
		outcome = { rejected: true, message: error.message, code: error.code };
	}
	const elapsed = Date.now() - started;
	await new Promise((resolve) => setTimeout(resolve, 300));
	let childAlive = true;
	try {
		process.kill(Number(fs.readFileSync(process.env.STUB_PID_FILE, 'utf8')), 0);
	}
	catch (error) {
		childAlive = error.code !== 'ESRCH';
	}
	fs.rmSync(dir, { recursive: true, force: true });
	console.log(`DRIVER_RESULT ${JSON.stringify({ ...outcome, elapsed, childAlive })}`);
	process.exit(0);
}

module.exports = { checkCancellation };
