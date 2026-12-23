const path: typeof import('node:path') = require('node:path');

// Reads .env (see .env.example) into process.env. Every entry point loads this before anything else,
// because the other modules read their settings while they load. A variable that is already set wins,
// so Doppler, Docker's env_file and the shell all work without a .env file.

try {
	process.loadEnvFile(path.join(__dirname, '..', '.env'));
}
catch (error) {
	if (error.code !== 'ENOENT') throw error;
}

// The application's id. It is also the first part of the bot token, so TOKEN alone is enough.
function applicationId(env = process.env): string | undefined {
	return env.CLIENT_ID || (env.TOKEN && Buffer.from(env.TOKEN.split('.')[0], 'base64').toString()) || undefined;
}

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

const api = { applicationId, DATA_DIR };
module.exports = api;
export type Api = typeof api;
