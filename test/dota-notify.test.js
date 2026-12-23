const test = require('node:test');
const assert = require('node:assert/strict');

const site = 'https://main.example';
const dota = 'https://dotahub.yohaneowo.com';
const match = {
	matchId: 123,
	accountId: 456,
	heroId: 1,
	kills: 0,
	deaths: 1,
	assists: 0,
	duration: 1800,
	startTime: 1700000000,
	deathEvents: [{ t: 60, by: 2, gold: 30, dead: 10 }],
};

for (const [label, override, base] of [
	['unset', undefined, site],
	['empty', '', site],
	['whitespace', '   ', site],
	['trailing slash', `${dota}/`, dota],
	['surrounding spaces and extra slashes', ` ${dota}/// `, dota],
]) {
	test(`DotaHub notification URLs with DOTA_SITE_URL ${label}`, async (t) => {
		const env = process.env;
		const path = require.resolve('../services/dota/notify.ts');
		t.after(() => {
			process.env = env;
			delete require.cache[path];
		});
		process.env = { ...env, SITE_URL: `${site}//` };
		if (override === undefined) delete process.env.DOTA_SITE_URL;
		else process.env.DOTA_SITE_URL = override;

		let mapUrl;
		t.mock.method(global, 'fetch', async (url) => {
			if (url.startsWith('https://www.dota2.com/')) {
				return Response.json({ result: { data: { heroes: [] } } });
			}
			mapUrl = url;
			return new Response('map', { headers: { 'Content-Type': 'image/png' } });
		});
		const { buildMessage } = require('../services/dota/notify.ts');
		const { embeds, files } = await buildMessage(match);
		const matchUrl = embeds[0].toJSON().url;
		assert.equal(files.length, 1);
		assert.equal(mapUrl, `${base}/api/dotahub/deathmap?match=123&account=456`);
		assert.equal(matchUrl, `${base}/dotahub/matches/123`);
		t.diagnostic(`${mapUrl} | ${matchUrl}`);
	});
}
