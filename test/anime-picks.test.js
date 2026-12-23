const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../services/adminApi.ts');

test('anime cards use the Trakt target saved by admin for each pick', async (t) => {
	const targets = {
		solo: {
			url: 'https://trakt.tv/shows/solo-leveling/seasons/1',
			season: 1,
			episodes: [13, 25],
			watchable: true,
		},
		film: { url: 'https://trakt.tv/movies/your-name-2016', watchable: true },
		series: {
			url: 'https://trakt.tv/shows/hunter-x-hunter-2011',
			seasonNumbers: [1, 2, 3],
			watchable: false,
		},
		missing: null,
	};
	const requests = [];
	t.mock.method(admin, 'movieRequest', async (method, path, body) => {
		requests.push({ method, path, body });
		return {
			pickId: body.pick,
			mode: 'sequel',
			title: body.pick,
			links: { anilist: 'https://anilist.co/anime/176496' },
			trakt: targets[body.pick],
		};
	});
	const { recommend, handleAnimePickInteraction } = require('../services/anime/picks.ts');
	// Advance the progress polling loop without connecting to Discord or admin.
	t.mock.method(global, 'setTimeout', (callback) => setImmediate(callback));

	for (const [pick, target] of Object.entries(targets)) {
		const { payload } = await recommend('42', { pick });
		const parts = payload.components[0].toJSON().components;
		const text = parts[0].content;
		const buttons = parts.at(-1).components;
		const want = buttons.find((button) => button.label === '想看');
		assert.equal(Boolean(want), Boolean(target));
		assert.equal(
			buttons.some((button) => button.label === '看过了'),
			Boolean(target?.watchable),
		);
		assert.equal(text.includes('只能看链接'), !target);
		assert.equal(buttons.at(-1).url, target?.url ?? 'https://anilist.co/anime/176496');
		if (pick === 'series') assert.match(text, /第 1、2、3 季/);
		if (pick !== 'solo') continue;

		assert.match(text, /第 1 季第 13–25 集/);
		assert.equal(want.custom_id, 'apick:want:solo:42');
		await handleAnimePickInteraction({
			customId: want.custom_id,
			user: { id: '42' },
			deferUpdate: async () => undefined,
			editReply: async () => undefined,
			followUp: async () => undefined,
		});
		assert.deepEqual(requests.at(-1), {
			method: 'POST',
			path: '/anime-picks/42/solo/watchlist',
			body: {},
		});
	}
});
