const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('LINE publishes only the supported files that fit the reply and image budgets', async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'line-media-test-'));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	process.env.LINE_MEDIA_DIR = path.join(root, 'public');
	process.env.FFMPEG_PATH = 'ffmpeg';
	const { publishFiles } = require('../services/publicMedia.ts');
	const image = (name, size) => {
		const input = path.join(root, name);
		fs.writeFileSync(input, Buffer.alloc(size));
		return { name, path: input };
	};
	const files = [image('a.gif', 100), image('b.webp', 100), image('c.jpg', 10_000_001), image('d.png', 1_000_000), image('e.jpg', 100)];
	const [file] = await publishFiles(files, 1);
	const dest = path.join(process.env.LINE_MEDIA_DIR, file.urlPath);
	assert.equal(file.type, 'image');
	assert.equal(file.previewUrlPath, file.urlPath);
	assert.deepEqual(fs.readdirSync(path.dirname(dest)), ['d.png']);

	await t.test('the caption counts published files after both download and reply limits', async () => {
		const { attachFiles, attachmentNote } = require('../services/sites/download.ts');
		const media = await attachFiles({ files: [] }, 4, root, 300, undefined, async (index) => image(`item-${index}.jpg`, 100));
		assert.match(media.note, /只附上 3 个/);
		const published = await publishFiles(media.files, 2);
		assert.equal(attachmentNote(media, published.length), '共 4 个媒体，只附上 2 个');
		assert.equal(attachmentNote({ files, note: 'preview' }, files.length), 'preview');
	});

	await t.test('large images use a separate preview of at most 1 MB', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'ffmpeg not installed' }, async () => {
		const input = path.join(root, 'original.png');
		const generated = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=1024x1024', '-frames:v', '1', '-compression_level', '0', input], { encoding: 'utf8' });
		assert.equal(generated.status, 0, generated.stderr);
		assert.ok(fs.statSync(input).size > 1_000_000);
		const [large] = await publishFiles([{ path: input, name: 'original.png' }], 1);
		assert.equal(large.type, 'image');
		assert.notEqual(large.urlPath, large.previewUrlPath);
		const { size } = fs.statSync(path.join(process.env.LINE_MEDIA_DIR, large.previewUrlPath));
		assert.ok(size > 0 && size <= 1_000_000);
	});
});
