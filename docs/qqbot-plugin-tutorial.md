# QQBot 插件开发教程

> 适用：TRSS-Yunzai 3.x + `qq-official-bot-plugin`（`qq-official-bot` 1.3.6）  
> 目标：从零写一个能运行的 QQ 官方机器人插件，并能发布到 WebUI 插件市场。  
> 配套插件：插件市场里的 **QQBot 群管**（源码在 `market/plugins/qqbot-group-admin.js`，安装后位于 `plugins/example/qqbot-group-admin.js`）。

---

## 目录

1. [先认识三个东西](#1-先认识三个东西)
2. [环境准备](#2-环境准备)
3. [插件放在哪里](#3-插件放在哪里)
4. [第一个插件：Hello](#4-第一个插件hello)
5. [TRSS 插件基础](#5-trss-插件基础)
6. [QQ 官方机器人适配器](#6-qq-官方机器人适配器)
7. [消息、Markdown 与按钮](#7-消息markdown-与按钮)
8. [群管 API](#8-群管-api)
9. [入群申请](#9-入群申请)
10. [事件监听与热重载](#10-事件监听与热重载)
11. [数据与配置](#11-数据与配置)
12. [完整示例：迷你群管插件](#12-完整示例迷你群管插件)
13. [测试与调试](#13-测试与调试)
14. [发布到插件市场](#14-发布到插件市场)
15. [常见问题](#15-常见问题)
16. [参考](#16-参考)

---

## 1. 先认识三个东西

写 QQ 官方机器人插件时，会同时接触三层：

| 层 | 作用 | 你要关心的东西 |
| --- | --- | --- |
| **TRSS-Yunzai** | 机器人框架，加载插件、分发消息和事件 | `plugin`、`e`、`Bot`、`logger`、`segment` |
| **qq-official-bot-plugin** | 把 QQ 官方 API 转成 TRSS 的 `e` 和消息结构 | `e.bot.adapter`、`e.bot.sdk`、`e.group`、事件名 |
| **QQ 官方机器人** | 开放平台提供的机器人能力 | AppID/AppSecret、OpenID、intent、群权限、消息范围 |

一句话理解：

> 你写的是 **TRSS 插件**；插件通过 `e` 拿到当前消息/事件；  
> 需要调用 QQ 官方能力时，走 `e.group.*` 或 `e.bot.sdk.*`。

插件市场里的「QQBot 群管」是**独立插件**，不是适配器内置功能。它和你的插件一样，安装到 `plugins/example/` 后由 TRSS 加载。

---

## 2. 环境准备

### 2.1 软件

- Node.js **>= 20.12**
- [TRSS-Yunzai](https://github.com/TimeRainStarSky/Yunzai)
- 已安装 `qq-official-bot-plugin`
- 在 TRSS-Yunzai 目录执行过 `pnpm install`

### 2.2 QQ 开放平台

1. 在 [QQ 开放平台](https://q.qq.com/) 创建机器人，拿到 **AppID / AppSecret**。
2. 把机器人加入测试群，或在沙箱环境调试。
3. 群主在群设置中：
   - 把机器人设为**群管理员**（禁言、撤回、入群审批需要）
   - 修改「获取群消息范围」为**全部消息**（否则普通群消息收不到）
   - 开启「主动发言」（需要机器人主动发消息时）
4. 在开放平台后台确认已订阅需要的事件：
   - 群消息 / 单聊消息
   - 群成员事件（`GROUP_MEMBER`）
   - 需要频道时再开频道事件

> 事件订阅和群权限是两回事：开放平台开了事件，群里也要给机器人相应权限。

### 2.3 适配器配置

TRSS-Yunzai 的配置在 `config/QQBot.yaml`。最少只需要：

```yaml
token:
  - 你的AppID:你的AppSecret
```

WebUI 在 `config/QQBot.yaml` 的 `webui` 段开启，默认端口 `2580`。登录后可以看到「插件」页面。

### 2.4 WebUI 插件页面

登录 WebUI 后，左侧导航进入 **插件**：

- **本地插件**：扫描 `plugins/` 与 `plugins/example/`，查看插件名称、描述、路径、版本。
- **插件市场**：搜索、安装、发布单文件插件。
- **开发教程**：就是本文。

---

## 3. 插件放在哪里

TRSS 支持两种常见形态：

### 3.1 目录插件

```text
TRSS-Yunzai/
└── plugins/
    └── my-plugin/
        ├── index.js
        └── package.json
```

- `index.js` 是入口，必须 `export class ... extends plugin`。
- `package.json` 可选，用于名称、版本、描述、依赖。
- 适合功能多、需要拆文件的插件。

`package.json` 示例：

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "description": "我的 QQBot 插件",
  "main": "index.js"
}
```

### 3.2 单文件插件（插件市场安装位置）

```text
TRSS-Yunzai/
└── plugins/
    └── example/
        └── my-plugin.js
```

- `plugins/example/` 是 TRSS 的示例/单文件插件目录，**支持热加载**。
- 插件市场安装插件时，就是写入这里。
- 适合单文件、依赖少、方便分发的插件。

> 插件市场目前只支持单文件 `.js` 插件；目录插件会在「本地插件」里显示，但不能通过 PR 提交到市场。
>
> 单文件插件不会自动安装 npm 依赖；需要第三方包时，请确认 TRSS 环境已安装，或在目录插件中声明依赖。

### 3.3 怎么确认插件加载了

- WebUI → 日志，看启动日志和报错。
- WebUI → 插件 → 本地插件，看是否出现在列表。
- 在群里发送插件的测试指令。
- 如果改的是 `plugins/example/*.js`，保存后等待热加载；目录插件按 TRSS 的插件监听/重启规则处理。

---

## 4. 第一个插件：Hello

在 `plugins/example/hello.js` 写入：

```js
export class HelloPlugin extends plugin {
  constructor() {
    super({
      name: "Hello 插件",
      dsc: "最小 QQBot 插件",
      event: "message",
      rule: [{ reg: "^[/#]?hello$", fnc: "hello" }],
    })
  }

  async hello() {
    const e = this.e
    if (!e.isGroup) return false
    return e.reply("Hello, QQBot!")
  }
}
```

逐行解释：

- `export class HelloPlugin extends plugin`：TRSS 用全局 `plugin` 类，不需要 import。
- `super({...})`：注册插件信息、事件类型和指令规则。
- `name` / `dsc`：插件名和描述，WebUI 本地插件列表会读取它们。
- `event: "message"`：这个插件处理消息事件。
- `rule`：指令规则数组。
  - `reg`：正则表达式。
  - `fnc`：匹配后调用的方法名。
- `this.e`：当前消息/事件对象。
- `e.isGroup`：是否群聊。
- `e.reply(...)`：回复当前消息。

### 测试

在群里发送：

```text
/hello
#hello
hello
```

`^[/#]?hello$` 中的 `[/#]?` 表示 `/` 或 `#` 可有可无。TRSS 可能把开头的 `/` 转成 `#`，所以规则里同时兼容两者更稳。

---

## 5. TRSS 插件基础

### 5.1 `super` 常用字段

```js
super({
  name: "插件名",
  dsc: "插件描述",
  event: "message",       // 事件类型：message / notice / request ...
  priority: 500,          // 可选，优先级
  rule: [
    { reg: "^[/#]?指令$", fnc: "method" },
  ],
})
```

- `event` 决定插件规则从哪类事件触发。
- `rule` 可以有多条，按顺序匹配。
- `fnc` 是类方法名。
- 复杂插件也可以只用 `Bot.on` 监听事件，不写 `rule`。

### 5.2 `e` 常用字段

| 字段 | 说明 |
| --- | --- |
| `e.message_type` | `group` / `private` 等；频道消息会被适配器映射为 `group`，`group_id` 以 `qg_` 开头 |
| `e.notice_type` | 通知事件类型，如 `group` / `friend` |
| `e.isGroup` | 是否群聊 |
| `e.isMaster` | 是否是机器人主人 |
| `e.self_id` | 机器人 QQ 号 |
| `e.user_id` | 发送者 ID（QQBot 下可能是带前缀的 OpenID） |
| `e.group_id` | 群 ID（QQBot 下可能是带前缀的群 OpenID） |
| `e.message_id` | 消息 ID |
| `e.msg` | TRSS 处理后的文本，**at 段会被移除** |
| `e.message` | TRSS 消息段数组 |
| `e.sender` | 发送者信息（昵称、权限等） |
| `e.raw` | 适配器原始事件，包含官方字段 |
| `e.bot` | 机器人实例 |
| `e.group` | 群对象（群事件/群消息时有） |
| `e.reply()` | 回复当前消息 |
| `e.getReply()` | 获取引用消息 |

### 5.3 `e.msg` 和 `e.message`

在群里发送：

```text
禁言 @张三 10分钟
```

适配器会把 @ 解析成 `at` 段，TRSS 的 `e.msg` 可能变成：

```text
禁言 10分钟
```

所以：

- 需要读文本、判断指令：用 `e.msg`。
- 需要读 @ 的人：遍历 `e.message` 里的 `{ type: "at", qq: "..." }`。
- 需要原始字段：看 `e.raw`。

### 5.4 `e.reply`、`e.group.sendMsg` 和 SDK 的区别

| 方式 | 用途 |
| --- | --- |
| `e.reply(msg)` | 回复当前消息，TRSS 会处理引用/被动消息 |
| `e.group.sendMsg(msg)` | 向当前群发消息，不一定是被动回复 |
| `e.bot.sdk.sendGroupMessage(...)` | 直接调用 QQ 官方 SDK，完全控制 `event_id`、元素结构 |

简单回复用 `e.reply`；需要精确控制 Markdown、按钮、`event_id` 时用 SDK。

### 5.5 `logger`

```js
logger.mark("[MyPlugin] 收到消息")
logger.warn("[MyPlugin] 参数不对")
logger.error("[MyPlugin] 出错了", err)
```

日志会出现在 TRSS 控制台和 WebUI 日志页。

---

## 6. QQ 官方机器人适配器

### 6.1 判断是不是 QQBot

插件可能同时运行在 ICQQ、OneBot 等适配器上。只处理 QQ 官方机器人时：

```js
const isQQBot = e => e?.bot?.adapter?.id === "QQBot" || e?.adapter_id === "QQBot"
```

群聊还要排除频道（频道在适配器里也会伪装成 `group`，但 `group_id` 以 `qg_` 开头）：

```js
const isQQGroup = e => {
  const type = e.message_type || e.notice_type
  return isQQBot(e) && type === "group" && e.group_id && !String(e.group_id).startsWith("qg_")
}
```

### 6.2 `e.bot`

QQBot 机器人对象常见字段：

```js
e.bot.adapter.id        // "QQBot"
e.bot.sdk               // qq-official-bot 的 Bot 实例
e.bot.info              // 机器人信息
e.bot.nickname          // 机器人昵称
e.bot.uin               // 机器人 QQ 号
e.bot.gl / e.bot.gml    // 群列表 / 群成员缓存
```

### 6.3 `e.bot.sdk`

`e.bot.sdk` 是 `qq-official-bot` 的 Bot 实例。常用：

```js
e.bot.sdk.groupService.getInfo(groupOpenid)
e.bot.sdk.groupService.getMembers(groupOpenid, options)
e.bot.sdk.groupService.getJoinRequests(groupOpenid, options)
e.bot.sdk.groupService.approveJoinRequest(groupOpenid, memberOpenid, options)
e.bot.sdk.groupService.updateMemberBlacklist(groupOpenid, options)
e.bot.sdk.groupService.setMemberMute(groupOpenid, options)
e.bot.sdk.groupService.getBotState(groupOpenid)
e.bot.sdk.groupService.getAnnounces(groupOpenid, options)
e.bot.sdk.sendGroupMessage(groupOpenid, elements, { event_id })
e.bot.sdk.recallGroupMessage(groupOpenid, messageId)
```

### 6.4 `e.group` 常用方法

适配器在 TRSS 群对象上补充了：

```js
e.group.muteMember(userId, seconds)     // 禁言；seconds <= 0 解除
e.group.recallMsg(messageId)            // 撤回
e.group.getInfo()                       // 群信息
e.group.getBotState()                   // 机器人身份/主动消息/消息范围
e.group.getAnnounces(options)           // 群公告
e.group.pickMember(userId)              // 群成员缓存
e.group.getMemberInfo(userId)           // 成员信息（可能需要接口权限）
e.group.kickMember(userId, block)       // 踢人
e.group.sendMsg(msg)                    // 发消息
```

### 6.5 ID 与 OpenID

QQ 官方机器人使用 **OpenID**，不是 QQ 号。适配器为了兼容 TRSS，经常给 ID 加前缀：

```text
10001:USER_OPENID
10001:GROUP_OPENID
```

写插件时通常先剥前缀：

```js
const rawId = id => String(id ?? "").replace(/^\d+[:_\uF03A]/, "")
```

注意：

- `e.group_id`、`e.user_id`、`e.self_id` 可能带前缀。
- `e.raw.author.id` / `e.raw.group_openid` 等原始字段通常是裸 OpenID。
- 频道群 ID 以 `qg_` 开头，不要按普通 QQ 群处理。
- 适配器的 `e.group.muteMember` 内部会再 `rawId`，但直接调 SDK 时要自己处理。

### 6.6 身份与角色

群消息里可以拿到：

```js
e.raw.author.member_role   // "owner" / "admin" / "member"
e.sender.permissions       // 可能包含 "owner" / "admin"
e.isMaster                 // 机器人主人
```

机器人自己的身份：

```js
const state = await e.group.getBotState()
state.member_role          // 机器人角色
state.allow_proactive_msg  // 是否允许主动消息
state.recv_msg_setting     // "all" / "only_mention" / ...
```

### 6.7 Intent 与权限

- `GROUP_AND_C2C_EVENT`：群消息 / 单聊消息。
- `GROUP_MEMBER`：群成员进/退、入群申请等。
- 频道需要频道相关 intent。
- 机器人不是管理员：禁言、撤回、入群审批可能失败。
- 群主没开「全部消息」：普通群消息收不到，违禁词无法检测。
- 群主没开「主动发言」：主动消息可能失败。
- 接口权限不足会返回 `11253` 等错误码。

### 6.8 频率限制

群管理接口有频率限制。不要在每条消息里调用 `getInfo`、`getMembers`、`getBotState`：

- 用内存缓存 + TTL。
- 用事件更新缓存（权限变更、主动消息开关、消息范围变更）。
- 需要强制刷新时用命令或 WebUI。

---

## 7. 消息、Markdown 与按钮

### 7.1 TRSS 消息段

```js
await e.reply("纯文本")
await e.reply([
  { type: "text", text: "你好 " },
  { type: "at", qq: e.user_id },
])
```

适配器支持 Markdown 段：

```js
await e.reply([
  {
    type: "markdown",
    data: { content: "# 标题\n\n这是 **Markdown** 消息" },
  },
])
```

### 7.2 按钮

TRSS 风格按钮：

```js
await e.reply([
  { type: "markdown", data: { content: "请选择：" } },
  {
    type: "button",
    data: [[
      {
        text: "同意",
        clicked_text: "已同意",
        input: "/处理入群申请 USER_ID 同意",
        send: true,
        QQBot: {
          action: { permission: { type: 1 }, reply: false },
          render_data: { style: 1 },
        },
      },
    ]],
  },
])
```

- `input`：点击后发送的指令。
- `send: true`：立即发送；`false`：填入输入框等待编辑。
- `permission.type`：`1` 仅管理员，`2` 所有人。
- 指令按钮（`action.type = 2`）不需要 `INTERACTION` intent。
- 回调按钮（callback）需要交互事件，复杂度更高；群管场景优先用指令按钮。

### 7.3 原始 SDK 元素

直接调用 SDK 时，元素是：

```js
const elements = [
  { type: "markdown", data: { content: "# 标题\n\n内容" } },
  {
    type: "keyboard",
    data: {
      content: {
        rows: [
          {
            buttons: [
              {
                id: "approve",
                render_data: { label: "同意", visited_label: "已同意", style: 1 },
                action: {
                  type: 2,
                  permission: { type: 1 },
                  data: "/处理入群申请 USER_ID 同意",
                  enter: true,
                  reply: false,
                },
              },
            ],
          },
        ],
      },
    },
  },
]
await e.bot.sdk.sendGroupMessage(rawGroupId(e), elements, { event_id: e.raw?.event_id })
```

### 7.4 被动回复 `event_id`

QQ 官方要求被动回复带 `event_id`。事件里通常在：

```js
e.raw.event_id
```

优先用 `event_id`：

```js
await e.bot.sdk.sendGroupMessage(groupOpenid, elements, { event_id: e.raw.event_id })
```

失败再回退：

1. `e.group.sendMsg(msg)`（TRSS 适配器）
2. `sdk.sendGroupMessage(groupOpenid, elements)`（主动消息）
3. 去掉 keyboard，只发 markdown（按钮权限不足时）

被动消息有 5 分钟窗口；适配器还维护 60 分钟群消息池，具体以适配器实现为准。超时、被动消息 ID 失效、主动消息权限不足都会报错。

### 7.5 提及用户

QQ 群 Markdown 里的 @ 语法：

```text
<qqbot-at-user id="USER_OPENID" />
```

在 Markdown 字符串里使用：

```js
const content = `<qqbot-at-user id="${rawId(e.user_id)}" /> 你好`
```

### 7.6 消息模式

适配器有 Markdown / 普通消息等模式。Markdown 和按钮建议保持默认 Markdown 模式；如果群或机器人不支持，可能需要回退普通消息。测试时先在 WebUI 沙箱里验证。

---

## 8. 群管 API

### 8.1 禁言 / 解禁

```js
// 禁言 10 分钟
await e.group.muteMember(rawId(target), 600)

// 解禁
await e.group.muteMember(rawId(target), 0)
```

注意：

- 机器人必须是管理员。
- 不能禁言群主；通常也不应该禁言管理员/机器人。
- 最长 30 天。
- `seconds <= 0` 表示解禁。

### 8.2 撤回

```js
await e.group.recallMsg(messageId)
```

引用消息时：

```js
const quoted = await e.getReply()
if (quoted?.message_id) await e.group.recallMsg(quoted.message_id)
```

机器人需要管理员权限。

### 8.3 群信息 / 机器人状态 / 群公告

```js
const info = await e.group.getInfo()
const state = await e.group.getBotState()
const announces = await e.group.getAnnounces({ limit: 10 })
```

### 8.4 成员信息 / 踢人

```js
const member = await e.group.getMemberInfo(rawId(userId))
await e.group.kickMember(rawId(userId), false) // 第二参数 true 表示同时拉黑
```

### 8.5 黑名单

```js
await e.bot.sdk.groupService.updateMemberBlacklist(rawGroupId(e), {
  op: "add",
  member_openids: [rawId(userId)],
})
```

### 8.6 错误处理

```js
try {
  await e.group.muteMember(rawId(target), seconds)
} catch (err) {
  const code = err.code || err.message
  logger.warn(`[MyPlugin] 禁言失败：${code}`)
  await e.reply(`禁言失败：${err.message || err}`)
}
```

常见错误：

| 错误码 | 含义 |
| --- | --- |
| `11253` | 开放平台未授予接口权限 |
| `40103012` | 群主关闭了机器人操作权限 |
| `40034105` | 没有主动消息权限 |
| `40034005` / `40034024` | 被动消息 ID 无效/过期 |
| `40034006` | 消息内容被平台判定违规 |

---

## 9. 入群申请

### 9.1 事件

订阅 `GROUP_MEMBER` intent 且机器人有管理员权限时，会收到：

```text
notice.group.join_request
```

常用字段：

```js
e.user_id              // 申请人 OpenID（可能带前缀）
e.username             // 申请人昵称
e.join_request_id      // 申请 ID
e.raw.verify_info      // 验证问题/回答
e.raw.apply_source     // self_apply / invited
e.raw.invited_by       // 邀请人
e.raw.risk_tips        // 风险提示
e.raw.event_id         // 被动回复用
```

### 9.2 查询待审批申请

```js
const res = await e.bot.sdk.groupService.getJoinRequests(rawGroupId(e), {
  limit: 20,
})
// res.list: 待审批申请
// res.next_cursor: 下一页游标
```

列表项：

```js
{
  join_request_id,
  member_openid,
  username,
  apply_at,
  apply_source,
  verify_info,
}
```

### 9.3 同意 / 拒绝

```js
await e.bot.sdk.groupService.approveJoinRequest(groupOpenid, memberOpenid, {
  op: "approve",
  join_request_id: requestId,
})

await e.bot.sdk.groupService.approveJoinRequest(groupOpenid, memberOpenid, {
  op: "decline",
  join_request_id: requestId,
  reject_reason: "管理员拒绝",
})
```

拒绝并拉黑：

```js
await e.bot.sdk.groupService.approveJoinRequest(groupOpenid, memberOpenid, {
  op: "decline",
  join_request_id: requestId,
  reject_reason: "管理员拒绝并拉黑",
})
await e.bot.sdk.groupService.updateMemberBlacklist(groupOpenid, {
  op: "add",
  member_openids: [memberOpenid],
})
```

### 9.4 按 openid 找最新申请

如果指令只填 openid，可以分页查询并找 `member_openid` 匹配、`apply_at` 最新的一条：

```js
async function findLatestJoinRequest(e, userId) {
  const sdk = e.bot?.sdk
  if (!sdk?.groupService?.getJoinRequests) throw new Error("适配器不支持查询入群申请")
  const matches = []
  let cursor = ""
  for (let page = 0; page < 5; page++) {
    const options = { limit: 20 }
    if (cursor) options.cursor = cursor
    const res = await sdk.groupService.getJoinRequests(rawGroupId(e), options)
    for (const item of res?.list || []) {
      if (rawId(item.member_openid) === userId) matches.push(item)
    }
    if (!res?.next_cursor) break
    cursor = res.next_cursor
  }
  if (!matches.length) return null
  matches.sort((a, b) => Date.parse(b.apply_at) - Date.parse(a.apply_at))
  return matches[0]
}
```

### 9.5 按钮

入群申请通知里可以直接放指令按钮：

```js
`/处理入群申请 ${userId} 同意`
`/处理入群申请 ${userId} 拒绝 `
`/处理入群申请 ${userId} 拉黑拒绝`
```

不要依赖 `INTERACTION` intent；指令按钮更简单。

---

## 10. 事件监听与热重载

### 10.1 常用事件

| 事件 | 说明 |
| --- | --- |
| `message.group.normal` | QQ 群普通消息（含全量消息） |
| `message.private.friend` | 单聊好友消息 |
| `message.group.normal`（`qg_` 前缀） | 频道消息会被适配器映射为 group 事件，`group_id` 以 `qg_` 开头；QQ 群插件应排除 |
| `notice.group.increase` | 成员进群 |
| `notice.group.decrease` | 成员退群 |
| `notice.group.join_request` | 入群申请 |
| `notice.group.bot.increase` | 机器人进群 |
| `notice.group.bot.decrease` | 机器人退群 |
| `notice.group.bot_proactive_msg_change` | 主动消息开关变化 |
| `notice.group.bot_recv_scope_change` | 消息范围变化 |
| `notice.group.bot_permission_change` | 机器人权限变化 |
| `notice.group.member_role_change` | 成员角色变化 |

### 10.2 `Bot.on`

```js
Bot.on("notice.group.increase", async e => {
  if (!isQQGroup(e)) return
  // ...
})
```

事件回调是异步的，自己 catch：

```js
Bot.on("message.group.normal", async e => {
  try {
    // ...
  } catch (err) {
    logger.error(`[MyPlugin] 处理失败：${err.message || err}`)
  }
})
```

### 10.3 热重载时移除旧监听

单文件插件保存后会被热加载。如果每次加载都 `Bot.on`，旧监听会越积越多。用全局 registry 保存上一次的监听：

```js
const handlers = {
  "notice.group.increase": async e => { /* ... */ },
  "message.group.normal": async e => { /* ... */ },
}

const BotRef = globalThis.Bot
if (typeof BotRef?.on === "function") {
  const registryKey = Symbol.for("my-plugin.listeners")
  const registry = (globalThis[registryKey] ||= new Map())
  for (const [event, handler] of Object.entries(handlers)) {
    const old = registry.get(event)
    if (old) BotRef.removeListener?.(event, old)
    const wrapped = (...args) =>
      Promise.resolve(handler(...args)).catch(err => logger.error(`[MyPlugin] ${event}: ${err.message || err}`))
    BotRef.on(event, wrapped)
    registry.set(event, wrapped)
  }
}
```

### 10.4 事件里拿 `e.raw`

```js
logger.mark(JSON.stringify({
  group_id: e.group_id,
  user_id: e.user_id,
  raw_event_id: e.raw?.event_id,
  raw_group_openid: e.raw?.group_openid,
  verify_info: e.raw?.verify_info,
}))
```

调试时不要打印 AppSecret、Token、Cookie 等敏感信息。

---

## 11. 数据与配置

### 11.1 数据目录

适配器数据在：

```text
data/QQBot/
```

插件自己的数据可以放在：

```text
data/QQBot/<你的插件名>/
```

例如群管插件：

```text
data/QQBot/group-admin/<机器人QQ号>/<群openid>/config.json
data/QQBot/group-admin/<机器人QQ号>/<群openid>/members.json
```

### 11.2 写 JSON

```js
import fs from "node:fs/promises"
import path from "node:path"

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, "utf8")) }
  catch { return fallback }
}

async function writeJsonAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8")
  await fs.rename(tmp, file)
}
```

### 11.3 缓存

不要每条消息都读磁盘。给配置/成员/状态加 TTL：

```js
const cache = new Map()
async function getConfig(key, file) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 30_000) return hit.data
  const data = await readJson(file, {})
  cache.set(key, { data, at: Date.now() })
  return data
}
```

### 11.4 WebUI 数据页

WebUI → 数据 可以浏览 `data/QQBot/`、编辑 JSON、下载/上传文件。`webui.json` 等认证文件受保护。

---

## 12. 完整示例：迷你群管插件

下面是一个可直接运行的单文件插件，包含：

- `#禁言 <openid> <时长>`
- `#撤回 <消息ID>`
- 进群欢迎
- 入群申请自动同意
- 违禁词撤回 + 禁言

```js
// plugins/example/mini-group-admin.js
const rawId = id => String(id ?? "").replace(/^\d+[:_\uF03A]/, "")

function isQQGroup(e) {
  const type = e.message_type || e.notice_type
  return (
    (e.bot?.adapter?.id === "QQBot" || e.adapter_id === "QQBot") &&
    type === "group" &&
    e.group_id &&
    !String(e.group_id).startsWith("qg_")
  )
}

function isGroupAdmin(e) {
  const role = e.raw?.author?.member_role
  return (
    !!e.isMaster ||
    role === "owner" ||
    role === "admin" ||
    (e.sender?.permissions || []).includes("admin")
  )
}

function parseSeconds(text) {
  const raw = String(text || "").trim()
  if (!raw) return 0
  if (/^\d+$/.test(raw)) return Math.min(30 * 86400, Number(raw))
  const units = { 天: 86400, 小时: 3600, 分钟: 60, 秒: 1, d: 86400, h: 3600, m: 60, s: 1 }
  const re = /(\d+)\s*(天|小时|分钟|秒|d|h|m|s)/g
  let total = 0
  let consumed = 0
  let match
  while ((match = re.exec(raw))) {
    if (match.index !== consumed) return 0
    consumed = re.lastIndex
    total += Number(match[1]) * units[match[2]]
  }
  if (!consumed || consumed !== raw.length) return 0
  return Math.min(30 * 86400, total)
}

async function sendPassive(e, elements, fallback) {
  const sdk = e.bot?.sdk
  const group = rawId(e.group_id)
  const eventId = e.raw?.event_id
  if (sdk?.sendGroupMessage) {
    try {
      return await sdk.sendGroupMessage(group, elements, eventId ? { event_id: eventId } : undefined)
    } catch (err) {
      logger.warn(`[mini] 被动发送失败：${err.message || err}`)
    }
  }
  try {
    return await e.group?.sendMsg?.(fallback)
  } catch (err) {
    logger.error(`[mini] 发送失败：${err.message || err}`)
  }
}

export class MiniGroupAdmin extends plugin {
  constructor() {
    super({
      name: "迷你群管",
      dsc: "QQBot 群管示例：禁言、撤回、欢迎、入群申请、违禁词",
      event: "message",
      rule: [
        { reg: "^[/#]?禁言\\s+(\\S+)\\s+(.+)$", fnc: "mute" },
        { reg: "^[/#]?撤回\\s+(\\S+)$", fnc: "recall" },
        { reg: "^[/#]?测试欢迎$", fnc: "testWelcome" },
      ],
    })
  }

  async mute() {
    const e = this.e
    if (!isQQGroup(e)) return false
    if (!isGroupAdmin(e)) return e.reply("仅群主或管理员可以禁言")
    const match = String(e.msg || "").match(/^[/#]?禁言\s+(\S+)\s+(.+)$/)
    if (!match) return e.reply("用法：#禁言 <openid> <时长>")
    const target = rawId(match[1])
    const seconds = parseSeconds(match[2])
    if (!target || !seconds) return e.reply("用法：#禁言 <openid> <时长>，例如 #禁言 U123 10分钟")
    try {
      await e.group.muteMember(target, seconds)
      return e.reply(`已禁言 ${seconds} 秒`)
    } catch (err) {
      return e.reply(`禁言失败：${err.message || err}`)
    }
  }

  async recall() {
    const e = this.e
    if (!isQQGroup(e)) return false
    if (!isGroupAdmin(e)) return e.reply("仅群主或管理员可以撤回")
    const match = String(e.msg || "").match(/^[/#]?撤回\s+(\S+)$/)
    if (!match) return e.reply("用法：#撤回 <消息ID>")
    try {
      await e.group.recallMsg(match[1])
      return e.reply("已撤回")
    } catch (err) {
      return e.reply(`撤回失败：${err.message || err}`)
    }
  }

  async testWelcome() {
    const e = this.e
    if (!isQQGroup(e)) return false
    const content = `# 欢迎测试\n\n<qqbot-at-user id="${rawId(e.user_id)}" /> 你好！`
    return sendPassive(e, [{ type: "markdown", data: { content } }], [{ type: "markdown", data: { content } }])
  }
}

const handlers = {
  "notice.group.increase": async e => {
    if (!isQQGroup(e)) return
    const userId = rawId(e.user_id)
    if (!userId || userId === rawId(e.self_id)) return
    const content = `# 欢迎新成员\n\n<qqbot-at-user id="${userId}" /> 欢迎加入本群！`
    await sendPassive(e, [{ type: "markdown", data: { content } }], [{ type: "markdown", data: { content } }])
  },
  "notice.group.join_request": async e => {
    if (!isQQGroup(e)) return
    const userId = rawId(e.user_id)
    const requestId = e.join_request_id || e.raw?.join_request_id
    if (!userId || !requestId) return
    const sdk = e.bot?.sdk
    if (!sdk?.groupService?.approveJoinRequest) return
    try {
      await sdk.groupService.approveJoinRequest(rawId(e.group_id), userId, {
        op: "approve",
        join_request_id: requestId,
      })
    } catch (err) {
      logger.warn(`[mini] 入群申请自动同意失败：${err.message || err}`)
    }
  },
  "message.group.normal": async e => {
    if (!isQQGroup(e) || e.isMaster) return
    if (e.sender?.bot || e.raw?.author?.bot) return
    if (isGroupAdmin(e)) return
    if (!String(e.msg || "").includes("广告")) return
    try { await e.group.recallMsg(e.message_id) } catch (err) { logger.warn(`[mini] 撤回失败：${err.message || err}`) }
    try { await e.group.muteMember(rawId(e.user_id), 600) } catch (err) { logger.warn(`[mini] 禁言失败：${err.message || err}`) }
  },
}

const BotRef = globalThis.Bot
if (typeof BotRef?.on === "function") {
  const registryKey = Symbol.for("mini-group-admin.listeners")
  const registry = (globalThis[registryKey] ||= new Map())
  for (const [event, handler] of Object.entries(handlers)) {
    const old = registry.get(event)
    if (old) BotRef.removeListener?.(event, old)
    const wrapped = (...args) =>
      Promise.resolve(handler(...args)).catch(err => logger.error(`[mini] ${event} 处理失败：${err.message || err}`))
    BotRef.on(event, wrapped)
    registry.set(event, wrapped)
  }
}
```

### 这个示例的局限

- 只支持阿拉伯数字 + 常见单位，不支持中文数字和乱序；完整群管插件支持 `两小时三十二分零八秒一二天` 这种写法。
- 入群申请直接自动同意，没有管理员确认按钮；完整插件支持通知、按钮、关键词、未命中拒绝。
- 违禁词是硬编码；完整插件支持配置、正则、撤回/禁言、列表。
- 没有权限缓存、没有配置缓存。

写完这些基础后，可以看插件市场里的 **QQBot 群管** 源码，了解完整实现。

---

## 13. 测试与调试

### 13.1 WebUI 指令沙箱

WebUI → 沙箱：

- 选择群聊 / 私聊
- 输入指令
- 勾选「以主人身份」
- 查看机器人回复、Markdown、按钮、原始 JSON

沙箱不连接 QQ，适合快速验证指令解析和回复格式。

### 13.2 测试插件

适配器的测试插件 `plugins/example/qqbot-test.js` 提供：

```text
#qqbot帮助
#qqbot自动建议
#qqbot群公告
#qqbot进群申请
#qqbot流式
```

可以先用它确认适配器、intent、权限、Markdown 是否正常。

### 13.3 日志

WebUI → 日志；WebUI → 报错。

在插件里：

```js
logger.mark("[MyPlugin] 收到", e.message_id)
logger.warn("[MyPlugin] 参数错误", e.msg)
logger.error("[MyPlugin] 异常", err)
```

### 13.4 常见调试步骤

1. 指令是否匹配？打印 `e.msg`。
2. 是不是 QQBot？打印 `e.bot.adapter.id`。
3. 是不是群聊？打印 `e.message_type`、`e.group_id`。
4. 机器人是不是管理员？`await e.group.getBotState()`。
5. 有没有权限？看错误码。
6. 事件有没有收到？看 intent 和开放平台订阅。
7. 消息发送失败？看 `event_id` 是否过期、主动消息权限、Markdown/按钮权限。

---

## 14. 发布到插件市场

### 14.1 市场结构

QQBot 插件市场的数据放在仓库的 `market/` 目录，同时托管在 GitHub 和 Gitee：

- GitHub：<https://github.com/XingYunStar/qq-official-bot-plugin>
- Gitee：<https://gitee.com/XingYunStar/qq-official-bot-plugin>
- 市场目录：`market/`
  - `catalog.json`：插件索引
  - `plugins/*.js`：单文件插件源码
  - `sources.json`：WebUI 使用的镜像源列表
  - `schema.json`：`catalog.json` 的 JSON Schema
  - `README.md`：PR 提交说明

WebUI 会从 `market/sources.json` 配置的源拉取 `market/catalog.json`：

- Gitee 镜像
- GitHub Raw
- jsDelivr
- jsDelivr Gcore
- ghproxy.net
- gh-proxy.com

市场页面会显示每个源的连通状态和延迟；某个源超时或失败时自动尝试其他源。安装时还会校验插件文件的 `sha256`。

### 14.2 准备单文件插件

市场只接受单文件 `.js` 插件：

- 例如 `my-plugin.js`，不要带路径。
- 必须使用 `export class ... extends plugin`。
- `super({...})` 至少包含 `name` 和 `dsc`。
- 代码不超过 2MB。
- 不能包含私钥、GitHub Token 等敏感内容。
- 需要第三方 npm 包时，请确认 TRSS 环境已安装；市场不会自动安装依赖。

### 14.3 用 WebUI 生成 PR 文件

WebUI → **插件** → **插件市场** → **提交 PR**：

1. 填写插件名称、插件 ID、版本、作者、安装文件名、简介、标签。
2. 可以直接粘贴代码、选择电脑上的 `.js` 文件，或从「本地插件」载入。
3. 点击「校验并生成 PR 文件」。
4. 校验通过后会显示：
   - `market/plugins/<文件名>.js` 路径
   - 插件代码（可下载/复制）
   - `catalog.json` 条目（可复制）
   - 打开 GitHub 新建文件 / 编辑 catalog 的链接
   - 打开 Gitee 镜像的链接
   - 复制 PR 说明

WebUI 只做格式校验和生成文件，不会直接写 GitHub/Gitee 仓库。官方上传流程始终是 PR。

> 如果插件 ID 或文件名已存在，会给出提醒。更新已有插件时，请修改 `catalog.json` 里的原条目，不要重复新增条目。

### 14.4 本地生成和校验

把插件文件放到：

```text
market/plugins/my-plugin.js
```

运行目录生成脚本：

```bash
node scripts/build-market-catalog.mjs
```

它会扫描 `market/plugins/*.js`，计算 `size` 和 `sha256`，保留已有的 `tags`、`description`、`homepage`、`createdAt`。

手动补充 `catalog.json` 条目：

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "description": "插件简介",
  "author": "你的名字",
  "version": "1.0.0",
  "tags": ["标签1", "标签2"],
  "filename": "my-plugin.js",
  "file": "market/plugins/my-plugin.js",
  "size": 12345,
  "sha256": "64位sha256",
  "source": "official",
  "homepage": "",
  "createdAt": 1798778000000,
  "updatedAt": 1798778000000
}
```

然后运行校验：

```bash
node scripts/validate-market-pr.mjs
```

校验内容包括：

- 插件文件名安全、单文件 `.js`
- 代码大小、`export class ... extends plugin`
- `super({ name, dsc })`
- JavaScript 语法
- 私钥 / GitHub Token 检查
- `catalog.json` 字段完整
- `size` / `sha256` 与文件一致
- `id` / `filename` / `file` 不重复
- 每个插件文件都登记在 `catalog.json`

### 14.5 提交 PR

1. Fork GitHub 仓库。
2. 新建分支：

```bash
git checkout -b market/my-plugin
```

3. 添加：

```text
market/plugins/my-plugin.js
market/catalog.json
```

4. 提交并推送：

```bash
git add market/plugins/my-plugin.js market/catalog.json
git commit -m "新增插件：my-plugin"
git push origin market/my-plugin
```

5. 在 GitHub 打开 PR，目标分支选 `main`（或 `dev`）。

PR 只能修改：

```text
market/catalog.json
market/plugins/*.js
```

PR 至少需要新增/修改一个插件文件，并同步更新 `catalog.json`。不能删除/重命名市场文件，不能改工作流或其他代码。

### 14.6 自动校验与自动合并

工作流：

```text
.github/workflows/validate-plugin-market.yml
```

在 PR 打开/更新时：

1. 通过 GitHub API 读取 PR 文件（不会 checkout 或执行 PR 代码）。
2. 运行 `scripts/validate-market-pr.mjs`。
3. 校验通过：评论结果并开启自动合并（Squash）；如果仓库未启用 auto-merge，会尝试直接合并。
4. 校验失败：评论错误，不合并。

为了让自动合并生效，仓库需要：

- 开启 **Allow auto-merge**
- 允许 GitHub Actions 写入（`contents: write`、`pull-requests: write`、`issues: write`）
- 如果启用了分支保护，请允许该工作流自动合并，或不要把“需要人工 review”设为市场 PR 的硬性条件

> 自动合并的是**格式合规**的 PR，不代表代码安全审计。插件代码仍会在安装后执行，请只发布/安装可信代码。

### 14.7 Gitee 镜像

Gitee 仓库：

```text
https://gitee.com/XingYunStar/qq-official-bot-plugin
```

- 插件 PR 请在 GitHub 提交；合并后由镜像工作流同步到 Gitee。
- 镜像工作流：`.github/workflows/mirror-to-gitee.yml`
- 需要在 GitHub 仓库 Secrets 中配置 `GITEE_TOKEN`（Gitee 私人令牌，具有仓库写入权限）。
- 未配置 `GITEE_TOKEN` 时，镜像工作流会跳过。
- Gitee 作为国内访问/安装镜像，不单独维护 PR 自动合并。

### 14.8 搜索与安装

- 在市场搜索框输入名称、作者、标签、文件名。
- 点击「安装」。
- 安装目标：`plugins/example/<安装文件名>`。
- 市场卡片会显示来源（Gitee / GitHub / CDN / 代理）和镜像连通状态。
- 安装时会从可用源下载插件文件，并校验 `sha256`。
- 如果目标已存在且内容不同，会提示覆盖安装。
- 安装后 `plugins/example/` 会热加载；如果未生效，重启 TRSS。
- 远程源全部不可用时，会使用上次成功的缓存或本地内置插件回退。

### 14.9 内置插件：QQBot 群管

插件市场内置了独立的「QQBot 群管」插件：

- 禁言 / 解禁（支持中文、乱序、混合时长）
- 撤回
- 入群申请通知、按钮、关键词、自动同意、未命中拒绝
- 进群欢迎 / 退群欢送
- 违禁词检测（关键词/正则、撤回、禁言、带声调拼音列表）
- 配置缓存、昵称缓存、机器人状态缓存
- 配置/昵称文件自动监听重载

插件源码：`market/plugins/qqbot-group-admin.js`。  
安装后位置：`plugins/example/qqbot-group-admin.js`。

### 14.10 安全

> 插件代码会在 TRSS 中执行，拥有机器人的全部能力。  
> 只发布/安装你信任的代码；不要安装来源不明的插件。  
> 不要在市场插件里写 AppSecret、Token、Cookie 等敏感信息。

- PR 校验只做格式、语法和明显的密钥扫描，不是安全审计。
- 市场安装会校验 `sha256`，但不要把它当成代码签名。
- 发现恶意插件请提交 issue 或 PR 移除。
- WebUI 的「提交 PR」只生成文件，不会绕过 PR 直接写仓库。

## 15. 常见问题

### 插件没有加载

- 文件是否在 `plugins/example/*.js` 或 `plugins/<name>/index.js`？
- 是否 `export class ... extends plugin`？
- 是否调用了 `super({...})`？
- 是否有语法错误？看 TRSS 日志。
- 文件扩展名是否 `.js`？`plugins/example` 下 `.bak`、`.jss` 不会加载。

### 指令不触发

- `reg` 是否匹配 `e.msg`？
- TRSS 可能把 `/` 转成 `#`，规则里用 `^[/#]?`。
- `event` 是否设置成 `message`？
- 是否在错误的适配器（ICQQ/OneBot）上测试？
- 插件是否被别的插件抢占优先级？

### 机器人没有权限

- 机器人是否是群管理员？
- 群主是否开启「获取群消息范围」？
- 群主是否开启「主动发言」？
- 开放平台是否申请了对应接口权限？
- 是否订阅了 `GROUP_MEMBER`？

### 入群申请收不到

- 是否订阅 `GROUP_MEMBER` intent？
- 机器人是否管理员？
- 是否在正确的群/沙箱环境？
- `getJoinRequests` 是否有权限？

### 消息发送失败

- `event_id` 是否过期？被动回复窗口 5 分钟。
- 是否没有主动消息权限？
- 按钮是否申请了按钮权限？
- Markdown 是否被群/机器人模式支持？
- 是否触发平台内容审核（`40034006`）？
- 是否触发频率限制？

### 按钮点击没反应

- 指令按钮 `action.type` 是否 2？
- `action.data` 是否是可执行指令？
- `permission.type` 是否允许当前用户？
- 是否依赖了 `INTERACTION` intent 但没申请？
- 回调按钮需要交互事件，群管场景建议用指令按钮。

### 插件市场安装冲突

- 目标文件已存在且内容不同，会返回冲突。
- 确认覆盖后再次安装。
- 覆盖后 TRSS 会重新加载插件，请确认代码可信。

### 教程打不开

- 检查 `docs/qqbot-plugin-tutorial.md` 是否存在。
- 检查 WebUI 服务日志。

---

## 16. 参考

- [TRSS-Yunzai](https://github.com/TimeRainStarSky/Yunzai)
- [qq-official-bot](https://www.npmjs.com/package/qq-official-bot)
- [QQ 开放平台](https://q.qq.com/)
- 适配器 README：`README.md`
- 测试插件：`example/qqbot-test.js`
- 群管插件源码：`market/plugins/qqbot-group-admin.js`
- 插件市场数据：`data/QQBot/plugin-market/`
- 插件安装目录：`plugins/example/`

---

> 最后提醒：QQ 官方机器人的能力受开放平台权限、群设置、事件订阅和机器人身份影响。  
> 代码写对只是第一步，权限和 intent 没配对，功能一样不会生效。
