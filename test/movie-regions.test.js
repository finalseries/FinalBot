const { test } = require('node:test');
const assert = require('node:assert/strict');
const { regionLabel } = require('../services/movies/regions.ts');

test('region labels preserve short names and unknown input', () => {
	assert.deepEqual(['TW', 'HK', 'MO', 'JP'].map(regionLabel), ['🇹🇼 台湾', '🇭🇰 香港', '🇲🇴 澳门', '🇯🇵 日本']);
	for (const code of ['EU', 'ZZ', 'xx', 'tw', 'TWN', '123', '']) assert.equal(regionLabel(code), code);
});
