// Run as a separate Node process by test/ytdlp-stub.test.js: compresses a file that is over the
// limit with an ffmpeg stub that never finishes, spends the link's time budget after 300 ms, and
// reports how it ended and whether the ffmpeg process is gone.
const fs = require('node:fs');
const path = require('node:path');
const { fitVideoToLimit } = require('../../services/sites/video.ts');
const { checkCancellation } = require('./cancellation-driver.js');

const LIMIT = 12_000_000;

checkCancellation((dir) => {
	const input = path.join(dir, 'input.mp4');
	fs.writeFileSync(input, Buffer.alloc(LIMIT + 1, 1));
	// The clip needs ~770 kbps, above the 700 kbps floor, so ffmpeg is really started.
	return () => fitVideoToLimit(input, dir, LIMIT, undefined, 100, {
		probeFn: async () => ({ duration: 100, width: 1, height: 1, codec: 'h264' }),
	});
});
