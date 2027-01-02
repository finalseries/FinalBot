import type { Json } from '../types.ts';
const { callAi, aiEnabled }: import('../aiUsage.ts').Api = require('../aiUsage.ts');
const { createLogger }: import('../logger.ts').Api = require('../logger.ts');

const log = createLogger('movie');

// The movie features' Claude calls, through admin's AI gateway: admin holds the key and records
// every call (failures too: they're billed) under whichever caller the code runs for (aiUsage.ts).
const REQUEST_TIMEOUT_MS = 130 * 1000;

interface ClaudeRequest {
	model: string;
	system: string;
	prompt: string;
	feature: string;
	maxTokens: number;
	tools?: { name: string }[];
}

// Resolves to the parsed response body.
async function callClaude({ model, system, prompt, feature, maxTokens, tools }: ClaudeRequest): Promise<Json> {
	const { status, body: payload } = await callAi('messages', {
		feature,
		timeoutMs: REQUEST_TIMEOUT_MS,
		body: {
			model,
			max_tokens: maxTokens,
			system,
			...(tools ? { tools, tool_choice: { type: 'auto' } } : {}),
			messages: [{ role: 'user', content: prompt }],
		},
	});
	if (status == null) throw new Error('Anthropic API unreachable');
	if (status < 200 || status >= 300) {
		throw new Error(`Anthropic API returned HTTP ${status}: ${payload?.error?.message ?? 'no details'}`);
	}
	return payload;
}

// A call answered through a tool, for JSON. Newer models don't accept a forced tool_choice, so the
// prompt has to ask for the tool. Resolves to the tool's input.
async function callTool({ tool, ...options }: Omit<ClaudeRequest, 'tools'> & { tool: { name: string } }): Promise<Json> {
	const payload = await callClaude({ ...options, tools: [tool] });
	const input = payload.content?.find((block: Json) => block.type === 'tool_use' && block.name === tool.name)?.input;
	if (!input) {
		const preamble = payload.content?.find((block: Json) => block.type === 'text')?.text ?? '';
		if (preamble) log.warn(`AI wrote ${preamble.length} characters instead of calling ${tool.name}`);
		throw new Error(`AI answered without calling ${tool.name} (stop_reason ${payload.stop_reason})`);
	}
	return input;
}

async function callText(options: ClaudeRequest) {
	const payload = await callClaude(options);
	const text = (payload.content ?? [])
		.filter((block: Json) => block.type === 'text')
		.map((block: Json) => block.text)
		.join('')
		.trim();
	if (!text) throw new Error(`AI gave no text (stop_reason ${payload.stop_reason})`);
	return text;
}

const api = {
	aiEnabled,
	callTool,
	callText,
};
module.exports = api;
export type Api = typeof api;
