const { embedLength }: typeof import('discord.js') = require('discord.js');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

// Posts the cards, several per message: a raid or a clean-up causes more events than Discord lets a bot
// post one by one.

interface Card {
	embed: import('discord.js').APIEmbed;
	// Attached as a text file.
	file?: { name: string; text: string };
}

// Discord's limits for one message.
const MAX_EMBEDS = 10;
const MAX_CHARACTERS = 6000;
const COLLECT_MS = 1500;
// Per channel. Only a flood gets this far behind.
const MAX_WAITING = 1000;

function nextBatch(cards: Card[]) {
	let characters = 0;
	const tooMany = cards.findIndex(({ embed }, i) => {
		characters += embedLength(embed);
		return i > 0 && (i === MAX_EMBEDS || characters > MAX_CHARACTERS);
	});
	return cards.splice(0, tooMany === -1 ? cards.length : tooMany);
}

function createSender({ deliver, collectMs = COLLECT_MS, maxWaiting = MAX_WAITING, log = createLogger('logger') }: {
	deliver: (channelId: string, cards: Card[]) => Promise<unknown>;
	collectMs?: number;
	maxWaiting?: number;
	log?: Pick<Console, 'warn'>;
}) {
	const waiting = new Map<string, Card[]>();
	// At most one per channel, so the cards stay in order.
	const sending = new Map<string, Promise<void>>();

	async function sendAll(channelId: string) {
		const cards = waiting.get(channelId) ?? [];
		while (cards.length) {
			const batch = nextBatch(cards);
			try {
				await deliver(channelId, batch);
			}
			catch (error) {
				log.warn(`Could not post ${batch.length} log entries:`, error.message);
			}
		}
		waiting.delete(channelId);
	}

	function start(channelId: string) {
		let running = sending.get(channelId);
		if (!running) {
			running = sendAll(channelId).finally(() => sending.delete(channelId));
			sending.set(channelId, running);
		}
		return running;
	}

	return {
		push(channelId: string, card: Card) {
			const cards = waiting.get(channelId);
			if (!cards) {
				waiting.set(channelId, [card]);
				setTimeout(() => start(channelId), collectMs).unref();
			}
			else if (cards.length < maxWaiting) {
				cards.push(card);
			}
			else {
				log.warn('Too many events at once, a log entry was dropped.');
			}
		},
		flush: () => Promise.all([...waiting.keys()].map(start)),
	};
}

const api = { createSender };
module.exports = api;
export type Api = typeof api;
export type { Card };
