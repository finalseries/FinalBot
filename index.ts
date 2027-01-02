import type { Json } from './services/types.ts';
require('./services/env.ts');
// Node's fetch tries each of a host's addresses for only 250 ms; from the home network some hosts
// behind Cloudflare take longer to connect (OpenDota about 280 ms), which failed every attempt.
require('node:net').setDefaultAutoSelectFamilyAttemptTimeout(2000);

const cron: typeof import('node-cron') = require('node-cron');
const { Client, Collection, Events, GatewayIntentBits, Partials }: typeof import('discord.js') = require('discord.js');
const { getPortfolioSnapshot, portfolioEnabled }: import('./services/portfolio.ts').Api = require('./services/portfolio.ts');
const { autoParseMessage, finishActivePosts }: import('./services/mediaPost.ts').Api = require('./services/mediaPost.ts');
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

const { describeFeatures }: import('./services/features.ts').Api = require('./services/features.ts');
const { installProcessHandlers, onShutdown, shutdown, isShuttingDown }: import('./services/lifecycle.ts').Api = require('./services/lifecycle.ts');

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
const { watchGateway }: import('./host/gateway.ts').Api = require('./host/gateway.ts');
const { createInteractionHandler }: import('./host/interactions.ts').Api = require('./host/interactions.ts');
const { syncCommands }: import('./host/registerCommands.ts').Api = require('./host/registerCommands.ts');
const { commands, host } = collectCommands();
for (const intent of host.intents) {
	if (!clientIntents.includes(intent)) clientIntents.push(intent);
}

const client = new Client({
	intents: clientIntents,
	partials: clientPartials,
	// Posts repeat text written by strangers: it must never ping @everyone or a role.
	allowedMentions: { parse: ['users'], repliedUser: true },
});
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
	try {
		const guilds = client.guilds.cache.filter((guild) => guild.available);
		const synced = await syncGroups('discord', guilds.map(toAdminGroup));
		if (synced) console.log(`Synced ${synced.length} servers to the admin.`);
	}
	catch (error) {
		console.warn('Guild sync to the admin failed:', error);
	}
}

async function startAdminTasks(readyClient: import('discord.js').Client<true>) {
	await syncGuildsToAdmin();
	if (isShuttingDown()) return;
	setInterval(syncGuildsToAdmin, ADMIN_SYNC_INTERVAL_MS).unref();
	if (portfolioEnabled()) {
		reportPortfolioToAdmin();
		setInterval(reportPortfolioToAdmin, ADMIN_PORTFOLIO_INTERVAL_MS).unref();
	}
	reportDependenciesToAdmin();
	setInterval(reportDependenciesToAdmin, ADMIN_DEPENDENCY_INTERVAL_MS).unref();
	startDotaNotifications(readyClient);
}

// The distinction between `client: Client<boolean>` and `readyClient: Client<true>` is important for TypeScript developers.
// It makes some properties non-nullable.
client.once(Events.ClientReady, async (readyClient) => {
	if (isShuttingDown()) return;
	console.log(`Ready! Logged in as ${readyClient.user.tag}`);
	syncCommands({ rest: readyClient.rest, clientId: readyClient.application.id, guildId: process.env.GUILD_ID || undefined, commands });
	for (const line of describeFeatures()) console.log(line);
	if (mediaAutoDownloadEnabled) {
		console.log(`Media link auto-parse: ${client.autoParseChannels.size} subscribed channel(s).`);
	}
	if (adminApiEnabled) {
		// Install plugin listeners and the movie schedule while the initial sync is in flight.
		startAdminTasks(readyClient).catch((error) => console.warn('Could not start admin tasks:', error));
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
		if (message.author.bot || isShuttingDown()) return;
		if (message.guildId) reportActivity('discord', message.guildId);
		if (!shouldAutoParse(message, client.autoParseChannels)) return;

		await autoParseMessage(message).catch((error) => console.warn('Auto-parse failed:', error.message));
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

// Buttons and menus, by the prefix of their customId. (Plugins bring their own routes.)
const isComponent = (prefix: string) => (interaction: import('discord.js').Interaction) =>
	(interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith(prefix);
const routes = [
	{ name: 'Magnet button', match: isComponent('magnet:'), handle: (interaction: Json) => handleMagnetButton(interaction, magnetConfig, magnetState) },
	{ name: '[movie] Feedback button', match: isComponent('movie:'), handle: (interaction: Json) => handleFeedbackButton(interaction) },
	{ name: '[movie] Pick', match: isComponent('pick:'), handle: (interaction: Json) => handlePickInteraction(interaction) },
	{ name: '[anime] Pick', match: isComponent('apick:'), handle: (interaction: Json) => handleAnimePickInteraction(interaction) },
];
client.on(Events.InteractionCreate, createInteractionHandler({
	commands: client.commands,
	guildId: process.env.GUILD_ID,
	dispatch: host.dispatch,
	routes,
	onCommand: (interaction) => interaction.guildId && reportActivity('discord', interaction.guildId),
	isShuttingDown,
}));

installProcessHandlers();
const gateway = watchGateway(client, { onStuck: () => shutdown('offline too long', 1) });
onShutdown('drain', finishActivePosts);
onShutdown('disconnect', () => {
	gateway.stop();
	return client.destroy();
});

if (!process.env.TOKEN) console.error('TOKEN is not set. Copy .env.example to .env and fill it in (see README).');
client.login(process.env.TOKEN).catch((error) => {
	console.error('Could not log in to Discord:', error);
	shutdown('login failed', 1);
});
