const zlib: typeof import('node:zlib') = require('node:zlib');

// The picture under /stats: one bar per day, messages above, voice below. Drawn here pixel by pixel
// because the numbers shouldn't leave for a chart service, and a canvas package is a lot of weight for bars.

interface Day {
	// YYYY-MM-DD
	date: string;
	messages: number;
	voiceSeconds: number;
}

const WIDTH = 1000;
const PANEL_HEIGHT = 250;
const PLOT = { left: 100, right: 24, top: 56, bottom: 44 };
// Glyphs are 5x7, drawn this many times larger.
const TEXT_SCALE = 3;

// Palette indexes.
const BACKGROUND = 0;
const GRID = 1;
const TEXT = 2;
const MESSAGES = 3;
const VOICE = 4;
const COLORS = ['191919', '333333', 'a8a8a8', '338ced', 'e76624'];

// Seven rows of five pixels each.
const GLYPHS: Record<string, string> = {
	0: '01110 10001 10011 10101 11001 10001 01110',
	1: '00100 01100 00100 00100 00100 00100 01110',
	2: '01110 10001 00001 00110 01000 10000 11111',
	3: '11110 00001 00001 01110 00001 00001 11110',
	4: '00010 00110 01010 10010 11111 00010 00010',
	5: '11111 10000 11110 00001 00001 10001 01110',
	6: '00110 01000 10000 11110 10001 10001 01110',
	7: '11111 00001 00010 00100 01000 01000 01000',
	8: '01110 10001 10001 01110 10001 10001 01110',
	9: '01110 10001 10001 01111 00001 00010 01100',
	'.': '00000 00000 00000 00000 00000 01100 01100',
	'/': '00001 00001 00010 00100 01000 10000 10000',
	A: '01110 10001 10001 11111 10001 10001 10001',
	C: '01110 10001 10000 10000 10000 10001 01110',
	D: '11110 10001 10001 10001 10001 10001 11110',
	E: '11111 10000 10000 11110 10000 10000 11111',
	G: '01110 10001 10000 10111 10001 10001 01110',
	H: '10001 10001 10001 11111 10001 10001 10001',
	I: '01110 00100 00100 00100 00100 00100 01110',
	K: '10001 10010 10100 11000 10100 10010 10001',
	M: '10001 11011 10101 10101 10001 10001 10001',
	O: '01110 10001 10001 10001 10001 10001 01110',
	P: '11110 10001 10001 11110 10000 10000 10000',
	R: '11110 10001 10001 11110 10100 10010 10001',
	S: '01111 10000 10000 01110 00001 00001 11110',
	U: '10001 10001 10001 10001 10001 10001 01110',
	V: '10001 10001 10001 10001 10001 01010 00100',
	Y: '10001 10001 01010 00100 00100 00100 00100',
};

function encodePng(pixels: Uint8Array, width: number, height: number) {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(zlib.crc32(body), body.length + 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	// 8 bits per pixel, each an index into the palette.
	header.set([8, 3, 0, 0, 0], 8);
	// Every line starts with its filter type: 0, none.
	const lines = Buffer.alloc((width + 1) * height);
	for (let y = 0; y < height; y++) lines.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('PLTE', Buffer.from(COLORS.join(''), 'hex')),
		chunk('IDAT', zlib.deflateSync(lines)),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

// The top of the scale: 1, 2 or 5 times a power of ten, in as many of these as it takes.
function scaleFor(max: number, minStep = 0) {
	const rough = Math.max(max, 1) / 3;
	const power = 10 ** Math.floor(Math.log10(rough));
	const step = Math.max(minStep, [1, 2, 5, 10].map((factor) => factor * power).find((value) => value >= rough)!);
	return { step, top: step * Math.max(1, Math.ceil(max / step)) };
}

function formatTick(value: number) {
	if (value >= 1e6) return `${Number((value / 1e6).toFixed(1))}M`;
	if (value >= 1000) return `${Number((value / 1000).toFixed(1))}K`;
	return String(Number(value.toFixed(1)));
}

function createCanvas(width: number, height: number) {
	const pixels = new Uint8Array(width * height);
	const rect = (left: number, top: number, w: number, h: number, color: number) => {
		for (let y = Math.max(0, top); y < Math.min(height, top + h); y++) {
			pixels.fill(color, y * width + Math.max(0, left), y * width + Math.min(width, left + w));
		}
	};
	const textWidth = (text: string) => (text.length * 6 - 1) * TEXT_SCALE;
	const text = (value: string, left: number, top: number, color: number) => {
		[...value].forEach((char, index) => {
			const lines = GLYPHS[char]?.split(' ') ?? [];
			lines.forEach((line, y) => {
				for (let x = 0; x < 5; x++) {
					if (line[x] === '1') rect(left + (index * 6 + x) * TEXT_SCALE, top + y * TEXT_SCALE, TEXT_SCALE, TEXT_SCALE, color);
				}
			});
		});
	};
	// Rounded where the value ends, square on the baseline.
	const bar = (left: number, top: number, w: number, h: number, color: number) => {
		const radius = Math.min(4, Math.floor(w / 2), h);
		for (let y = 0; y < radius; y++) {
			const inset = Math.round(radius - Math.sqrt(radius ** 2 - (radius - y - 0.5) ** 2));
			rect(left + inset, top + y, w - 2 * inset, 1, color);
		}
		rect(left, top + radius, w, h - radius, color);
	};
	return { pixels, rect, text, textWidth, bar };
}

function drawPanel(canvas: ReturnType<typeof createCanvas>, offset: number, title: string, color: number, minStep: number, days: { date: string; value: number }[]) {
	const plotWidth = WIDTH - PLOT.left - PLOT.right;
	const plotHeight = PANEL_HEIGHT - PLOT.top - PLOT.bottom;
	const baseline = offset + PLOT.top + plotHeight;
	const { step, top } = scaleFor(Math.max(...days.map(({ value }) => value)), minStep);

	canvas.text(title, PLOT.left, offset + 16, TEXT);
	for (let tick = 0; tick <= top + step / 2; tick += step) {
		const y = baseline - Math.round((tick / top) * plotHeight);
		const label = formatTick(tick);
		canvas.rect(PLOT.left, y, plotWidth, 1, GRID);
		canvas.text(label, PLOT.left - 14 - canvas.textWidth(label), y - 10, TEXT);
	}

	const slot = plotWidth / days.length;
	const gap = Math.max(2, Math.round(slot * 0.25));
	// Dates as MM/DD, as many as fit, counted back from today.
	const every = Math.ceil((canvas.textWidth('00/00') + 40) / slot);
	days.forEach(({ date, value }, index) => {
		const left = PLOT.left + Math.round(index * slot + gap / 2);
		const width = Math.max(1, Math.round(slot - gap));
		const height = value > 0 ? Math.max(2, Math.round((value / top) * plotHeight)) : 0;
		canvas.bar(left, baseline - height, width, height, color);
		if ((days.length - 1 - index) % every) return;
		const label = date.slice(5).replace('-', '/');
		const centered = Math.round(left + width / 2 - canvas.textWidth(label) / 2);
		canvas.text(label, Math.min(centered, WIDTH - canvas.textWidth(label) - 4), baseline + 12, TEXT);
	});
}

function drawDailyChart(days: Day[]): Buffer {
	const height = PANEL_HEIGHT * 2;
	const canvas = createCanvas(WIDTH, height);
	canvas.pixels.fill(BACKGROUND);
	drawPanel(canvas, 0, 'MESSAGES PER DAY', MESSAGES, 1, days.map(({ date, messages }) => ({ date, value: messages })));
	drawPanel(canvas, PANEL_HEIGHT, 'VOICE HOURS PER DAY', VOICE, 0, days.map(({ date, voiceSeconds }) => ({ date, value: voiceSeconds / 3600 })));
	return encodePng(canvas.pixels, WIDTH, height);
}

const api = { drawDailyChart, scaleFor, formatTick };
module.exports = api;
export type Api = typeof api;
