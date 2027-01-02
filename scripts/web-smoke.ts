// `npm run web:smoke`: opens every page of the statistics site in a real Chrome, on made-up numbers
// (scripts/web-sample.ts). Fails on an error in the console, a missing text, a page wider than the screen or a
// control without a name. `node scripts/web-smoke.ts <folder>` also keeps a picture of each page there.
import type { Json } from '../services/types.ts';
const { spawn }: typeof import('node:child_process') = require('node:child_process');
const fs: typeof import('node:fs') = require('node:fs');
const os: typeof import('node:os') = require('node:os');
const path: typeof import('node:path') = require('node:path');
const { setTimeout: sleep }: typeof import('node:timers/promises') = require('node:timers/promises');
const { createSample, GUILDS }: import('./web-sample.ts').Api = require('./web-sample.ts');

const CHROME = [
	process.env.CHROME_PATH,
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/google-chrome',
	'/usr/bin/chromium',
].find((file) => file && fs.existsSync(file));
const WAIT_MS = 10 * 1000;
const [BUSY, ANIME, EMPTY, LOG_ONLY] = GUILDS.map(({ id }) => `/servers/${id}`);
// What must be on the page before it counts as loaded.
const PAGES = [
	{ name: 'servers', url: '/', text: '选择服务器' },
	{ name: 'overview', url: BUSY, text: 'moonlight', also: ['最多 71', 'Stardew Valley'] },
	{ name: 'messages', url: `${BUSY}/messages?days=30`, text: 'moonlight' },
	{ name: 'voice', url: `${BUSY}/voice`, text: 'moonlight' },
	{ name: 'api', url: `${BUSY}/api`, text: '还没有密钥' },
	{ name: 'empty', url: EMPTY, text: '这段时间没有记录' },
	{ name: 'log', url: `${ANIME}/log`, text: '更早的记录', also: ['<t:99999999999999:f>', 'Kira 的频道'] },
	{ name: 'log-settings', url: `${ANIME}/log/settings`, text: '不记录的频道', also: ['收不到成员事件', '90 天'] },
	{ name: 'log-not-admin', url: `${BUSY}/log`, text: '只有拥有者和管理员能看记录' },
	{ name: 'log-off', url: LOG_ONLY, text: '没有保存记录' },
	{ name: 'other-server', url: '/servers/1', text: '看不到这个服务器' },
	{ name: 'not-found', url: '/nothing/here', text: '找不到这个页面' },
];
const SCREENS = [{ name: 'desktop', width: 1440, height: 900 }, { name: 'phone', width: 375, height: 780 }];

// Runs in the page.
const LOOK = `(() => {
	const nameless = [...document.querySelectorAll('button, a, input, select')].filter((one) => one.ariaHidden !== 'true' && !(one.textContent.trim() || one.getAttribute('aria-label') || one.labels?.length));
	return { text: document.body.innerText, title: document.title, wide: document.documentElement.scrollWidth - innerWidth, nameless: nameless.map((one) => one.outerHTML.slice(0, 120)) };
})()`;

async function connect(profile: string, problems: string[]) {
	const chrome = spawn(CHROME!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
	const portFile = path.join(profile, 'DevToolsActivePort');
	const until = Date.now() + 3 * WAIT_MS;
	while (!fs.existsSync(portFile) || !fs.readFileSync(portFile, 'utf8').includes('\n')) {
		if (Date.now() > until) throw new Error('Chrome did not start.');
		await sleep(100);
	}
	const [port] = fs.readFileSync(portFile, 'utf8').split('\n');
	const targets: Json = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
	const socket = new WebSocket(targets.find(({ type }: Json) => type === 'page').webSocketDebuggerUrl);
	await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));

	let last = 0;
	const waiting = new Map<number, (answer: Json) => void>();
	socket.addEventListener('message', ({ data }: Json) => {
		const { id, result, method, params } = JSON.parse(data);
		if (id) waiting.get(id)?.(result);
		else if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
		else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) problems.push(params.args.map((arg: Json) => arg.value ?? arg.description).join(' '));
		else if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(`${params.entry.text} ${params.entry.url ?? ''}`);
	});
	const send = (method: string, params: Json = {}) => new Promise<Json>((resolve) => {
		waiting.set(++last, resolve);
		socket.send(JSON.stringify({ id: last, method, params }));
	});
	// Nothing comes back from a page that is just loading again.
	const run = async (expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value;
	const close = async () => {
		if (chrome.exitCode !== null || chrome.signalCode !== null) return;
		const gone = new Promise((resolve) => chrome.once('exit', resolve));
		send('Browser.close');
		// The fallback must not keep Node alive after a normal browser exit.
		await Promise.race([gone, sleep(3000, undefined, { ref: false })]);
		if (chrome.exitCode === null && chrome.signalCode === null) {
			// A successful kill request can precede the actual release of profile handles.
			chrome.kill();
			await Promise.race([gone, sleep(3000, undefined, { ref: false })]);
		}
	};
	for (const domain of ['Runtime', 'Log', 'Page']) await send(`${domain}.enable`);
	return { send, run, close };
}

async function main() {
	if (!CHROME) throw new Error('No Chrome found: set CHROME_PATH.');
	const pictures = process.argv[2];
	if (pictures) fs.mkdirSync(pictures, { recursive: true });
	const server = createSample().listen(0, '127.0.0.1');
	await new Promise((resolve) => server.once('listening', resolve));
	const base = `http://localhost:${server.address().port}`;
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'finalbot-smoke-'));
	const problems: string[] = [];
	const { send, run, close } = await connect(profile, problems);
	let failed = 0;

	const until = async (text: string) => {
		const end = Date.now() + WAIT_MS;
		let seen = await run(LOOK);
		while (!seen?.text.includes(text) && Date.now() < end) {
			await sleep(50);
			seen = await run(LOOK);
		}
		if (!seen?.text.includes(text)) problems.push(`"${text}" never appeared`);
		return seen;
	};
	const report = (name: string, expected?: RegExp) => {
		const issues = problems.filter((problem) => !expected?.test(problem));
		if (issues.length) failed++;
		console.log(issues.length ? `✗ ${name}\n   ${issues.join('\n   ')}` : `✓ ${name}`);
		problems.length = 0;
	};
	const picture = async (name: string) => {
		if (!pictures) return;
		// Let the entrance animations finish.
		await sleep(700);
		fs.writeFileSync(path.join(pictures, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
	};

	try {
		await send('Page.navigate', { url: base });
		await until('用 Discord 登录');
		await picture('sign-in');
		report('sign-in');
		await send('Page.navigate', { url: `${base}/auth/login` });
		await until('选择服务器');
		report('signing in');

		for (const { name: screen, width, height } of SCREENS) {
			await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: screen === 'phone' });
			await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: screen === 'phone' ? 'dark' : 'light' }] });
			const titles = new Set<string>();
			for (const { name, url, text, also = [] } of PAGES) {
				await send('Page.navigate', { url: base + url });
				for (const one of also) await until(one);
				const { title, wide, nameless } = await until(text);
				if (wide > 0) problems.push(`${wide} px wider than the screen`);
				if (nameless.length) problems.push(`no name: ${nameless.join(' ')}`);
				if (titles.has(title)) problems.push(`the title "${title}" is used twice`);
				titles.add(title);
				await picture(`${name}-${screen}`);
				report(`${name} (${screen})`);
			}
		}

		// A key from beginning to end.
		await send('Page.navigate', { url: `${base}${BUSY}/api` });
		await until('还没有密钥');
		await run('document.querySelector("#key-name").focus()');
		await send('Input.insertText', { text: 'My site' });
		await run('document.querySelector("#key-name").form.requestSubmit()');
		await until('只显示这一次');
		await picture('key-made');
		await run('Object.defineProperty(navigator, "clipboard", { value: undefined })');
		await run('document.querySelector("[aria-label=\'复制密钥\']").click()');
		await until('请手动选取');
		await until('My site');
		await run('document.querySelector("[aria-label=\'移除 My site\']").click()');
		await until('用它的程式会马上读不到资料');
		await run('[...document.querySelectorAll("button")].find((one) => one.textContent === "移除").click()');
		await run('[...document.querySelectorAll("button")].find((one) => one.textContent === "我存好了")?.click()');
		await until('还没有密钥');
		report('making and removing an API key');

		// The log on a phone: what was deleted in bulk opens in a sheet, and pressing a name searches for that person.
		const press = async (find: string) => {
			const end = Date.now() + WAIT_MS;
			let at: Json = null;
			// Where it stands still: sheets and menus move at first.
			for (let last = ''; Date.now() < end; await sleep(100)) {
				at = await run(`(() => { const one = ${find}; if (!one) return null; one.scrollIntoView({ block: 'nearest' }); const { x, y, width, height } = one.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`);
				if (at && JSON.stringify(at) === last) break;
				last = JSON.stringify(at);
			}
			if (!at) return void problems.push(`nothing to press: ${find}`);
			for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
		};
		const button = (text: string) => `[...document.querySelectorAll('button')].findLast((one) => one.textContent.startsWith('${text}') && one.checkVisibility())`;
		const option = (text: string) => `[...document.querySelectorAll('[role=option]')].find((one) => one.textContent.includes('${text}'))`;
		await send('Page.navigate', { url: `${base}${ANIME}/log?category=messages` });
		await until('批量删除讯息');
		await press(button('批量删除讯息'));
		await press(button('看原文'));
		await until('洗频 12');
		await picture('log-sheet');
		await press('document.querySelector("[aria-label=\'关闭\']")');
		await press(button('编辑讯息'));
		await press(button('Kira'));
		const end = Date.now() + WAIT_MS;
		while ((await run(LOOK))?.text.includes('批量删除讯息') && Date.now() < end) await sleep(50);
		const { text: found } = await until('明天八点');
		if (found.includes('批量删除讯息') || !found.includes('Kira')) problems.push('the search for a person did not narrow the log');
		await picture('log-search');
		await send('Page.navigate', { url: `${base}${ANIME}/log?q=nobody` });
		await until('没有结果');
		await press(button('清除条件'));
		await until('批量删除讯息');
		if (await run('document.querySelector("[aria-label=\'搜索记录\']").value')) problems.push('the search field kept what was cleared');
		report('searching the log');

		// Its settings: a choice is saved and still there after loading again.
		await send('Page.navigate', { url: `${base}${ANIME}/log/settings` });
		await until('不记录的频道');
		await press('document.querySelector("[aria-label=\'语音发到哪里\']")');
		await picture('log-settings-menu');
		await press(option('一般聊天'));
		await until('所有人都看得到 #一般聊天');
		await press('document.querySelector("[aria-label=\'加入不记录的频道\']")');
		await press(option('工作人员'));
		await until('#工作人员');
		await press('document.querySelector("[aria-label=\'保存多久\']")');
		await press(option('永久'));
		await until('永久');
		await press('document.querySelector("[aria-label=\'保存记录\']")');
		await until('不再保存记录？');
		await picture('log-settings-confirm');
		await press(button('取消'));
		// A slash at the end is the same page.
		await send('Page.navigate', { url: `${base}${ANIME}/log/settings/` });
		await until('永久');
		if (await run('document.querySelector("h1").textContent') !== '日志设定') problems.push('no title with a slash at the end');
		await press('document.querySelector("[aria-label=\'保存多久\']")');
		await press(option('1 年'));
		await until('只保存 1 年？');
		// Clicked twice: the second one lands while the question fades out.
		await run(`(async () => { const yes = ${button('删除')}; yes.click(); await new Promise((done) => { setTimeout(done, 60); }); yes.click(); })()`);
		await until('1 年');
		await new Promise((done) => { setTimeout(done, 500); });
		if (await run('document.querySelector("[role=alert]")?.textContent ?? ""')) problems.push('a double click on delete shows an error');
		await send('Page.navigate', { url: `${base}${ANIME}/log` });
		await until('日志设定变更（网页）');
		await until('永久保存');
		report('changing the log settings');

		// After an update the old files are gone: the page loads itself again once, then says something is wrong.
		await send('Network.enable');
		await send('Network.setBlockedURLs', { urls: ['*/assets/overview-*'] });
		await send('Page.navigate', { url: base });
		await until('选择服务器');
		await run(`window.sameDocument = true;
			window.addEventListener('vite:preloadError', (event) => {
				sessionStorage.setItem('smoke:preloadPrevented', String(event.defaultPrevented));
			}, { once: true })`);
		await run(`document.querySelector('a[href="${BUSY}"]').click()`);
		await until('这个画面出错了');
		if (await run('window.sameDocument')) problems.push('it did not load again');
		if (await run('sessionStorage.getItem("smoke:preloadPrevented")') !== 'false') problems.push('the failed import did not propagate to React');
		await picture('error');
		await run('document.querySelector("header a").click()');
		await until('选择服务器');
		report('a file that is gone', /overview-[\w-]+\.js|ERR_BLOCKED_BY_CLIENT/);
	}
	finally {
		await close();
		server.closeAllConnections();
		server.close();
		await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	}
	if (failed) process.exitCode = 1;
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
