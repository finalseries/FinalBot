# FinalBot API

让你的网站或程式读取服务器统计。只能读，不能改。

- 网址：`<统计网页的网址>/api/v1`。作者架设的 bot 是 `https://bot.yohaneowo.com/api/v1`，自己架设的换成自己的 `WEB_PUBLIC_URL`。
- 机器可读的说明（OpenAPI 3.1）：`/api/v1/openapi.json`，不用密钥，可以拿来产生 TypeScript、Python 等语言的程式。

## 快速开始

1. 服务器要先开启统计：`/stats-admin on`。
2. 有「管理服务器」权限的人登录[统计网页](https://bot.yohaneowo.com)，选服务器，在「API」页建立密钥并存好（只显示一次）。
3. 每个请求带上它：

   ```bash
   curl -H "Authorization: Bearer fb_你的密钥" \
     "https://bot.yohaneowo.com/api/v1/guilds/<服务器 ID>/overview?days=30"
   ```

```ts
// Runs on your server, never in the browser: whoever has the key can read everything it opens.
async function finalbot(path: string) {
	const response = await fetch(`https://bot.yohaneowo.com/api/v1${path}`, {
		headers: { Authorization: `Bearer ${process.env.FINALBOT_API_KEY}` },
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok) throw new Error(`FinalBot: ${response.status} ${(await response.json()).error}`);
	return response.json();
}

const { messages, daily } = await finalbot(`/guilds/${guildId}/overview?days=30`);
```

## 两种密钥

| | 服务器密钥 | 架设者密钥 |
|---|---|---|
| 怎么来 | 统计网页的「API」页，每个服务器最多 5 把 | 架设 bot 的人设环境变量 `API_KEYS`（每个至少 32 个字元，逗号分隔） |
| 看得到 | 只有那一个服务器 | 全部开启统计的服务器 |
| 每分钟 | 120 次 | 600 次 |
| 停用 | 在同一页移除，马上生效 | 从 `API_KEYS` 删掉，重启网页服务 |

密钥只能放在你的服务器端。API 不开放浏览器跨网域调用（没有 CORS），就是为了避免密钥被放进网页。

## 接口

ID 都是文字（数字太长，不能当数字存）。时间长度都是秒。

| 路径 | 内容 | 参数 |
|---|---|---|
| `/` | 版本、时区、可读的服务器数量 | |
| `/guilds` | 可读的服务器：名称、图标、人数、从什么时候开始统计 | `viewer` |
| `/guilds/{guild}` | 单一服务器，内容同上 | `viewer` |
| `/guilds/{guild}/overview` | 讯息数、语音秒数、活跃人数、跟上一段时间比较、每天的数字、成员数、平均和最高在线、平均闲置和勿扰（没有开 Presence Intent 时是 `null`） | `days` `user` `channel` `viewer` |
| `/guilds/{guild}/heatmap` | 星期（星期一开始）× 24 小时的讯息和语音 | `days` `viewer` |
| `/guilds/{guild}/top/{kind}` | 排行。`kind`：`message_users`、`voice_users`、`message_channels`、`voice_channels`、`activities`（游戏） | `days` `limit` `user` `channel` `viewer` |
| `/guilds/{guild}/settings` | 用指令设定的内容：不计入的频道、计数频道、活跃身分组、自动解析的频道、动态语音入口 | `viewer` |
| `/users/{user}` | 一个人在各服务器的数字、名次、每天的数字 | `days` |

| 参数 | 意思 |
|---|---|
| `days` | 最近几天，包含今天，1～365，默认 14。一天从几点算起看 `/` 回传的 `timeZone` |
| `limit` | 排行要几列，1～100，默认 10 |
| `user`、`channel` | 只算这个人／这个频道。`activities` 不支持 |
| `viewer` | 要看结果的人的 Discord ID，见下 |

数字由 bot 每分钟写入一次，同样的请求 30 秒内回同一份结果，所以不用问得比这更密。

## 显示给别人看之前

- **给登录的使用者看**：带上 `viewer=<他的 Discord ID>`。bot 会向 Discord 确认，他是服务器拥有者或有「管理员」「管理服务器」权限才回资料，否则回 404，跟统计网页的规则一样（最多沿用 5 分钟）。这个 ID 必须来自你自己的登录系统，不能由浏览器传来。
- **没带 `viewer`**：密钥能看的都会回，要不要公开由你决定。
- **`/users/{user}` 没有 `viewer`**：里面有这个人在不同服务器的活动，请只给他本人看。
- **非公开频道**：`name` 是 `null`、`public` 是 `false`。只有架设者密钥加上 `viewer` 是管理员或拥有者时才有名称；服务器密钥永远没有。
- **隐私模式**：开了 `/stats privacy` 的人不会出现在排行里，查他本人会得到 `privateUser`。
- `name` 是 `null` 也可能是 bot 还不知道名称，要准备替代文字。

## 错误

内容都是 `{ "error": "代码" }`。

| 状态 | 代码 | 意思 |
|---|---|---|
| 400 | `badRequest` | 参数不对，例如 `days=0` |
| 401 | `badKey` | 没带密钥、密钥错误或已移除 |
| 404 | `notFound` | 没有这个服务器、没开统计、bot 不在里面，或 `viewer` 无权看。故意不分开讲 |
| 404 | `privateUser` | 这个人开了隐私模式 |
| 429 | `tooManyRequests` | 问太多次，等 `Retry-After` 标头写的秒数 |
| 502 | `unavailable` | Discord 或资料暂时读不到，晚点再试 |

## 版本

`/api/v1` 只会增加栏位，不会改名或删除；有不相容的改变时会另开 `/api/v2`。写程式时请忽略不认识的栏位。
