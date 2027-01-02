type Interaction = import('discord.js').Interaction;
type CommandInteraction = import('discord.js').ChatInputCommandInteraction | import('discord.js').MessageContextMenuCommandInteraction;
type ReadyHandler = (client: import('discord.js').Client<true>) => void;

interface Route {
	match(interaction: Interaction): boolean;
	handle(interaction: Interaction): unknown;
	onError?(error: unknown): void;
}

declare global {
	type HostModule = { createHost: typeof createHost };

	interface BotCommand {
		data: { name: string; toJSON(): unknown };
		execute(interaction: CommandInteraction): Promise<unknown>;
		global?: boolean;
		// false: a setting it depends on is missing, so the command isn't offered at all.
		enabled?(): boolean;
		autocomplete?(interaction: import('discord.js').AutocompleteInteraction): Promise<unknown>;
	}

	interface BotPlugin {
		id: string;
		enabled?(): boolean;
		commands?: BotCommand[];
		intents?: number[];
		partials?: number[];
		interactions?: Route[];
		onReady?: ReadyHandler;
	}
}

function createHost(plugins: BotPlugin[]) {
	const commands: BotCommand[] = [];
	const intents: number[] = [];
	const partials: number[] = [];
	const interactions: Route[] = [];
	const onReady: ReadyHandler[] = [];

	for (const plugin of plugins) {
		if (plugin.enabled?.() === false) continue;
		commands.push(...(plugin.commands ?? []));
		intents.push(...(plugin.intents ?? []));
		partials.push(...(plugin.partials ?? []));
		interactions.push(...(plugin.interactions ?? []));
		if (plugin.onReady) onReady.push(plugin.onReady);
	}

	async function dispatch(interaction: Interaction) {
		for (const route of interactions) {
			if (!route.match(interaction)) continue;
			try {
				await route.handle(interaction);
			}
			catch (error) {
				if (!route.onError) throw error;
				await route.onError(error);
			}
			return true;
		}
		return false;
	}

	return { commands, intents, partials, onReady, dispatch };
}

module.exports = { createHost };
