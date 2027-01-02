const { MessageFlags }: typeof import('discord.js') = require('discord.js');
const { createLogger }: import('../services/logger.ts').Api = require('../services/logger.ts');

// Commands one person can start in a window. Only stops hammering; features have their own quotas.
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 10 * 1000;

const FAILED_TEXT = '❌ 执行时出错了，请稍后再试。';
const RESTARTING_TEXT = '🔄 bot 正在重新启动，请几秒后再试。';
const UNKNOWN_TEXT = '这个指令已经更新或移除，请重新打开 Discord 后再试。';

type Interaction = import('discord.js').Interaction;

function createRateLimiter({ limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS, now = Date.now } = {}) {
	const uses = new Map<string, number[]>();
	// Returns 0 when allowed, else how many ms to wait.
	return function take(userId: string) {
		const t = now();
		for (const [id, times] of uses) {
			if (times[times.length - 1] <= t - windowMs) uses.delete(id);
		}
		const recent = (uses.get(userId) ?? []).filter((at) => at > t - windowMs);
		if (recent.length >= limit) return recent[0] + windowMs - t;
		uses.set(userId, [...recent, t]);
		return 0;
	};
}

// Tells only the person who pressed, whatever state the interaction is in. Never throws: the interaction may
// have expired, or been answered somewhere else.
async function answer(interaction: Interaction, content: string, log: Pick<Console, 'warn'> = createLogger('discord')) {
	if (!interaction.isRepliable()) return;
	const payload = { content, flags: MessageFlags.Ephemeral as typeof MessageFlags.Ephemeral };
	try {
		if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
		else await interaction.reply(payload);
	}
	catch (error) {
		log.warn('Could not answer the interaction:', error.message);
	}
}

// The one listener for InteractionCreate: plugin routes, then the feature routes, then commands.
function createInteractionHandler({
	commands,
	guildId,
	dispatch,
	routes = [],
	onCommand,
	isShuttingDown = () => false,
	take = createRateLimiter(),
	log = createLogger('discord'),
}: {
	guildId?: string;
	commands: ReadonlyMap<string, BotCommand>;
	dispatch: (interaction: Interaction) => Promise<boolean>;
	// match + handle for buttons and menus; name goes into the log when one fails.
	routes?: { name: string; match(interaction: Interaction): boolean; handle(interaction: Interaction): Promise<unknown> }[];
	onCommand?: (interaction: Interaction) => void;
	isShuttingDown?: () => boolean;
	take?: (userId: string) => number;
	log?: Pick<Console, 'warn' | 'error'> & Partial<Pick<Console, 'debug'>>;
}) {
	function resolveCommand(interaction: { commandName: string; guildId: string | null }) {
		const command = commands.get(interaction.commandName);
		return command?.global === true || (guildId && interaction.guildId === guildId) ? command : undefined;
	}

	return async function handleInteraction(interaction: Interaction) {
		if (interaction.isAutocomplete()) {
			try {
				await resolveCommand(interaction)?.autocomplete?.(interaction);
			}
			catch (error) {
				log.warn(`Autocomplete for /${interaction.commandName} failed:`, error.message);
			}
			return;
		}
		if (isShuttingDown()) {
			await answer(interaction, RESTARTING_TEXT, log);
			return;
		}

		let name = 'interaction';
		try {
			if (await dispatch(interaction)) return;
			const route = routes.find((candidate) => candidate.match(interaction));
			if (route) {
				name = route.name;
				await route.handle(interaction);
				return;
			}
			if (!interaction.isChatInputCommand() && !interaction.isMessageContextMenuCommand()) return;

			name = `/${interaction.commandName}`;
			log.debug?.(`${name} by ${interaction.user.id} in ${interaction.guildId ?? 'a DM'}`);
			onCommand?.(interaction);
			const command = resolveCommand(interaction);
			if (!command) {
				log.error(`No command matching ${interaction.commandName} was found.`);
				await answer(interaction, UNKNOWN_TEXT, log);
				return;
			}
			const waitMs = take(interaction.user.id);
			if (waitMs) {
				await answer(interaction, `⏳ 用得太快了，请 ${Math.ceil(waitMs / 1000)} 秒后再试。`, log);
				return;
			}
			await command.execute(interaction);
		}
		catch (error) {
			log.error(`${name} failed:`, error);
			await answer(interaction, FAILED_TEXT, log);
		}
	};
}

const api = { createInteractionHandler, createRateLimiter, answer };
module.exports = api;
export type Api = typeof api;
