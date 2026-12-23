import type { Json } from './services/types.ts';
// Node's fetch tries each of a host's addresses for only 250 ms; from the home network some hosts
// behind Cloudflare take longer to connect (OpenDota about 280 ms), which failed every attempt.
require('node:net').setDefaultAutoSelectFamilyAttemptTimeout(2000);

// Require the necessary discord.js classes
const cron: typeof import('node-cron') = require('node-cron');
const { Client, Collection, Events, GatewayIntentBits, MessageFlags, Partials }: typeof import('discord.js') = require('discord.js');
const { getPortfolioSnapshot }: import('./services/portfolio.ts').Api = require('./services/portfolio.ts');
const { autoParseMessage }: import('./services/mediaPost.ts').Api = require('./services/mediaPost.ts');
const { createChannelStore, shouldAutoParse }: import('./services/autoParseChannels.ts').Api = require('./services/autoParseChannels.ts');
const { setupVoiceHubs }: import('./services/voiceHubs.ts').Api = require('./services/voiceHubs.ts');
const { setupVoiceLog }: import('./services/voiceLog.ts').Api = require('./services/voiceLog.ts');
const { moviesEnabled, runDaily: runDailyMovies, handleFeedbackButton }: import('./services/movies/recommender.ts').Api = require('./services/movies/recommender.ts');
const { handlePickInteraction }: import('./services/movies/picks.ts').Api = require('./services/movies/picks.ts');
const { handleAnimePickInteraction }: import('./services/anime/picks.ts').Api = require('./services/anime/picks.ts');
const { startDotaNotifications }: import('./services/dota/notify.ts').Api = require('./services/dota/notify.ts');
const {
	ADMIN_PROJECT,
	adminApiEnabled,
	syncGroups,
	reportJoin,
	reportLeave,
	reportActivity,
	reportPortfolio,
	reportDependencies,
	installConsoleCapture,
}: import('./services/adminApi.ts').Api = require('./services/adminApi.ts');
const { collectDependencies }: import('./services/dependencies.ts').Api = require('./services/dependencies.ts');
const {
	loadConfig: loadMagnetConfig,
	createState: createMagnetState,
	handleMagnetMessage,
	handleMagnetButton,
}: import('./services/magnetRelay.ts').Api = require('./services/magnetRelay.ts');

installConsoleCapture('discord');

// Re-sync periodically so member counts stay fresh and changes missed while the admin was down catch up.
const ADMIN_SYNC_INTERVAL_MS = 60 * 60 * 1000;
// Total assets shown on the admin home page; every report is kept as history.
const ADMIN_PORTFOLIO_INTERVAL_MS = 15 * 60 * 1000;
// The admin checks dependencies upstream each time the list arrives, so this is the daily check.
const ADMIN_DEPENDENCY_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Auto-parses links posted in subscribed server channels. Requires the privileged Message Content intent.
// The /x and「解析链接」commands work without it.
const mediaAutoDownloadEnabled = process.env.MEDIA_AUTO_DOWNLOAD === 'true';
// Magnet links DMed by a few allowed users are confirmed with buttons, then handed to OpenBot (see
// services/magnetRelay.ts); it reads message text, so it needs the same Message Content intent.
const magnetConfig = loadMagnetConfig();
const magnetState = createMagnetState();
// GuildVoiceStates: who is in which voice channel, for the dynamic voice channels (/voice-hub).
const clientIntents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
const clientPartials = [];
if (mediaAutoDownloadEnabled || magnetConfig.enabled) {
	clientIntents.push(
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.DirectMessages,
		GatewayIntentBits.MessageContent,
	);
	// DM channels are not cached, so they arrive as partials.
	clientPartials.push(Partials.Channel);
}

const { collectCommands }: import('./host/collectCommands.ts').Api = require('./host/collectCommands.ts');
const { commands, host } = collectCommands();
for (const intent of host.intents) {
	if (!clientIntents.includes(intent)) clientIntents.push(intent);
}

// Create a new client instance
const client = new Client({ intents: clientIntents, partials: clientPartials });
client.autoParseChannels = createChannelStore();
setupVoiceHubs(client);
setupVoiceLog(client);

function toAdminGroup(guild: import('discord.js').Guild) {
	return {
		external_id: guild.id,
		name: guild.name,
		icon_url: guild.iconURL({ size: 128 }),
		member_count: guild.memberCount,
	};
}

async function reportPortfolioToAdmin() {
	try {
		await reportPortfolio(await getPortfolioSnapshot('all'));
	}
	catch (error) {
		console.warn('Portfolio report to the admin failed:', error.message);
	}
}

async function reportDependenciesToAdmin() {
	try {
		await reportDependencies(ADMIN_PROJECT, await collectDependencies());
	}
	catch (error) {
		console.warn('Dependency report to the admin failed:', error.message);
	}
}

async function syncGuildsToAdmin() {
	const guilds = client.guilds.cache.filter((guild) => guild.available);
	const synced = await syncGroups('discord', guilds.map(toAdminGroup));
	if (synced) console.log(`Synced ${synced.length} servers to the admin.`);
}

// When the client is ready, run this code (only once).
// The distinction between `client: Client<boolean>` and `readyClient: Client<true>` is important for TypeScript developers.
// It makes some properties non-nullable.
client.once(Events.ClientReady, async (readyClient) => {
	console.log(`Ready! Logged in as ${readyClient.user.tag}`);
	if (mediaAutoDownloadEnabled) {
		console.log('Media link auto-download is enabled.');
		console.log(`Media link auto-parse: ${client.autoParseChannels.size} subscribed channel(s).`);
	}
	if (adminApiEnabled) {
		await syncGuildsToAdmin();
		setInterval(syncGuildsToAdmin, ADMIN_SYNC_INTERVAL_MS).unref();
		reportPortfolioToAdmin();
		setInterval(reportPortfolioToAdmin, ADMIN_PORTFOLIO_INTERVAL_MS).unref();
		reportDependenciesToAdmin();
		setInterval(reportDependenciesToAdmin, ADMIN_DEPENDENCY_INTERVAL_MS).unref();
		startDotaNotifications(readyClient);
	}

	if (moviesEnabled) {
		cron.schedule(process.env.MOVIE_CRON || '0 10 * * *', () => runDailyMovies(readyClient), {
			timezone: process.env.MOVIE_TIMEZONE || 'Asia/Taipei',
		});
		console.log('Daily movie recommendations are enabled.');
	}

	for (const onReady of host.onReady) onReady(readyClient);
});

if (adminApiEnabled) {
	client.on(Events.GuildCreate, (guild) => reportJoin('discord', toAdminGroup(guild)));
	client.on(Events.GuildUpdate, (_oldGuild, newGuild) => reportJoin('discord', toAdminGroup(newGuild)));
	client.on(Events.GuildDelete, (guild) => {
		// An outage also fires GuildDelete; only a real removal should mark the server as left.
		if (guild.available) reportLeave('discord', guild.id);
	});
}

client.on(Events.ChannelDelete, (channel) => client.autoParseChannels.forgetChannel(channel.id));
client.on(Events.GuildDelete, (guild) => {
	if (guild.available) client.autoParseChannels.forgetGuild(guild.id);
});

if (mediaAutoDownloadEnabled) {
	client.on(Events.MessageCreate, async (message) => {
		if (message.author.bot) return;
		if (message.guildId) reportActivity('discord', message.guildId);
		if (!shouldAutoParse(message, client.autoParseChannels)) return;

		await autoParseMessage(message);
	});
}

if (magnetConfig.enabled) {
	client.on(Events.MessageCreate, (message) =>
		handleMagnetMessage(message, magnetConfig, magnetState).catch((error) =>
			console.warn('Magnet handler failed:', error.message),
		),
	);
	console.log('Magnet hand-off is enabled.');
}

client.commands = new Collection();
for (const command of commands) client.commands.set(command.data.name, command);

client.on(Events.InteractionCreate, async (interaction) => {
	if (interaction.isAutocomplete()) {
		await interaction.client.commands
			.get(interaction.commandName)
			?.autocomplete?.(interaction)
			.catch((error: Json) => console.warn(`Autocomplete for /${interaction.commandName} failed:`, error.message));
		return;
	}
	if (await host.dispatch(interaction)) return;
	if (interaction.isButton() && interaction.customId.startsWith('magnet:')) {
		await handleMagnetButton(interaction, magnetConfig, magnetState).catch((error) =>
			console.warn('Magnet button failed:', error.message),
		);
		return;
	}
	if (interaction.isButton() && interaction.customId.startsWith('movie:')) {
		await handleFeedbackButton(interaction).catch((error) => console.warn('[movie] Feedback button failed:', error.message));
		return;
	}
	if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('pick:')) {
		await handlePickInteraction(interaction).catch((error) => console.warn('[movie] Pick interaction failed:', error.message));
		return;
	}
	if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith('apick:')) {
		await handleAnimePickInteraction(interaction).catch((error) => console.warn('[anime] Pick interaction failed:', error.message));
		return;
	}
	if (!interaction.isChatInputCommand() && !interaction.isMessageContextMenuCommand()) return;
	if (interaction.guildId) reportActivity('discord', interaction.guildId);
	const command = interaction.client.commands.get(interaction.commandName);

	if (!command) {
		console.error(`No command matching ${interaction.commandName} was found.`);
		return;
	}

	try {
		await command.execute(interaction);
	}
	catch (error) {
		console.error(error);
		if (interaction.replied || interaction.deferred) {
			await interaction.followUp({
				content: 'There was an error while executing this command!',
				flags: MessageFlags.Ephemeral,
			});
		}
		else {
			await interaction.reply({
				content: 'There was an error while executing this command!',
				flags: MessageFlags.Ephemeral,
			});
		}
	}
});
// Log in to Discord with your client's token
client.login(process.env.TOKEN);
