// Run as a separate Node process by test/ytdlp-stub.test.js: starts fetchVideo against a yt-dlp stub
// that never finishes, spends the rung's time budget after 300 ms, and reports how it ended.
const { fetchVideo } = require('../../services/sites/video.ts');
const { checkCancellation } = require('./cancellation-driver.js');

checkCancellation((dir) => () => fetchVideo(process.argv[2], dir, 9_800_000));
