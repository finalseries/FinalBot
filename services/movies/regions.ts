// Codes Intl knows that aren't countries (or have no cinema listings of their own).
const EXCLUDED = new Set(['EU', 'EZ', 'UN', 'ZZ', 'QO', 'XA', 'XB', 'AC', 'CP', 'DG', 'EA', 'IC', 'TA']);
// Shorter than Intl's official names ("中国香港特别行政区").
const SHORT_NAMES: Record<string, string> = { HK: '香港', MO: '澳门' };
const chineseNames = new Intl.DisplayNames(['zh-Hans'], { type: 'region', fallback: 'none' });

function flag(code: string) {
	return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

function regionLabel(code: string) {
	if (!/^[A-Z]{2}$/.test(code) || EXCLUDED.has(code)) return code;
	const name = SHORT_NAMES[code] ?? chineseNames.of(code);
	return name ? `${flag(code)} ${name}` : code;
}

const api = { regionLabel };
module.exports = api;
export type Api = typeof api;
