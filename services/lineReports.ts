import type { webhook } from '@line/bot-sdk';
import type { ParseEntry } from './types.ts';

export type ParseResult = Pick<
	ParseEntry,
	'url' | 'result' | 'error_message' | 'duration_ms' | 'file_count' | 'compressed'
>;

function createLineReports(
	client: import('@line/bot-sdk').messagingApi.MessagingApiClient,
	admin: import('./adminApi.ts').Api,
	findSupportedSite: import('./media.ts').Api['findSupportedSite'],
) {
	// Only groups are reported to the admin: multi-person rooms have no name or summary API.
	async function loadAdminGroup(groupId: string) {
		const [summary, members] = await Promise.all([
			client.getGroupSummary(groupId),
			client.getGroupMemberCount(groupId),
		]);
		return {
			external_id: groupId,
			name: summary.groupName,
			icon_url: summary.pictureUrl,
			member_count: members.count,
		};
	}

	async function reportGroupEvent(event: { type: string; source: webhook.Source }) {
		if (!admin.adminApiEnabled) return;
		const { type, source } = event;
		if (source.type !== 'group' || !source.groupId) return;
		const { groupId } = source;
		if (type === 'join') return admin.reportJoin('line', await loadAdminGroup(groupId));
		if (type === 'leave') return admin.reportLeave('line', groupId);
		if (type === 'message') {
			await admin.reportActivity('line', groupId, () => loadAdminGroup(groupId));
		}
	}

	// Names can differ by chat. Bound completed entries separately from in-flight lookups.
	const names = new Map<string, { name: string; expires: number }>();
	const nameLimit = 1000;
	const nameTtl = 10 * 60 * 1000;
	const pendingNames = new Map<string, Promise<string | null>>();

	async function fetchUserName(source: webhook.Source, userId: string) {
		if (source.type === 'group') {
			return (await client.getGroupMemberProfile(source.groupId, userId)).displayName;
		}
		if (source.type === 'room') {
			return (await client.getRoomMemberProfile(source.roomId, userId)).displayName;
		}
		return (await client.getProfile(userId)).displayName;
	}

	function loadUserName(source: webhook.Source) {
		const { type, userId } = source;
		if (!userId) return null;
		const chatId = type === 'group' ? source.groupId : type === 'room' ? source.roomId : null;
		const key = JSON.stringify([type, chatId, userId]);
		const cached = names.get(key);
		if (cached && cached.expires > Date.now()) return cached.name;
		if (cached) names.delete(key);
		let pending = pendingNames.get(key);
		if (!pending) {
			pending = fetchUserName(source, userId)
				.then((name) => {
					if (!name) return null;
					if (names.size >= nameLimit) names.delete(names.keys().next().value!);
					names.set(key, { name, expires: Date.now() + nameTtl });
					return name;
				})
				.catch(() => null)
				.finally(() => pendingNames.delete(key));
			pendingNames.set(key, pending);
		}
		return pending;
	}

	async function reportParses(source: webhook.Source, results: ParseResult[]) {
		if (!admin.adminApiEnabled || !results.length) return;
		const userName = await loadUserName(source);
		for (const entry of results) {
			admin.reportParse({
				platform: 'line',
				source: 'auto',
				group_external_id: source.type === 'group' ? source.groupId : null,
				user_external_id: source.userId ?? null,
				user_name: userName,
				site: findSupportedSite(entry.url)?.name,
				...entry,
			});
		}
	}

	return { reportGroupEvent, reportParses };
}

const api = { createLineReports };
module.exports = api;
export type Api = typeof api;
