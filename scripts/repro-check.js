#!/usr/bin/env node
// Starts repro-check.ts. Kept as `node scripts/repro-check.js`: the reproduction instructions name this command.
process.exitCode = require('./repro-check.ts').main(process.argv.slice(2));
