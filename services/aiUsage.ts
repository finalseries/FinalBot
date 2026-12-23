import type { AiCaller } from './types.ts';
const { AsyncLocalStorage }: typeof import('node:async_hooks') = require('node:async_hooks');
const { ADMIN_PROJECT, aiGatewayRequest, adminApiEnabled }: import('./adminApi.ts').Api = require('./adminApi.ts');

// Every AI API call (Claude, Voyage…) goes through yohaneowo-admin's gateway: admin holds the keys,
// calls the provider and writes the AI调用日志 itself (which feature, model, tokens, time, and whose
// cost it is). Whose cost: code that acts for someone wraps the work in withAiCaller(); calls
// outside any caller, or explicitly in SYSTEM_CALLER, are shared costs (e.g. vectors for new movies
// that every subscriber reuses) and land on "system".
const SYSTEM_CALLER: AiCaller = { platform: 'system' };

const callerScope = new AsyncLocalStorage<AiCaller>();

// caller: { platform: 'discord' | 'line' | 'system', id, name, avatarUrl, trigger: 'daily' | 'command' | … }
function withAiCaller<T>(caller: AiCaller, fn: () => T): T {
	return callerScope.run(caller, fn);
}

// kind: 'messages' (Claude Messages API body) or 'embeddings' (Voyage body). The body goes to the
// provider unchanged. Resolves to { status, body }: the provider's status (null when unreachable).
function callAi(kind: 'messages' | 'embeddings', { feature, body, timeoutMs }: { feature: string; body: unknown; timeoutMs: number }) {
	const caller = callerScope.getStore() ?? SYSTEM_CALLER;
	return aiGatewayRequest(`/${kind}`, {
		project: ADMIN_PROJECT,
		feature,
		caller: {
			platform: caller.platform,
			id: caller.platform === 'system' ? null : caller.id ?? null,
			name: caller.name ?? null,
			avatar_url: caller.avatarUrl ?? null,
			trigger: caller.trigger ?? null,
		},
		body,
	}, timeoutMs);
}

const api = {
	SYSTEM_CALLER,
	withAiCaller,
	callAi,
	aiEnabled: adminApiEnabled,
};
module.exports = api;
export type Api = typeof api;
