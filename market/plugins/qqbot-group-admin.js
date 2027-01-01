/**
 * QQBot 群管插件（GroupAdmin）
 *
 * 独立插件，通过 QQBot WebUI 插件市场分发；安装后位于 plugins/example/。
 * 将 NebulaData 的 GroupAdmin.n 伪代码群管功能移植到 TRSS-Yunzai / QQBot 适配器：
 * - 群管帮助、禁言/解禁（支持 @ 与 openid、中文时长）、撤回、群管状态
 * - 新人进群欢迎 / 退群欢送（可开关、可自定义模板）
 * - 入群申请通知、管理员/所有人处理、自动同意、关键词自动同意、未命中自动拒绝
 * - 违禁词检测（关键词 / 正则）、撤回、禁言、列表、增删改、清空
 *
 * 只对 adapter_id === "QQBot" 生效，不影响 ICQQ 等其它适配器。
 * 需要机器人是群管理员；违禁词还需要群主开启「获取群内全部消息」。
 *
 * 安装：在 WebUI → 插件 → 插件市场搜索「群管」安装（安装到 plugins/example/）；也可手动复制到 plugins/example/。
 */
import fs from "node:fs/promises"
import fsSync from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

const ADAPTER_ID = "QQBot"
const DATA_ROOT = path.join("data", "QQBot", "group-admin")
const nodeRequire = createRequire(import.meta.url)

const CONFIG_TTL = 30 * 1000
const MEMBER_TTL = 60 * 1000
const STATE_TTL = 60 * 1000
const MAX_MUTE_SECONDS = 30 * 24 * 60 * 60
const MAX_BAN_WORDS = 200
const MAX_BAN_WORD_LENGTH = 120
const MAX_MEMBER_CACHE = 2000
const MAX_KEYWORDS = 50
const MAX_TEMPLATE_LENGTH = 1000
const MAX_MATCH_TEXT = 4000
const RESERVED_KEYS = new Set(["__proto__", "prototype", "constructor"])

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

const isQQBot = e => e?.bot?.adapter?.id === ADAPTER_ID || e?.adapter_id === ADAPTER_ID
const rawId = id => String(id ?? "").replace(/^\d+[:_\uF03A]/, "")
const rawGroupId = e => rawId(e?.group_id || e?.raw?.group_openid || e?.raw?.group_id || "")
const isGroupChat = e => {
  const type = e?.message_type || e?.notice_type
  const group = String(e?.group_id || e?.raw?.group_openid || "")
  return (type === "group" || e?.isGroup === true) && !!group && !group.startsWith("qg_")
}
const errText = err => err?.message || err?.toString?.() || "未知错误"
const shortText = (value, max = 200) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}
const sanitizeName = value =>
  String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 60)

/** 群内列表隐藏违禁词，避免公开所有词条；完整内容可在 WebUI 数据页查看 */
function maskBanWord(word) {
  const chars = [...String(word ?? "")]
  if (!chars.length) return ""
  if (chars.length <= 2) return "*".repeat(chars.length)
  return `${chars[0]}${"*".repeat(Math.min(6, chars.length - 2))}${chars[chars.length - 1]}`
}

function tryRequirePinyin(candidate) {
  try {
    const mod = nodeRequire(candidate)
    const fn = mod?.pinyin || mod?.default?.pinyin
    return typeof fn === "function" ? fn : null
  } catch {
    return null
  }
}

let pinyinPromise
/** 懒加载 pinyin-pro：优先正常解析，再搜索 TRSS 的插件 / pnpm 目录 */
async function getPinyin() {
  if (pinyinPromise) return pinyinPromise
  pinyinPromise = (async () => {
    const direct = tryRequirePinyin("pinyin-pro")
    if (direct) return direct
    const candidates = [
      path.join(process.cwd(), "node_modules", "pinyin-pro"),
      path.join(process.cwd(), "plugins", "qq-official-bot-plugin", "node_modules", "pinyin-pro"),
      path.join(process.cwd(), "plugins", "mil-plugin", "node_modules", "pinyin-pro"),
    ]
    for (const candidate of candidates) {
      const fn = tryRequirePinyin(candidate)
      if (fn) return fn
    }
    try {
      const pluginsDir = path.join(process.cwd(), "plugins")
      const entries = await fs.readdir(pluginsDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const fn = tryRequirePinyin(path.join(pluginsDir, entry.name, "node_modules", "pinyin-pro"))
        if (fn) return fn
      }
    } catch {}
    try {
      const pnpmDir = path.join(process.cwd(), "node_modules", ".pnpm")
      const entries = await fs.readdir(pnpmDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith("pinyin-pro@")) continue
        const fn = tryRequirePinyin(
          path.join(pnpmDir, entry.name, "node_modules", "pinyin-pro"),
        )
        if (fn) return fn
      }
    } catch {}
    return null
  })()
  return pinyinPromise
}

/** 违禁词列表显示带声调拼音；没有中文或缺少 pinyin-pro 时回退为隐藏词条 */
async function toPinyin(word, pinyinFn) {
  const text = String(word ?? "")
  if (!/\p{Script=Han}/u.test(text)) return maskBanWord(text)
  const fn = pinyinFn === undefined ? await getPinyin() : pinyinFn
  if (!fn) return maskBanWord(text)
  try {
    const py = fn(text, { toneType: "symbol", nonZh: "consecutive" })
    if (!py || py === text) return maskBanWord(text)
    return py
      .replace(/\s+/g, " ")
      .replace(/\s*([/|()\[\]{}<>+*?.,:;!~`"'\\-])\s*/g, "$1")
      .trim()
  } catch {
    return maskBanWord(text)
  }
}

function errorCode(err) {
  if (!err) return ""
  if (err.code != null && /^\d+$/.test(String(err.code))) return String(err.code)
  const match = String(err.message || "").match(/code\s*\(\s*(\d+)\s*\)/i)
  return match?.[1] || ""
}
function errorMessage(err) {
  const code = errorCode(err)
  const message = shortText(err?.message || err, 300)
  return code && !message.includes(code) ? `[${code}] ${message}` : message
}
function errorHint(err) {
  const code = errorCode(err)
  if (code === "11253") return "> 开放平台未授予该接口权限，请检查群管理接口权限。"
  if (code === "40103012") return "> 群主在群设置中关闭了机器人操作权限，请群主重新开启。"
  if (code === "40034105") return "> 机器人没有主动消息权限，请群主开启「主动发言」。"
  if (code === "40034005" || code === "40034024") return "> 被动消息 ID 无效或已过期，请重试。"
  if (code === "40034006") return "> 消息内容被平台判定违规。"
  if (/管理员|permission|权限/i.test(String(err?.message || "")))
    return "> 请确认机器人在群内是管理员。"
  return ""
}

function roleText(role) {
  return ({ owner: "群主", admin: "管理员", member: "普通成员", bot: "机器人", unknown: "未知" })[role] || role || "未知"
}
function recvScopeText(scope) {
  return (
    { all: "全部消息", only_mention: "仅 @ 机器人", mention_and_context: "@ 机器人及上下文", unknown: "未知" }[scope] ||
    scope ||
    "未知"
  )
}
function formatDuration(seconds) {
  let value = Math.max(0, Math.floor(Number(seconds) || 0))
  if (!value) return "0秒"
  const parts = []
  const days = Math.floor(value / 86400)
  if (days) {
    parts.push(`${days}天`)
    value %= 86400
  }
  const hours = Math.floor(value / 3600)
  if (hours) {
    parts.push(`${hours}小时`)
    value %= 3600
  }
  const minutes = Math.floor(value / 60)
  if (minutes) {
    parts.push(`${minutes}分钟`)
    value %= 60
  }
  if (value) parts.push(`${value}秒`)
  return parts.join("")
}

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 }
const CN_NUMERAL_CHARS = "零〇一二两三四五六七八九十百千万"
const DURATION_UNIT_RE =
  "个月|月|个?小时|小时|时|分钟|分|个?星期|星期|周|天|日|秒钟|秒|M|d|D|h|H|m|s|S"
const DURATION_UNITS = {
  个月: 30 * 86400,
  月: 30 * 86400,
  个小时: 3600,
  小时: 3600,
  时: 3600,
  分钟: 60,
  分: 60,
  个星期: 7 * 86400,
  星期: 7 * 86400,
  周: 7 * 86400,
  天: 86400,
  日: 86400,
  秒钟: 1,
  秒: 1,
  M: 30 * 86400,
  d: 86400,
  D: 86400,
  h: 3600,
  H: 3600,
  m: 60,
  s: 1,
  S: 1,
}

/** 解析中文数字：支持标准写法（十二、三十二）和逐位写法（一二=12、零八=8） */
function parseChineseNumber(text) {
  if (!text || text.length > 30) return null
  if (!/[十百千万]/.test(text)) {
    let value = 0
    for (const ch of text) {
      if (!(ch in CN_DIGITS)) return null
      value = value * 10 + CN_DIGITS[ch]
      if (!Number.isSafeInteger(value)) return null
    }
    return value
  }
  let total = 0
  let section = 0
  let number = 0
  let lastWasDigit = false
  for (const ch of text) {
    if (ch in CN_DIGITS) {
      const digit = CN_DIGITS[ch]
      number = lastWasDigit ? number * 10 + digit : digit
      lastWasDigit = true
    } else if (ch === "万") {
      if (number === 0 && section === 0) number = 1
      section = (section + number) * 10000
      total += section
      section = 0
      number = 0
      lastWasDigit = false
      if (!Number.isSafeInteger(total)) return null
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch]
      if (number === 0) number = 1
      section += number * unit
      number = 0
      lastWasDigit = false
      if (!Number.isSafeInteger(section)) return null
    } else {
      return null
    }
  }
  const result = total + section + number
  return Number.isSafeInteger(result) ? result : null
}

/**
 * 解析禁言时长：支持乱序、中文数字、混合写法，例如：
 * 2小时五天8秒十二分钟、两小时三十二分零八秒一二天、1天2小时3分钟4秒、1d2h3m4s、纯数字秒、0。
 * 返回 { seconds } 或 { error }。
 */
function parseDuration(input) {
  const text = String(input ?? "").trim()
  if (!text) return { error: "时长不能为空，示例：1天2小时3分钟4秒" }
  if (/^\d+$/.test(text)) {
    const seconds = Number(text)
    if (!Number.isSafeInteger(seconds)) return { error: "时长数字过大" }
    if (seconds > MAX_MUTE_SECONDS) return { error: "禁言时间过长，最多 30 天" }
    return { seconds }
  }
  if (new RegExp(`^[${CN_NUMERAL_CHARS}]+$`).test(text)) {
    const seconds = parseChineseNumber(text)
    if (seconds === null) return { error: "时长格式错误，示例：1天2小时3分钟4秒" }
    if (seconds > MAX_MUTE_SECONDS) return { error: "禁言时间过长，最多 30 天" }
    return { seconds }
  }
  const compact = text.replace(/\s+/g, "")
  const re = new RegExp(`([0-9]+|[${CN_NUMERAL_CHARS}]+)(${DURATION_UNIT_RE})`, "g")
  let total = 0
  let consumed = 0
  let match
  while ((match = re.exec(compact))) {
    if (match.index !== consumed) return { error: "时长格式错误，示例：1天2小时3分钟4秒" }
    consumed = re.lastIndex
    const numeral = match[1]
    const unit = match[2]
    const value = /^\d+$/.test(numeral) ? Number(numeral) : parseChineseNumber(numeral)
    if (value === null || !Number.isSafeInteger(value)) return { error: "时长数字过大" }
    const mult = DURATION_UNITS[unit]
    if (!mult) return { error: "时长单位错误，示例：1天2小时3分钟4秒" }
    if (value > Math.floor(MAX_MUTE_SECONDS / mult)) return { error: "禁言时间过长，最多 30 天" }
    total += value * mult
    if (!Number.isSafeInteger(total)) return { error: "时长数字过大" }
  }
  if (!consumed || consumed !== compact.length) return { error: "时长格式错误，示例：1天2小时3分钟4秒" }
  if (total > MAX_MUTE_SECONDS) return { error: "禁言时间过长，最多 30 天" }
  return { seconds: total }
}

// ---------------------------------------------------------------------------
// 消息元素 / 按钮
// ---------------------------------------------------------------------------

function md(content) {
  return { type: "markdown", data: { content: String(content ?? "") } }
}

/** TRSS segment 风格的按钮（用于 e.reply） */
function cmdButton(text, command, { adminOnly = false, enter = true, style, clickedText } = {}) {
  return {
    text,
    clicked_text: clickedText,
    input: command,
    send: enter,
    QQBot: {
      action: { permission: { type: adminOnly ? 1 : 2 }, reply: false },
      ...(style != null ? { render_data: { style } } : {}),
    },
  }
}

/** 官方 raw keyboard 按钮（用于直接走 SDK 的事件被动回复） */
function rawCmdButton(id, label, visitedLabel, style, command, { adminOnly = false, enter = true } = {}) {
  return {
    id,
    render_data: { label, visited_label: visitedLabel, style },
    action: {
      type: 2,
      permission: { type: adminOnly ? 1 : 2 },
      data: command,
      enter,
      reply: false,
    },
  }
}

function mention(id) {
  const value = rawId(id)
  return value ? `<qqbot-at-user id="${value}" />` : ""
}

// ---------------------------------------------------------------------------
// 存储：配置、昵称、机器人状态
// ---------------------------------------------------------------------------

const configCache = new Map()
const memberCache = new Map()
const stateCache = new Map()
const matcherCache = new Map()
const memberSaveTimers = new Map()
const writeQueues = new Map()
let ignoreWatchUntil = 0

function safeFilePart(value) {
  return String(value ?? "").replace(/[^\w.-]/g, "_").slice(0, 120) || "unknown"
}

function groupPaths(e) {
  const dir = path.join(DATA_ROOT, safeFilePart(e.self_id), safeFilePart(rawGroupId(e)))
  return { dir, config: path.join(dir, "config.json"), members: path.join(dir, "members.json") }
}

function defaultConfig() {
  return {
    version: 1,
    welcome: {
      enabled: true,
      content: "# 欢迎新成员\n\n{member} 欢迎加入本群！\n\n> 发送 `/群管帮助` 查看群管功能",
    },
    leave: {
      enabled: true,
      content: "# 成员退群\n\n{nickname} 离开了群聊。",
    },
    joinRequest: {
      notify: true,
      adminOnly: true,
      autoApprove: false,
      keywords: [],
      rejectOnMiss: false,
    },
    banWords: {
      enabled: true,
      words: {},
    },
  }
}

function normalizeConfig(raw) {
  const def = defaultConfig()
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  const cfg = {
    ...def,
    ...src,
    welcome: { ...def.welcome, ...(src.welcome || {}) },
    leave: { ...def.leave, ...(src.leave || {}) },
    joinRequest: { ...def.joinRequest, ...(src.joinRequest || {}) },
    banWords: { ...def.banWords, ...(src.banWords || {}) },
  }
  cfg.welcome.content = String(cfg.welcome.content || def.welcome.content)
  cfg.leave.content = String(cfg.leave.content || def.leave.content)
  cfg.welcome.enabled = cfg.welcome.enabled !== false
  cfg.leave.enabled = cfg.leave.enabled !== false
  cfg.joinRequest.notify = cfg.joinRequest.notify !== false
  cfg.joinRequest.adminOnly = cfg.joinRequest.adminOnly !== false
  cfg.joinRequest.autoApprove = !!cfg.joinRequest.autoApprove
  cfg.joinRequest.rejectOnMiss = !!cfg.joinRequest.rejectOnMiss
  cfg.banWords.enabled = cfg.banWords.enabled !== false
  if (!Array.isArray(cfg.joinRequest.keywords)) cfg.joinRequest.keywords = []
  cfg.joinRequest.keywords = cfg.joinRequest.keywords
    .map(value => String(value ?? "").trim())
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS)
  if (!cfg.banWords.words || typeof cfg.banWords.words !== "object" || Array.isArray(cfg.banWords.words))
    cfg.banWords.words = {}
  for (const [word, entry] of Object.entries(cfg.banWords.words)) {
    if (RESERVED_KEYS.has(word)) {
      delete cfg.banWords.words[word]
      continue
    }
    if (!entry || typeof entry !== "object") {
      cfg.banWords.words[word] = { recall: true, mute: 0, owner: "", nick: "", createdAt: Date.now() }
      continue
    }
    entry.recall = entry.recall !== false
    entry.mute = Math.min(MAX_MUTE_SECONDS, Math.max(0, Math.floor(Number(entry.mute) || 0)))
    entry.owner = String(entry.owner ?? "")
    entry.nick = String(entry.nick ?? "")
    entry.createdAt = Number(entry.createdAt) || Date.now()
  }
  return cfg
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"))
  } catch {
    return fallback
  }
}

async function writeJsonAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8")
  ignoreWatchUntil = Date.now() + 1500
  await fs.rename(tmp, file)
}

function queueWrite(file, data) {
  const prev = writeQueues.get(file) || Promise.resolve()
  const next = prev.catch(() => {}).then(() => writeJsonAtomic(file, data))
  writeQueues.set(file, next.catch(() => {}))
  return next
}

/** 监听 data/QQBot/group-admin 下的配置文件变化，自动清空对应缓存 */
function watchConfigRoot() {
  const key = Symbol.for("qqbot.group-admin.watcher")
  try {
    const old = globalThis[key]
    if (old?.close) old.close()
  } catch {}
  try {
    fsSync.mkdirSync(DATA_ROOT, { recursive: true })
    const watcher = fsSync.watch(DATA_ROOT, { recursive: true, persistent: false }, (eventType, filename) => {
      if (!filename) return
      const name = String(filename).replace(/\\/g, "/").replace(/^\/+/, "")
      const isConfig = name === "config.json" || name.endsWith("/config.json")
      const isMembers = name === "members.json" || name.endsWith("/members.json")
      if (!isConfig && !isMembers) return
      const parts = name.split("/")
      if (parts.length >= 3) {
        const [bot, group] = parts
        const groupKey = `${bot}:${group}`
        if (isConfig) {
          configCache.delete(groupKey)
          matcherCache.delete(groupKey)
        }
        if (isMembers) memberCache.delete(groupKey)
      } else {
        if (isConfig) {
          configCache.clear()
          matcherCache.clear()
        }
        if (isMembers) memberCache.clear()
      }
      if (Date.now() >= ignoreWatchUntil)
        logger.mark(`[群管] 检测到配置文件变更，已自动重载缓存：${name}`)
    })
    watcher.on("error", err => logger.warn(`[群管] 配置监听失败：${errText(err)}`))
    watcher.unref?.()
    globalThis[key] = watcher
  } catch (err) {
    logger.warn(
      `[群管] 当前环境不支持自动监听配置，将使用 ${Math.round(CONFIG_TTL / 1000)} 秒缓存自动重载：${errText(err)}`,
    )
  }
}

function cacheKey(e) {
  return `${e.self_id}:${rawGroupId(e)}`
}

async function getConfig(e) {
  const key = cacheKey(e)
  const cached = configCache.get(key)
  if (cached && Date.now() - cached.at < CONFIG_TTL) return cached.data
  const raw = await readJson(groupPaths(e).config, null)
  const data = normalizeConfig(raw)
  configCache.set(key, { data, at: Date.now() })
  matcherCache.delete(key)
  return data
}

async function saveConfig(e, cfg) {
  const key = cacheKey(e)
  configCache.set(key, { data: cfg, at: Date.now() })
  matcherCache.delete(key)
  await queueWrite(groupPaths(e).config, cfg)
}

async function getMembers(e) {
  const key = cacheKey(e)
  const cached = memberCache.get(key)
  if (cached && Date.now() - cached.at < MEMBER_TTL) return cached.data
  const raw = await readJson(groupPaths(e).members, {})
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  memberCache.set(key, { data, at: Date.now() })
  return data
}

async function saveMembers(e, data) {
  const key = cacheKey(e)
  memberCache.set(key, { data, at: Date.now() })
  await queueWrite(groupPaths(e).members, data)
}

function scheduleMemberSave(e) {
  const key = cacheKey(e)
  if (memberSaveTimers.has(key)) return
  const timer = setTimeout(async () => {
    memberSaveTimers.delete(key)
    const cached = memberCache.get(key)
    if (!cached) return
    try {
      await queueWrite(groupPaths(e).members, cached.data)
    } catch (err) {
      logger.warn(`[群管] 保存成员昵称失败：${errText(err)}`)
    }
  }, 5000)
  timer.unref?.()
  memberSaveTimers.set(key, timer)
}

async function rememberMember(e, userId, nickname, { save = false } = {}) {
  const id = rawId(userId)
  const nick = sanitizeName(nickname)
  if (!id || !nick) return
  const data = await getMembers(e)
  if (data[id]?.nickname === nick) return
  data[id] = { nickname: nick, updatedAt: Date.now() }
  const keys = Object.keys(data)
  if (keys.length > MAX_MEMBER_CACHE) {
    keys.sort((a, b) => (Number(data[a]?.updatedAt) || 0) - (Number(data[b]?.updatedAt) || 0))
    for (const key of keys.slice(0, keys.length - MAX_MEMBER_CACHE)) delete data[key]
  }
  if (save) await saveMembers(e, data)
  else scheduleMemberSave(e)
}

async function lookupNickname(e, userId) {
  const id = rawId(userId)
  if (!id) return ""
  const members = await getMembers(e)
  if (members[id]?.nickname) return members[id].nickname
  const fullUserId = e.bot?.adapter?.makeId?.(e.self_id, id) || id
  try {
    const member = e.group?.pickMember?.(fullUserId)
    const nick = member?.nickname || member?.card || member?.name || member?.user_name
    if (nick) return sanitizeName(nick)
  } catch {}
  const author = e.raw?.author
  if (author && [author.id, author.member_openid, author.user_openid].filter(Boolean).map(rawId).includes(id))
    return sanitizeName(author.username || author.nickname || "")
  return ""
}

async function forgetMember(e, userId) {
  const id = rawId(userId)
  if (!id) return
  const data = await getMembers(e)
  if (!data[id]) return
  delete data[id]
  await saveMembers(e, data)
}

async function getBotState(e, { refresh = false } = {}) {
  const key = cacheKey(e)
  const cached = stateCache.get(key)
  if (!refresh && cached && Date.now() - cached.at < STATE_TTL) return cached.data
  try {
    const fn = e.group?.getBotState
      ? () => e.group.getBotState()
      : () => e.bot.sdk.groupService.getBotState(rawGroupId(e))
    const raw = await fn()
    const data = {
      role: raw?.member_role || "member",
      allowProactive: !!raw?.allow_proactive_msg,
      recvScope: raw?.recv_msg_setting || "only_mention",
      raw,
    }
    stateCache.set(key, { data, at: Date.now() })
    return data
  } catch (err) {
    if (cached) return { ...cached.data, error: errText(err) }
    return { role: "unknown", allowProactive: false, recvScope: "unknown", error: errText(err) }
  }
}

function invalidateBotState(e) {
  stateCache.delete(cacheKey(e))
}

function updateBotStateCache(e, patch) {
  const key = cacheKey(e)
  const cached = stateCache.get(key)
  if (!cached) return
  cached.data = { ...cached.data, ...patch }
  cached.at = Date.now()
}

function botIsAdmin(state) {
  return state?.role === "admin" || state?.role === "owner"
}

// ---------------------------------------------------------------------------
// 权限与成员角色
// ---------------------------------------------------------------------------

function senderRole(e) {
  const roles = []
  if (e.raw?.author?.member_role) roles.push(e.raw.author.member_role)
  if (e.sender?.member_role) roles.push(e.sender.member_role)
  const permissions = Array.isArray(e.sender?.permissions) ? e.sender.permissions : []
  roles.push(...permissions.filter(item => item === "owner" || item === "admin"))
  if (e.member?.is_owner) roles.push("owner")
  if (e.member?.is_admin) roles.push("admin")
  if (roles.includes("owner")) return "owner"
  if (roles.includes("admin")) return "admin"
  return roles[0] || "member"
}

function isAdminRole(role) {
  return role === "owner" || role === "admin"
}

function isGroupAdmin(e) {
  return e.isMaster === true || isAdminRole(senderRole(e))
}

async function targetRole(e, targetId) {
  const id = rawId(targetId)
  if (!id) return "unknown"
  if (id === rawId(e.self_id)) return "bot"
  if (id === rawId(e.user_id)) return senderRole(e)
  const mentions = e.raw?.mentions || []
  const hit = mentions.find(item =>
    [item.id, item.member_openid, item.user_openid].filter(Boolean).map(rawId).includes(id),
  )
  if (hit) {
    if (hit.bot) return "bot"
    if (hit.member_role) return hit.member_role
  }
  const fullUserId = e.bot?.adapter?.makeId?.(e.self_id, id) || id
  try {
    const member = e.group?.pickMember?.(fullUserId)
    if (member) {
      if (member.bot) return "bot"
      if (member.is_owner) return "owner"
      if (member.is_admin) return "admin"
      if (member.member_role) return member.member_role
      if (member.role) return member.role
    }
  } catch {}
  try {
    const info = e.group?.getMemberInfo
      ? await e.group.getMemberInfo(id)
      : await e.bot.sdk.groupService.getMemberInfo(rawGroupId(e), id)
    if (info?.member_role) return info.member_role
    if (info?.is_owner) return "owner"
    if (info?.is_admin) return "admin"
    if (info?.bot) return "bot"
  } catch {}
  return "unknown"
}

async function requireAdmin(e) {
  if (isGroupAdmin(e)) return true
  await replyMarkdown(e, "仅群主、管理员或机器人主人可操作。")
  return false
}

async function requireBotAdmin(e) {
  const state = await getBotState(e, { refresh: true })
  if (botIsAdmin(state)) return true
  const lines = ["❌ 机器人不是群管理员，无法执行该操作。", "> 请群主将 QQ 更新到最新版，在群设置中将机器人设为管理员。"]
  if (state.error) lines.push(`> 状态查询失败：${shortText(state.error)}`)
  await replyMarkdown(e, lines.join("\n"))
  return false
}

// ---------------------------------------------------------------------------
// 发送
// ---------------------------------------------------------------------------

async function replyMarkdown(e, content, rows) {
  if (typeof e.reply !== "function") return null
  const msg = [md(content)]
  if (rows?.length) msg.push({ type: "button", data: rows })
  try {
    return await e.reply(msg)
  } catch (err) {
    logger.error(`[群管] 回复失败：${errText(err)}`)
    return null
  }
}

/**
 * 用事件 event_id 被动回复；失败时回退到适配器发送 / 主动发送。
 * elements 是 SDK 元素；fallback 是 TRSS segment（可选）。
 */
async function sendEventElements(e, elements, fallback) {
  const sdk = e.bot?.sdk
  const group = rawGroupId(e)
  if (!group) return null
  const eventId = e.raw?.event_id || e.event_id
  const passiveSource = eventId ? { event_id: eventId } : undefined
  const attempts = []
  if (sdk?.sendGroupMessage) {
    attempts.push(() => sdk.sendGroupMessage(group, elements, passiveSource))
    if (typeof e.group?.sendMsg === "function" && fallback?.length)
      attempts.push(() => e.group.sendMsg(fallback))
    attempts.push(() => sdk.sendGroupMessage(group, elements))
    const markdownOnly = elements.filter(el => el.type === "markdown")
    if (markdownOnly.length && markdownOnly.length !== elements.length) {
      attempts.push(() => sdk.sendGroupMessage(group, markdownOnly, passiveSource))
      attempts.push(() => sdk.sendGroupMessage(group, markdownOnly))
    }
  } else if (typeof e.group?.sendMsg === "function" && fallback?.length) {
    attempts.push(() => e.group.sendMsg(fallback))
  }
  let lastError
  for (const attempt of attempts) {
    try {
      return await attempt()
    } catch (err) {
      lastError = err
      logger.warn(`[群管] 发送失败，尝试下一种方式：${errText(err)}`)
    }
  }
  if (lastError) logger.error(`[群管] 群消息发送失败：${errText(lastError)}`)
  return null
}

async function sendAlert(e, content) {
  if (typeof e.reply === "function") {
    try {
      const ret = await e.reply([md(content)])
      if (!ret?.error?.length) return ret
      logger.warn(`[群管] 被动回复违禁词提示失败：${errText(ret.error[0])}`)
    } catch (err) {
      logger.warn(`[群管] 被动回复违禁词提示失败：${errText(err)}`)
    }
  }
  try {
    return await e.group?.sendMsg?.([md(content)])
  } catch (err) {
    logger.error(`[群管] 违禁词提示发送失败：${errText(err)}`)
    return null
  }
}

// ---------------------------------------------------------------------------
// 群管动作
// ---------------------------------------------------------------------------

async function muteMember(e, userId, seconds) {
  const id = rawId(userId)
  if (!id) throw new Error("目标成员 ID 为空")
  if (typeof e.group?.muteMember === "function") return e.group.muteMember(id, seconds)
  const sdk = e.bot?.sdk
  if (!sdk?.groupService?.setMemberMute) throw new Error("当前适配器不支持禁言")
  if (!(seconds > 0)) return sdk.groupService.setMemberMute(rawGroupId(e), [{ op: "del", member_openid: id }])
  return sdk.groupService.setMemberMute(rawGroupId(e), [
    { op: "add", member_openid: id, mute_expire_at: new Date(Date.now() + seconds * 1000).toISOString() },
  ])
}

async function recallMessage(e, messageId) {
  const id = String(messageId || "")
  if (!id) throw new Error("消息 ID 为空")
  const sdk = e.bot?.sdk
  if (!sdk?.recallGroupMessage) throw new Error("当前适配器不支持撤回")
  return sdk.recallGroupMessage(rawGroupId(e), id)
}

async function doJoinApproval(e, { userId, requestId, action, reason }) {
  const sdk = e.bot?.sdk
  if (!sdk?.groupService?.approveJoinRequest)
    return { ok: false, action, reason, error: "当前适配器不支持入群审批" }
  const group = rawGroupId(e)
  try {
    const op = action === "approve" ? "approve" : "decline"
    const options = { op, join_request_id: requestId }
    if (op === "decline") options.reject_reason = reason || "管理员拒绝"
    await sdk.groupService.approveJoinRequest(group, userId, options)
    if (action === "blacklist") {
      try {
        await sdk.groupService.updateMemberBlacklist(group, { op: "add", member_openids: [userId] })
      } catch (err) {
        return { ok: false, action, reason, error: `已拒绝，但拉黑失败：${errText(err)}` }
      }
    }
    return { ok: true, action, reason }
  } catch (err) {
    return { ok: false, action, reason, error: errText(err) }
  }
}

function parseApplyTime(value) {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

/** 按 openid 查找该用户最新的一条待审批入群申请 */
async function findLatestJoinRequest(e, userId) {
  const sdk = e.bot?.sdk
  if (!sdk?.groupService?.getJoinRequests) throw new Error("当前适配器不支持查询入群申请")
  const matches = []
  let cursor = ""
  for (let page = 0; page < 5; page++) {
    const options = { limit: 20 }
    if (cursor) options.cursor = cursor
    const res = await sdk.groupService.getJoinRequests(rawGroupId(e), options)
    const list = res?.list || []
    for (const item of list) {
      if (rawId(item.member_openid) === userId) matches.push(item)
    }
    if (!res?.next_cursor) break
    cursor = res.next_cursor
  }
  if (!matches.length) return null
  matches.sort((a, b) => parseApplyTime(b.apply_at) - parseApplyTime(a.apply_at))
  return matches[0]
}

// ---------------------------------------------------------------------------
// 违禁词
// ---------------------------------------------------------------------------

function isSafeRegex(pattern, flags) {
  if (pattern.length > 200) return false
  if (!/^[gimsuy]*$/.test(flags)) return false
  // 反引用 / 环视容易造成回溯或性能问题
  if (/\\([1-9]|k<)/.test(pattern)) return false
  if (/\(\?<?[=!]/.test(pattern)) return false
  // 嵌套量词（如 (a+)+、(a*)*、(a|b)+）直接拒绝
  if (/(\([^)]*[+*][^)]*\))[+*{]/.test(pattern)) return false
  if (/(\([^)]*\|[^)]*\))[+*{]/.test(pattern)) return false
  return true
}

/**
 * 编译违禁词：
 * - 普通文本：不区分大小写的子串匹配
 * - re:模式 或 /模式/flags：正则匹配（带基础安全校验）
 */
function hasBanWord(cfg, word) {
  return Object.prototype.hasOwnProperty.call(cfg?.banWords?.words || {}, word)
}

function compileBanWord(word) {
  const source = String(word ?? "")
  let pattern = null
  let flags = ""
  if (source.startsWith("re:")) {
    pattern = source.slice(3)
  } else if (source.length > 2 && source.startsWith("/")) {
    const last = source.lastIndexOf("/")
    if (last > 0) {
      pattern = source.slice(1, last)
      flags = source.slice(last + 1)
    }
  }
  if (pattern != null) {
    if (!pattern) return { error: "正则表达式不能为空" }
    if (!isSafeRegex(pattern, flags))
      return { error: "正则表达式不安全或格式错误（不支持嵌套量词、环视、反引用，长度最多 200）" }
    try {
      return { regex: new RegExp(pattern, flags), source, isRegex: true }
    } catch (err) {
      return { error: `正则表达式错误：${errText(err)}` }
    }
  }
  const literal = source.toLowerCase()
  if (!literal) return { error: "违禁词不能为空" }
  return { literal, source, isRegex: false }
}

function testMatcher(compiled, text) {
  if (compiled.regex) {
    compiled.regex.lastIndex = 0
    return compiled.regex.test(text)
  }
  return text.toLowerCase().includes(compiled.literal)
}

function getMatchers(e, cfg) {
  const key = cacheKey(e)
  const words = cfg.banWords?.words || {}
  const cached = matcherCache.get(key)
  if (cached && cached.ref === words) return cached.list
  const list = []
  for (const [word, entry] of Object.entries(words)) {
    const compiled = compileBanWord(word)
    if (compiled.error) continue
    list.push({ word, entry, compiled })
  }
  matcherCache.set(key, { ref: words, list })
  return list
}

async function handleBanWords(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  if (e.sender?.bot === true || e.raw?.author?.bot === true) return
  if (rawId(e.user_id) === rawId(e.self_id)) return
  if (e.isMaster || isAdminRole(senderRole(e))) return
  const rawText = String(e.msg || "").trim()
  if (!rawText) return
  // 跳过命令消息（/ 或 # 开头）
  if (/^[/#]/.test(rawText)) return
  // 限制匹配长度，避免超长消息带来的性能问题
  const text = rawText.slice(0, MAX_MATCH_TEXT)
  const cfg = await getConfig(e)
  if (!cfg.banWords.enabled) return
  const words = Object.keys(cfg.banWords.words || {})
  if (!words.length) return
  const matchers = getMatchers(e, cfg)
  const matched = matchers.filter(item => testMatcher(item.compiled, text))
  if (!matched.length) {
    await rememberMember(e, e.user_id, e.sender?.nickname || e.raw?.author?.username || "")
    return
  }
  await rememberMember(e, e.user_id, e.sender?.nickname || e.raw?.author?.username || "")

  const shouldRecall = matched.some(item => item.entry.recall !== false)
  const muteSeconds = Math.min(
    MAX_MUTE_SECONDS,
    Math.max(0, ...matched.map(item => Number(item.entry.mute) || 0)),
  )
  if (!shouldRecall && muteSeconds <= 0) return

  const results = []
  if (shouldRecall) {
    try {
      await recallMessage(e, e.message_id)
      results.push({ type: "recall", ok: true })
    } catch (err) {
      results.push({ type: "recall", ok: false, error: errText(err) })
    }
  }
  if (muteSeconds > 0) {
    try {
      await muteMember(e, e.user_id, muteSeconds)
      results.push({ type: "mute", ok: true, seconds: muteSeconds })
    } catch (err) {
      results.push({ type: "mute", ok: false, error: errText(err) })
    }
  }

  const actions = []
  if (shouldRecall) actions.push("撤回")
  if (muteSeconds > 0) actions.push(`禁言 ${formatDuration(muteSeconds)}`)
  const wordList = matched
    .slice(0, 5)
    .map(item => shortText(item.word, 60))
    .join("、")
  const owners = [...new Set(matched.map(item => item.entry.owner).filter(Boolean))]
  const lines = [
    "# 违禁词触发",
    `- 触发人：${mention(e.user_id)}`,
    `- 触发词：${wordList}`,
    `- 处理：${actions.join(" + ")}`,
  ]
  if (owners.length) lines.push(`- 添加者：${owners.slice(0, 3).map(mention).join(" ")}`)
  for (const result of results) {
    if (result.ok) continue
    const label = result.type === "recall" ? "撤回" : "禁言"
    lines.push(`> ❌ ${label}失败：${shortText(result.error, 160)}`)
    const hint = errorHint({ message: result.error })
    if (hint) lines.push(hint)
  }
  await sendAlert(e, lines.join("\n"))
  logger.mark(`[群管] 违禁词触发：${e.group_id} ${rawId(e.user_id)} ${wordList}`)
}

// ---------------------------------------------------------------------------
// 入群申请
// ---------------------------------------------------------------------------

function joinRequestAnswer(e) {
  const info = e.raw?.verify_info || e.verify_info
  if (!info) return ""
  if (info.method === "verify_message") return String(info.verify_message || "")
  if (info.method === "admin_review_qa")
    return (info.review_qa_list || []).map(item => `${item.question || ""}\n${item.answer || ""}`).join("\n")
  return ""
}

function describeVerify(info) {
  if (!info) return ""
  if (info.method === "verify_message") return String(info.verify_message || "")
  if (info.method === "admin_review_qa") {
    const list = info.review_qa_list || []
    if (!list.length) return ""
    const shown = list.slice(0, 5)
    const text = shown
      .map((item, index) => `${index + 1}. ${shortText(item.question || "问题", 80)}\n   答：${shortText(item.answer || "", 120)}`)
      .join("\n")
    return list.length > shown.length ? `${text}\n…还有 ${list.length - shown.length} 个问题` : text
  }
  return ""
}

function joinRequestMarkdown(e, { userId, nickname, verify, risk, source, invitedBy, adminOnly }) {
  const lines = ["# 入群申请", `- 申请人：**${nickname}**`, `- OpenID：\`${userId}\``]
  if (source === "invited") lines.push(`- 来源：邀请入群${invitedBy ? `（${sanitizeName(invitedBy)}）` : ""}`)
  else lines.push("- 来源：主动申请")
  const verifyText = describeVerify(verify)
  if (verifyText) lines.push("", "**验证信息**", verifyText)
  if (risk) lines.push("", `> ⚠️ 风险提示：${shortText(risk, 120)}`)
  lines.push("", `> 处理权限：${adminOnly ? "仅群管理员" : "所有人"}`)
  return lines.join("\n")
}

function joinResultMarkdown({ nickname, userId, result }) {
  const actionText =
    result.action === "approve" ? "自动同意" : result.action === "blacklist" ? "自动拒绝并拉黑" : "自动拒绝"
  const lines = [
    `# 入群申请${result.ok ? `已${actionText}` : "自动处理失败"}`,
    `- 申请人：**${nickname}**`,
    `- OpenID：\`${userId}\``,
  ]
  if (result.reason) lines.push(`- 原因：${shortText(result.reason, 120)}`)
  if (!result.ok) lines.push(`- 尝试操作：${actionText}`, `> ❌ 处理失败：${shortText(result.error, 200)}`)
  return lines.join("\n")
}

async function onJoinRequest(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  const userId = rawId(e.user_id || e.raw?.user_id || e.raw?.member_openid)
  const requestId = e.join_request_id || e.raw?.join_request_id
  if (!userId || !requestId) return
  const nickname = sanitizeName(e.username || e.raw?.username || userId) || userId
  const cfg = await getConfig(e)
  const jr = cfg.joinRequest
  await rememberMember(e, userId, nickname, { save: true }).catch(err =>
    logger.warn(`[群管] 保存申请人昵称失败：${errText(err)}`),
  )
  if (e.raw?.auto_approved) {
    logger.mark(`[群管] 入群申请已由平台自动同意：${e.group_id} ${nickname}(${userId})`)
    return
  }
  const answer = joinRequestAnswer(e)
  let result = null
  if (jr.autoApprove) {
    result = await doJoinApproval(e, { userId, requestId, action: "approve", reason: "自动同意" })
  } else if (jr.keywords.length) {
    const hit = jr.keywords.find(keyword => answer.toLowerCase().includes(keyword.toLowerCase()))
    if (hit)
      result = await doJoinApproval(e, { userId, requestId, action: "approve", reason: `关键词命中：${hit}` })
    else if (jr.rejectOnMiss)
      result = await doJoinApproval(e, { userId, requestId, action: "decline", reason: "未命中关键词，自动拒绝" })
  }
  if (result) {
    if (jr.notify) {
      const content = joinResultMarkdown({ nickname, userId, result })
      await sendEventElements(e, [md(content)], [md(content)])
    }
    logger.mark(`[群管] 入群申请自动处理：${e.group_id} ${nickname}(${userId}) ${result.action} ${result.ok ? "成功" : "失败"}`)
    return
  }
  if (!jr.notify) return
  const content = joinRequestMarkdown(e, {
    userId,
    nickname,
    verify: e.raw?.verify_info || e.verify_info,
    risk: e.raw?.risk_tips,
    source: e.raw?.apply_source,
    invitedBy: e.raw?.invited_by,
    adminOnly: jr.adminOnly,
  })
  const rawRows = [
    {
      buttons: [
        rawCmdButton("approve", "同意", "已同意", 1, `/处理入群申请 ${userId} 同意`, {
          adminOnly: jr.adminOnly,
          enter: true,
        }),
        rawCmdButton("reject", "拒绝", "已拒绝", 3, `/处理入群申请 ${userId} 拒绝 `, {
          adminOnly: jr.adminOnly,
          enter: false,
        }),
        rawCmdButton(
          "blacklist",
          "拒绝并拉黑",
          "已拉黑拒绝",
          3,
          `/处理入群申请 ${userId} 拉黑拒绝`,
          { adminOnly: jr.adminOnly, enter: true },
        ),
      ],
    },
  ]
  const trssRows = [
    [
      cmdButton("同意", `/处理入群申请 ${userId} 同意`, {
        adminOnly: jr.adminOnly,
        enter: true,
        style: 1,
        clickedText: "已同意",
      }),
      cmdButton("拒绝", `/处理入群申请 ${userId} 拒绝 `, {
        adminOnly: jr.adminOnly,
        enter: false,
        style: 3,
        clickedText: "已拒绝",
      }),
      cmdButton("拒绝并拉黑", `/处理入群申请 ${userId} 拉黑拒绝`, {
        adminOnly: jr.adminOnly,
        enter: true,
        style: 3,
        clickedText: "已拉黑拒绝",
      }),
    ],
  ]
  await sendEventElements(
    e,
    [md(content), { type: "keyboard", data: { content: { rows: rawRows } } }],
    [md(content), { type: "button", data: trssRows }],
  )
  logger.mark(`[群管] 入群申请通知：${e.group_id} ${nickname}(${userId})`)
}

// ---------------------------------------------------------------------------
// 模板
// ---------------------------------------------------------------------------

function renderTemplate(template, { e, userId, nickname, fallbackNickname = "新成员" }) {
  const id = rawId(userId)
  const name = sanitizeName(nickname) || fallbackNickname
  const member = id ? mention(id) : name
  const group = sanitizeName(e.group_name || e.group?.name || e.group?.group_name || "本群")
  const bot = sanitizeName(e.bot?.nickname || e.bot?.info?.username || "机器人")
  return String(template ?? "")
    .replaceAll("{member}", member)
    .replaceAll("{nickname}", name)
    .replaceAll("{group}", group)
    .replaceAll("{bot}", bot)
    .replaceAll("{id}", id)
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

async function onGroupMessage(e) {
  try {
    await handleBanWords(e)
  } catch (err) {
    logger.error(`[群管] 违禁词检测错误：${errText(err)}`)
  }
}

async function onMemberJoin(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  const userId = rawId(e.user_id || e.raw?.user_id)
  if (!userId || userId === rawId(e.self_id)) return
  try {
    const cfg = await getConfig(e)
    if (!cfg.welcome.enabled) return
    const nickname = await lookupNickname(e, userId)
    const content = renderTemplate(cfg.welcome.content, { e, userId, nickname })
    await sendEventElements(e, [md(content)], [md(content)])
    logger.mark(`[群管] 欢迎新成员：${e.group_id} ${nickname || userId}(${userId})`)
  } catch (err) {
    logger.error(`[群管] 进群欢迎失败：${errText(err)}`)
  }
}

async function onMemberLeave(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  const userId = rawId(e.user_id || e.raw?.user_id)
  try {
    const cfg = await getConfig(e)
    if (cfg.leave.enabled) {
      const nickname = userId ? await lookupNickname(e, userId) : ""
      const content = renderTemplate(cfg.leave.content, {
        e,
        userId,
        nickname,
        fallbackNickname: "一位成员",
      })
      await sendEventElements(e, [md(content)], [md(content)])
    }
    if (userId) await forgetMember(e, userId).catch(() => {})
    logger.mark(`[群管] 成员退群：${e.group_id} ${userId || "未知"}`)
  } catch (err) {
    logger.error(`[群管] 退群欢送失败：${errText(err)}`)
  }
}

async function onBotJoin(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  try {
    const state = await getBotState(e, { refresh: true })
    const lines = [
      "# QQBot 群管已加入本群",
      "",
      "- 发送 `/群管帮助` 查看群管功能",
      "- 请群主将机器人设为管理员，并开启「获取群内全部消息」",
      "",
      `- 当前身份：${roleText(state.role)}`,
      `- 主动消息：${state.allowProactive ? "开启" : "关闭"}`,
      `- 接收消息范围：${recvScopeText(state.recvScope)}`,
    ]
    const content = lines.join("\n")
    await sendEventElements(e, [md(content)], [md(content)])
    logger.mark(`[群管] 机器人被拉入群：${e.group_id}`)
  } catch (err) {
    logger.error(`[群管] 机器人进群欢迎失败：${errText(err)}`)
  }
}

async function onBotLeave(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  invalidateBotState(e)
  logger.mark(`[群管] 机器人被移出群：${e.group_id}（配置已保留，重新进群后仍可使用）`)
}

async function onBotStateChange(e) {
  if (!isQQBot(e) || !isGroupChat(e)) return
  const subType = e.sub_type || e.raw?.sub_type
  if (subType === "bot_proactive_msg_change") {
    updateBotStateCache(e, { allowProactive: !!e.allow_proactive_msg })
    logger.mark(`[群管] 主动消息开关变更：${e.group_id} ${e.allow_proactive_msg ? "开启" : "关闭"}`)
  } else if (subType === "bot_recv_scope_change") {
    updateBotStateCache(e, { recvScope: e.recv_msg_setting || "unknown" })
    logger.mark(`[群管] 接收消息范围变更：${e.group_id} ${e.previous_recv_msg_setting || "?"} → ${e.recv_msg_setting || "?"}`)
  } else if (subType === "bot_permission_change") {
    invalidateBotState(e)
    logger.mark(`[群管] 机器人管理员权限变更：${e.group_id}`)
  } else if (subType === "member_role_change") {
    invalidateBotState(e)
    logger.mark(`[群管] 成员角色变更：${e.group_id} ${e.user_id || ""} ${e.member_role || ""}`)
  }
}

// ---------------------------------------------------------------------------
// 插件
// ---------------------------------------------------------------------------

export class QQBotGroupAdmin extends plugin {
  constructor() {
    super({
      name: "QQBot 群管",
      dsc: "QQBot 群管：禁言/撤回/入群申请/欢迎/违禁词",
      version: "1.1.0",
      author: "XingYunStar",
      tags: ["群管", "禁言", "解禁", "入群申请", "违禁词", "QQBot"],
      event: "message",
      rule: [
        { reg: "^[/#]?群管(?:功能|菜单|帮助)?$", fnc: "help" },
        { reg: "^[/#]?群管状态$", fnc: "groupState" },
        { reg: "^[/#]?群管重载$", fnc: "reload" },
        { reg: "^[/#]?禁言(?=\\s|$|@|[0-9零〇一二两三四五六七八九十百千万])", fnc: "mute" },
        { reg: "^[/#]?(?:解禁|解决)(?=\\s|$|@|[0-9零〇一二两三四五六七八九十百千万])", fnc: "unmute" },
        { reg: "^[/#]?撤回(?:\\s|$)", fnc: "recall" },
        { reg: "^[/#]?(?:新人进群|入群申请)(?:功能|菜单|帮助)$", fnc: "joinHelp" },
        { reg: "^[/#]?(?:开启|关闭)入群申请(?:通知|处理权限|自动同意|关键词未命中自动拒绝)$", fnc: "toggleJoin" },
        { reg: "^[/#]?设置入群申请关键词自动同意(?:\\s|$)", fnc: "setJoinKeyword" },
        { reg: "^[/#]?清空入群申请关键词自动同意$", fnc: "clearJoinKeywords" },
        { reg: "^[/#]?(?:开启|关闭)(?:进群欢迎|退群欢送)$", fnc: "toggleWelcome" },
        { reg: "^[/#]?设置进群欢迎(?:\\s|$)", fnc: "setWelcome" },
        { reg: "^[/#]?设置退群欢送(?:\\s|$)", fnc: "setLeave" },
        { reg: "^[/#]?查看进群欢迎$", fnc: "viewWelcome" },
        { reg: "^[/#]?查看退群欢送$", fnc: "viewLeave" },
        { reg: "^[/#]?违禁词(?:功能|菜单|帮助)$", fnc: "banHelp" },
        { reg: "^[/#]?(?:开启|关闭)违禁词$", fnc: "toggleBan" },
        { reg: "^[/#]?添加违禁词(?:\\s|$)", fnc: "addBanWord" },
        { reg: "^[/#]?删除违禁词(?:\\s|$)", fnc: "deleteBanWord" },
        { reg: "^[/#]?(?:ID|id|Id)删除违禁词(?:\\s|$)", fnc: "deleteBanWordById" },
        { reg: "^[/#]?违禁词列表$", fnc: "listBanWords" },
        { reg: "^[/#]?清空违禁词$", fnc: "clearBanWords" },
        { reg: "^[/#]?设置禁言(?:\\s|$)", fnc: "setBanMute" },
        { reg: "^[/#]?设置撤回(?:\\s|$)", fnc: "setBanRecall" },
        { reg: "^[/#]?入群申请列表$", fnc: "joinList" },
        { reg: "^[/#]?处理入群申请(?:\\s|$)", fnc: "joinAction" },
      ],
    })
  }

  async help() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    const state = await getBotState(e)
    const cfg = await getConfig(e)
    const lines = [
      "# QQBot 群管帮助",
      "",
      "## 基础功能",
      "- `/禁言 @成员 1天2小时3分钟4秒` — 禁言成员（`0` 解禁）；也支持 `@成员 禁言`、`禁言@成员`",
      "- `/解禁 @成员` — 解除禁言；也支持 `@成员 解禁`、`解禁@成员`（兼容「解决」）",
      "- 时长支持乱序与中文：`2小时五天8秒十二分钟`、`两小时三十二分零八秒一二天`",
      "- 中文数字支持标准/逐位写法：`十二`=12、`一二`=12、`零八`=8，`两`=2",
      "- `/撤回` — 引用一条消息后发送，撤回该消息",
      "- `/群管状态` — 查看机器人身份、主动消息、消息范围",
      "- `/群管重载` — 手动清空本群配置、昵称和状态缓存（配置变更通常会自动重载；状态异常时可手动刷新）",
      "",
      "## 新人进群",
      "- `/新人进群帮助` — 入群申请、自动同意、关键词、欢迎/欢送设置",
      "",
      "## 违禁词",
      "- `/违禁词帮助` — 违禁词检测、撤回、禁言设置",
      "",
      "> 群管命令仅群主、管理员或机器人主人可用。",
      "",
      "## 当前状态",
      `- 机器人身份：${roleText(state.role)}${botIsAdmin(state) ? " ✅" : " ⚠️"}`,
      `- 主动消息：${state.allowProactive ? "开启 ✅" : "关闭 ⚠️"}`,
      `- 接收消息范围：${recvScopeText(state.recvScope)}${state.recvScope === "all" ? " ✅" : " ⚠️"}`,
      `- 违禁词：${cfg.banWords.enabled ? "开启" : "关闭"}（${Object.keys(cfg.banWords.words).length} 个）`,
    ]
    if (state.error) lines.push("", `> 状态查询失败：${shortText(state.error)}`)
    if (!botIsAdmin(state))
      lines.push("", "> ⚠️ 机器人不是管理员，禁言/撤回等功能不可用。请群主在群设置中将机器人设为管理员。")
    if (state.recvScope !== "all")
      lines.push(
        "",
        "> ⚠️ 未开启「获取群内全部消息」，违禁词无法检测普通群消息。请群主点击机器人头像 → 设置 → 获取群消息范围 → 全部消息。",
      )
    if (!state.allowProactive)
      lines.push("", "> ⚠️ 未开启「主动发言」，主动消息可能发送失败；建议开启。")
    return replyMarkdown(e, lines.join("\n"))
  }

  async groupState() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    const state = await getBotState(e, { refresh: true })
    const cfg = await getConfig(e)
    const lines = [
      "# 群管状态",
      `- 群：${sanitizeName(e.group_name || e.group?.name || rawGroupId(e))}`,
      `- 机器人：${sanitizeName(e.bot?.nickname || e.bot?.info?.username || e.self_id)}`,
      `- 身份：${roleText(state.role)}`,
      `- 主动消息：${state.allowProactive ? "开启" : "关闭"}`,
      `- 接收消息范围：${recvScopeText(state.recvScope)}`,
      `- 入群申请通知：${cfg.joinRequest.notify ? "开启" : "关闭"}`,
      `- 入群申请处理权限：${cfg.joinRequest.adminOnly ? "仅管理员" : "所有人"}`,
      `- 入群申请自动同意：${cfg.joinRequest.autoApprove ? "开启" : "关闭"}`,
      `- 关键词自动同意：${cfg.joinRequest.keywords.length} 个`,
      `- 关键词未命中自动拒绝：${cfg.joinRequest.rejectOnMiss ? "开启" : "关闭"}`,
      `- 进群欢迎：${cfg.welcome.enabled ? "开启" : "关闭"}`,
      `- 退群欢送：${cfg.leave.enabled ? "开启" : "关闭"}`,
      `- 违禁词：${cfg.banWords.enabled ? "开启" : "关闭"}（${Object.keys(cfg.banWords.words).length} 个）`,
    ]
    if (state.error) lines.push("", `> 状态查询失败：${shortText(state.error)}`)
    if (!botIsAdmin(state)) lines.push("", "> ⚠️ 机器人不是管理员，禁言/撤回等功能不可用。")
    if (state.recvScope !== "all")
      lines.push("", "> ⚠️ 未开启「获取群内全部消息」，违禁词无法检测普通群消息。")
    if (!state.allowProactive) lines.push("", "> ⚠️ 未开启「主动发言」，主动消息可能发送失败。")
    return replyMarkdown(e, lines.join("\n"))
  }

  async reload() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const key = cacheKey(e)
    configCache.delete(key)
    memberCache.delete(key)
    stateCache.delete(key)
    matcherCache.delete(key)
    return replyMarkdown(
      e,
      "✅ 已清空本群配置、昵称和机器人状态缓存；配置变更通常会自动重载，此命令用于手动强制刷新。",
    )
  }

  async mute() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const targets = atIds(e)
    let body = String(e.msg || "")
      .replace(/^[/#]?禁言\s*/, "")
      .trim()
    let target = targets[0] || ""
    let durationText = body
    if (!target) {
      const parts = body.split(/\s+/)
      if (parts.length < 2)
        return replyMarkdown(
          e,
          "用法：`/禁言 @成员 1天2小时3分钟4秒`、`@成员 禁言 <时长>`、`禁言@成员 <时长>` 或 `/禁言 <openid> <时长>`。",
        )
      target = parts.shift().replace(/^@/, "")
      durationText = parts.join(" ")
    }
    if (!durationText)
      return replyMarkdown(
        e,
        "请提供禁言时长，例如 `1天2小时3分钟4秒`、`2小时五天8秒十二分钟`；`0` 表示解除禁言。",
      )
    const parsed = parseDuration(durationText)
    if (parsed.error) return replyMarkdown(e, `❌ ${parsed.error}`)
    const seconds = parsed.seconds
    if (rawId(target) === rawId(e.self_id)) return replyMarkdown(e, "不能禁言机器人自己。")
    if (rawId(target) === rawId(e.user_id)) return replyMarkdown(e, "不能禁言自己。")
    const role = await targetRole(e, target)
    if (role === "bot") return replyMarkdown(e, "不能禁言机器人。")
    if (role === "owner") return replyMarkdown(e, "不能禁言群主。")
    if (role === "admin") return replyMarkdown(e, "不能禁言管理员。")
    if (!(await requireBotAdmin(e))) return
    try {
      await muteMember(e, target, seconds)
      if (seconds > 0)
        return replyMarkdown(e, `✅ 已禁言 ${mention(target)} ${formatDuration(seconds)}。`)
      return replyMarkdown(e, `✅ 已解除 ${mention(target)} 的禁言。`)
    } catch (err) {
      return replyMarkdown(e, `❌ 禁言失败：${errorMessage(err)}\n${errorHint(err)}`)
    }
  }

  async unmute() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const targets = atIds(e)
    const body = String(e.msg || "")
      .replace(/^[/#]?(?:解禁|解决)\s*/, "")
      .trim()
    const target = targets[0] || body.split(/\s+/)[0].replace(/^@/, "")
    if (!target)
      return replyMarkdown(
        e,
        "用法：`/解禁 @成员`、`@成员 解禁`、`解禁@成员` 或 `/解禁 <openid>`（兼容「解决」）。",
      )
    if (rawId(target) === rawId(e.self_id)) return replyMarkdown(e, "不能解除机器人的禁言。")
    if (!(await requireBotAdmin(e))) return
    try {
      await muteMember(e, target, 0)
      return replyMarkdown(e, `✅ 已解除 ${mention(target)} 的禁言。`)
    } catch (err) {
      return replyMarkdown(e, `❌ 解除禁言失败：${errorMessage(err)}\n${errorHint(err)}`)
    }
  }

  async recall() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const arg = String(e.msg || "")
      .replace(/^[/#]?撤回\s*/, "")
      .trim()
    let quoted = null
    let messageId = arg || e.reply_id || ""
    if (!arg) {
      try {
        quoted = await e.getReply?.()
      } catch {}
      if (quoted?.message_id) messageId = quoted.message_id
    }
    if (!messageId) return replyMarkdown(e, "请引用要撤回的消息，或发送 `/撤回 <消息ID>`。")
    if (String(messageId).startsWith("REFIDX")) {
      if (!quoted) {
        try {
          quoted = await e.getReply?.()
        } catch {}
      }
      if (quoted?.message_id) messageId = quoted.message_id
    }
    if (String(messageId).startsWith("REFIDX"))
      return replyMarkdown(e, "该消息未缓存真实 ID，无法撤回。")
    try {
      await recallMessage(e, messageId)
      return replyMarkdown(e, `✅ 已撤回消息 \`${messageId}\`。`)
    } catch (err) {
      return replyMarkdown(e, `❌ 撤回失败：${errorMessage(err)}\n${errorHint(err)}`)
    }
  }

  async joinHelp() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    const cfg = await getConfig(e)
    const state = await getBotState(e)
    const jr = cfg.joinRequest
    const lines = [
      "# 新人进群帮助",
      "",
      `- 入群申请通知：${jr.notify ? "开启 🟢" : "关闭 🔴"}`,
      `- 处理权限：${jr.adminOnly ? "仅管理员" : "所有人"}`,
      `- 自动同意：${jr.autoApprove ? "开启" : "关闭"}`,
      `- 关键词自动同意：${jr.keywords.length} 个`,
      `- 关键词未命中自动拒绝：${jr.rejectOnMiss ? "开启" : "关闭"}`,
      `- 进群欢迎：${cfg.welcome.enabled ? "开启" : "关闭"}`,
      `- 退群欢送：${cfg.leave.enabled ? "开启" : "关闭"}`,
      "",
      "## 命令",
      "- `/开启入群申请通知` / `/关闭入群申请通知`",
      "- `/开启入群申请处理权限` / `/关闭入群申请处理权限`",
      "- `/开启入群申请自动同意` / `/关闭入群申请自动同意`",
      "- `/入群申请列表` — 查看待审批的入群申请",
      "- `/处理入群申请 <openid> <同意|拒绝|拉黑拒绝> [理由]` — 自动查找该用户最新的申请 ID",
      "- `/设置入群申请关键词自动同意 <关键词>`",
      "- `/清空入群申请关键词自动同意`",
      "- `/开启入群申请关键词未命中自动拒绝` / `/关闭入群申请关键词未命中自动拒绝`",
      "- `/开启进群欢迎` / `/关闭进群欢迎`",
      "- `/设置进群欢迎 <内容>`（占位符：{member} {nickname} {group} {bot}）",
      "- `/查看进群欢迎`",
      "- `/开启退群欢送` / `/关闭退群欢送`",
      "- `/设置退群欢送 <内容>`",
      "- `/查看退群欢送`",
      "",
      "> 入群申请通知和按钮需要机器人是管理员，并订阅群成员事件。",
    ]
    if (!botIsAdmin(state)) lines.push("", "> ⚠️ 机器人不是管理员，入群申请审批可能失败。")
    return replyMarkdown(e, lines.join("\n"))
  }

  async toggleJoin() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const match = String(e.msg || "").match(
      /^[/#]?(开启|关闭)入群申请(通知|处理权限|自动同意|关键词未命中自动拒绝)$/,
    )
    if (!match) return false
    const [, action, key] = match
    const map = {
      通知: ["notify", "入群申请通知"],
      处理权限: ["adminOnly", "入群申请处理权限"],
      自动同意: ["autoApprove", "入群申请自动同意"],
      关键词未命中自动拒绝: ["rejectOnMiss", "入群申请关键词未命中自动拒绝"],
    }
    const [field, label] = map[key] || []
    if (!field) return false
    const cfg = await getConfig(e)
    cfg.joinRequest[field] = action === "开启"
    await saveConfig(e, cfg)
    const reverse = action === "开启" ? "关闭" : "开启"
    let detail = ""
    if (field === "adminOnly")
      detail = action === "开启" ? "仅群管理员可处理入群申请" : "所有人可处理入群申请"
    return replyMarkdown(
      e,
      `✅ 已${action}${label}${detail ? `：${detail}` : ""}。\n> 如需${reverse}，请发送 \`/${reverse}入群申请${key}\`。`,
    )
  }

  async setJoinKeyword() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const raw = String(e.msg || "")
      .replace(/^[/#]?设置入群申请关键词自动同意\s*/, "")
      .trim()
    const keyword = raw.replace(/^<(.*)>$/, "$1").trim()
    if (!keyword) return replyMarkdown(e, "关键词不能为空。用法：`/设置入群申请关键词自动同意 橡木蛋糕`。")
    if (keyword.length > 100) return replyMarkdown(e, "关键词最多 100 个字符。")
    const cfg = await getConfig(e)
    if (cfg.joinRequest.keywords.includes(keyword))
      return replyMarkdown(e, `关键词「${shortText(keyword, 60)}」已存在。`)
    if (cfg.joinRequest.keywords.length >= MAX_KEYWORDS)
      return replyMarkdown(e, `关键词最多 ${MAX_KEYWORDS} 个。`)
    cfg.joinRequest.keywords.push(keyword)
    await saveConfig(e, cfg)
    return replyMarkdown(
      e,
      `✅ 已添加入群申请关键词：${shortText(keyword, 60)}（当前 ${cfg.joinRequest.keywords.length} 个）。`,
    )
  }

  async clearJoinKeywords() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const cfg = await getConfig(e)
    cfg.joinRequest.keywords = []
    await saveConfig(e, cfg)
    return replyMarkdown(e, "✅ 已清空入群申请关键词。")
  }

  async toggleWelcome() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const match = String(e.msg || "").match(/^[/#]?(开启|关闭)(进群欢迎|退群欢送)$/)
    if (!match) return false
    const field = match[2] === "进群欢迎" ? "welcome" : "leave"
    const cfg = await getConfig(e)
    cfg[field].enabled = match[1] === "开启"
    await saveConfig(e, cfg)
    return replyMarkdown(e, `✅ 已${match[1]}${match[2]}。`)
  }

  async setWelcome() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const content = String(e.msg || "")
      .replace(/^[/#]?设置进群欢迎\s*/, "")
      .trim()
    if (!content)
      return replyMarkdown(e, "用法：`/设置进群欢迎 <内容>`；占位符：{member} {nickname} {group} {bot}。")
    if (content.length > MAX_TEMPLATE_LENGTH)
      return replyMarkdown(e, `进群欢迎内容最多 ${MAX_TEMPLATE_LENGTH} 个字符。`)
    const cfg = await getConfig(e)
    cfg.welcome.content = content
    await saveConfig(e, cfg)
    return replyMarkdown(e, "✅ 已设置进群欢迎内容。")
  }

  async setLeave() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const content = String(e.msg || "")
      .replace(/^[/#]?设置退群欢送\s*/, "")
      .trim()
    if (!content)
      return replyMarkdown(e, "用法：`/设置退群欢送 <内容>`；占位符：{member} {nickname} {group} {bot}。")
    if (content.length > MAX_TEMPLATE_LENGTH)
      return replyMarkdown(e, `退群欢送内容最多 ${MAX_TEMPLATE_LENGTH} 个字符。`)
    const cfg = await getConfig(e)
    cfg.leave.content = content
    await saveConfig(e, cfg)
    return replyMarkdown(e, "✅ 已设置退群欢送内容。")
  }

  async viewWelcome() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const cfg = await getConfig(e)
    return replyMarkdown(
      e,
      `# 进群欢迎（${cfg.welcome.enabled ? "开启" : "关闭"}）\n\n${cfg.welcome.content || "（空）"}`,
    )
  }

  async viewLeave() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const cfg = await getConfig(e)
    return replyMarkdown(
      e,
      `# 退群欢送（${cfg.leave.enabled ? "开启" : "关闭"}）\n\n${cfg.leave.content || "（空）"}`,
    )
  }

  async banHelp() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    const cfg = await getConfig(e)
    const state = await getBotState(e)
    const count = Object.keys(cfg.banWords.words).length
    const lines = [
      "# 违禁词帮助",
      "",
      `- 违禁词开关：${cfg.banWords.enabled ? "开启 🟢" : "关闭 🔴"}`,
      `- 当前违禁词：${count} 个`,
      "",
      "## 命令",
      "- `/添加违禁词 <词>` — 添加违禁词（默认仅撤回）",
      "- `/设置禁言 <词> <时长>` — 设置禁言时长（`0` 关闭）",
      "- `/设置撤回 <词> 开启|关闭`",
      "- `/违禁词列表` — 显示带声调拼音（非中文词条隐藏）",
      "- `/删除违禁词 <词>`",
      "- `/ID删除违禁词 <序号>`",
      "- `/清空违禁词`",
      "- `/开启违禁词` / `/关闭违禁词`",
      "",
      "> 违禁词支持普通关键词和正则：`/关键词/` 或 `re:关键词`。正则请谨慎使用。",
      "> 需要机器人是管理员，并开启「获取群内全部消息」。",
    ]
    if (!botIsAdmin(state)) lines.push("", "> ⚠️ 机器人不是管理员，撤回/禁言可能失败。")
    if (state.recvScope !== "all")
      lines.push("", "> ⚠️ 未开启「获取群内全部消息」，违禁词无法检测普通群消息。")
    if (!state.allowProactive)
      lines.push("", "> ⚠️ 未开启「主动发言」，主动消息可能发送失败（违禁词提示会优先使用被动回复）。")
    return replyMarkdown(e, lines.join("\n"))
  }

  async toggleBan() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const match = String(e.msg || "").match(/^[/#]?(开启|关闭)违禁词$/)
    if (!match) return false
    const cfg = await getConfig(e)
    cfg.banWords.enabled = match[1] === "开启"
    await saveConfig(e, cfg)
    return replyMarkdown(e, `✅ 已${match[1]}违禁词功能。`)
  }

  async addBanWord() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const raw = String(e.msg || "")
      .replace(/^[/#]?添加违禁词\s*/, "")
      .trim()
    const word = raw.replace(/^<(.*)>$/, "$1").trim()
    if (!word) return replyMarkdown(e, "违禁词不能为空。用法：`/添加违禁词 小笨蛋`。")
    if (RESERVED_KEYS.has(word)) return replyMarkdown(e, "该违禁词不可用。")
    if (word.length > MAX_BAN_WORD_LENGTH)
      return replyMarkdown(e, `违禁词最多 ${MAX_BAN_WORD_LENGTH} 个字符。`)
    const compiled = compileBanWord(word)
    if (compiled.error) return replyMarkdown(e, `❌ ${compiled.error}`)
    const cfg = await getConfig(e)
    if (hasBanWord(cfg, word))
      return replyMarkdown(e, `违禁词「${shortText(word, 60)}」已存在。`)
    if (Object.keys(cfg.banWords.words).length >= MAX_BAN_WORDS)
      return replyMarkdown(e, `违禁词最多 ${MAX_BAN_WORDS} 个。`)
    cfg.banWords.words[word] = {
      recall: true,
      mute: 0,
      owner: rawId(e.user_id),
      nick: sanitizeName(e.sender?.nickname || e.raw?.author?.username || ""),
      createdAt: Date.now(),
    }
    await saveConfig(e, cfg)
    const lines = [
      `✅ 已添加违禁词：${shortText(word, 60)}`,
      "> 默认仅撤回；如需禁言，请使用 `/设置禁言 <词> <时长>`。",
    ]
    const state = await getBotState(e)
    if (!botIsAdmin(state)) lines.push("", "> ⚠️ 机器人不是管理员，撤回/禁言可能失败。")
    if (state.recvScope !== "all")
      lines.push("", "> ⚠️ 未开启「获取群内全部消息」，普通群消息中的违禁词可能检测不到。")
    return replyMarkdown(e, lines.join("\n"))
  }

  async deleteBanWord() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const raw = String(e.msg || "")
      .replace(/^[/#]?删除违禁词\s*/, "")
      .trim()
    const word = raw.replace(/^<(.*)>$/, "$1").trim()
    if (!word) return replyMarkdown(e, "用法：`/删除违禁词 <词>`。")
    const cfg = await getConfig(e)
    if (!hasBanWord(cfg, word))
      return replyMarkdown(e, `当前违禁词不存在：${shortText(word, 60)}`)
    delete cfg.banWords.words[word]
    await saveConfig(e, cfg)
    return replyMarkdown(e, `✅ 已删除违禁词：${shortText(word, 60)}`)
  }

  async deleteBanWordById() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const match = String(e.msg || "").match(/^[/#]?(?:ID|id|Id)删除违禁词\s*(\d+)$/)
    if (!match) return replyMarkdown(e, "用法：`/ID删除违禁词 <序号>`。")
    const id = Number(match[1])
    const cfg = await getConfig(e)
    const keys = Object.keys(cfg.banWords.words)
    if (!Number.isInteger(id) || id < 1 || id > keys.length)
      return replyMarkdown(e, `序号超出范围（当前 ${keys.length} 个）。`)
    const word = keys[id - 1]
    delete cfg.banWords.words[word]
    await saveConfig(e, cfg)
    return replyMarkdown(
      e,
      `✅ 已删除第 ${id} 个违禁词（剩余 ${keys.length - 1} 个，序号已变化）。`,
    )
  }

  async listBanWords() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const cfg = await getConfig(e)
    const entries = Object.entries(cfg.banWords.words)
    if (!entries.length) return replyMarkdown(e, "当前没有违禁词。")
    const pinyinFn = await getPinyin()
    const lines = [
      `# 违禁词列表（${entries.length}）`,
      pinyinFn
        ? "> 为防止在群内公开违禁词，列表优先显示带声调拼音，非中文词条隐藏；完整内容可在 WebUI 数据页查看 config.json。使用 `/ID删除违禁词 <序号>` 删除，删除后序号会变化。"
        : "> 为防止在群内公开违禁词，列表已隐藏词条（未检测到 pinyin-pro，无法转换为带声调拼音）；完整内容可在 WebUI 数据页查看 config.json。使用 `/ID删除违禁词 <序号>` 删除，删除后序号会变化。",
      "",
    ]
    const max = 20
    for (let i = 0; i < Math.min(entries.length, max); i++) {
      const [word, entry] = entries[i]
      const flags = [
        `撤回：${entry.recall !== false ? "开启" : "关闭"}`,
        `禁言：${entry.mute > 0 ? formatDuration(entry.mute) : "关闭"}`,
      ]
      const owner = entry.owner ? mention(entry.owner) : ""
      const nick = sanitizeName(entry.nick)
      const isRegex = /^\/.*\/[a-z]*$/i.test(word) || /^re:/i.test(word)
      const shown = await toPinyin(word, pinyinFn)
      lines.push(`${i + 1}. ${isRegex ? "正则 " : ""}${shortText(shown, 120)}`)
      lines.push(
        `   - ${flags.join("；")}${owner ? `；添加者：${owner}${nick ? `(${nick})` : ""}` : ""}`,
      )
    }
    if (entries.length > max) lines.push("", `> 仅显示前 ${max} 个，共 ${entries.length} 个。`)
    return replyMarkdown(e, lines.join("\n"))
  }

  async clearBanWords() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const cfg = await getConfig(e)
    cfg.banWords.words = {}
    await saveConfig(e, cfg)
    return replyMarkdown(e, "✅ 已清空所有违禁词。")
  }

  async setBanMute() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const body = String(e.msg || "")
      .replace(/^[/#]?设置禁言\s*/, "")
      .trim()
    const index = body.lastIndexOf(" ")
    if (index <= 0) return replyMarkdown(e, "用法：`/设置禁言 <违禁词> <时长>`。")
    const word = body.slice(0, index).trim()
    const durationText = body.slice(index + 1).trim()
    const cfg = await getConfig(e)
    if (!hasBanWord(cfg, word))
      return replyMarkdown(e, `当前违禁词不存在：${shortText(word, 60)}`)
    const parsed = parseDuration(durationText)
    if (parsed.error) return replyMarkdown(e, `❌ ${parsed.error}`)
    cfg.banWords.words[word].mute = parsed.seconds
    await saveConfig(e, cfg)
    return replyMarkdown(
      e,
      parsed.seconds > 0
        ? `✅ 已设置违禁词「${shortText(word, 60)}」禁言 ${formatDuration(parsed.seconds)}。`
        : `✅ 已关闭违禁词「${shortText(word, 60)}」的禁言。`,
    )
  }

  async setBanRecall() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const body = String(e.msg || "")
      .replace(/^[/#]?设置撤回\s*/, "")
      .trim()
    const index = body.lastIndexOf(" ")
    if (index <= 0) return replyMarkdown(e, "用法：`/设置撤回 <违禁词> 开启|关闭`。")
    const word = body.slice(0, index).trim()
    const action = body.slice(index + 1).trim()
    if (!["开启", "关闭"].includes(action))
      return replyMarkdown(e, "撤回状态只能是「开启」或「关闭」。")
    const cfg = await getConfig(e)
    if (!hasBanWord(cfg, word))
      return replyMarkdown(e, `当前违禁词不存在：${shortText(word, 60)}`)
    cfg.banWords.words[word].recall = action === "开启"
    await saveConfig(e, cfg)
    return replyMarkdown(e, `✅ 已设置违禁词「${shortText(word, 60)}」撤回：${action}。`)
  }

  async joinList() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (!(await requireAdmin(e))) return
    const sdk = e.bot?.sdk
    if (!sdk?.groupService?.getJoinRequests)
      return replyMarkdown(e, "❌ 当前适配器不支持查询入群申请。")
    try {
      const res = await sdk.groupService.getJoinRequests(rawGroupId(e), { limit: 20 })
      const list = res?.list || []
      if (!list.length) return replyMarkdown(e, "当前没有待审批的入群申请。")
      const lines = [`# 待审批入群申请（${list.length}）`, ""]
      const shown = list.slice(0, 10)
      for (let i = 0; i < shown.length; i++) {
        const item = shown[i]
        const nickname = sanitizeName(item.username || item.member_openid || "未知")
        const openid = rawId(item.member_openid || "")
        const verify = describeVerify(item.verify_info)
        lines.push(`${i + 1}. **${nickname}**（\`${openid}\`）`)
        if (item.apply_at) lines.push(`   - 申请时间：${shortText(item.apply_at, 40)}`)
        if (verify) lines.push(`   - 验证信息：${shortText(verify.replace(/\n/g, " "), 120)}`)
        lines.push(`   - 同意：\`/处理入群申请 ${openid} 同意\``)
        lines.push(`   - 拒绝：\`/处理入群申请 ${openid} 拒绝 理由\``)
        lines.push("")
      }
      if (list.length > shown.length) lines.push(`> 仅显示前 ${shown.length} 条，共 ${list.length} 条。`)
      return replyMarkdown(e, lines.join("\n"))
    } catch (err) {
      return replyMarkdown(e, `❌ 查询入群申请失败：${errorMessage(err)}\n${errorHint(err)}`)
    }
  }

  async joinAction() {
    const e = this.e
    if (!isQQBot(e) || !isGroupChat(e)) return false
    if (e.sender?.bot || e.raw?.author?.bot) return false
    const cfg = await getConfig(e)
    if (cfg.joinRequest.adminOnly && !isGroupAdmin(e)) {
      await replyMarkdown(e, "仅群管理员可处理入群申请。")
      return
    }
    const body = String(e.msg || "")
      .replace(/^[/#]?处理入群申请\s*/, "")
      .trim()
    const shortMatch = body.match(/^(\S+)\s+(同意|拒绝|拉黑拒绝)(?:\s+([\s\S]+))?$/)
    const longMatch = body.match(/^(\S+)\s+(\S+)\s+(同意|拒绝|拉黑拒绝)(?:\s+([\s\S]+))?$/)
    let userIdRaw = ""
    let requestId = ""
    let actionText = ""
    let reasonRaw = ""
    if (shortMatch) {
      userIdRaw = shortMatch[1]
      actionText = shortMatch[2]
      reasonRaw = shortMatch[3] || ""
    } else if (longMatch) {
      userIdRaw = longMatch[1]
      requestId = longMatch[2]
      actionText = longMatch[3]
      reasonRaw = longMatch[4] || ""
    } else {
      return replyMarkdown(
        e,
        "用法：`/处理入群申请 <用户openid> <同意|拒绝|拉黑拒绝> [理由]`（也兼容 `<openid> <申请ID> <操作> [理由]`）。",
      )
    }
    const userId = rawId(userIdRaw)
    if (!requestId) {
      try {
        const found = await findLatestJoinRequest(e, userId)
        if (!found)
          return replyMarkdown(e, `没有找到用户 \`${userId}\` 的待审批入群申请。`)
        requestId = found.join_request_id || ""
        if (!requestId)
          return replyMarkdown(e, "找到入群申请，但缺少申请 ID，请使用旧写法指定申请 ID。")
      } catch (err) {
        return replyMarkdown(
          e,
          `❌ 查询入群申请失败：${errorMessage(err)}\n${errorHint(err)}`,
        )
      }
    }
    const action = actionText === "同意" ? "approve" : actionText === "拒绝" ? "decline" : "blacklist"
    const reason = shortText(
      reasonRaw?.trim() ||
        (action === "approve" ? "" : action === "decline" ? "管理员拒绝" : "管理员拒绝并拉黑"),
      200,
    )
    const result = await doJoinApproval(e, { userId, requestId, action, reason })
    if (!result.ok)
      return replyMarkdown(e, `❌ 处理入群申请失败：${shortText(result.error, 200)}\n${errorHint({ message: result.error })}`)
    const nickname = (await lookupNickname(e, userId)) || userId
    const label = action === "approve" ? "已同意" : action === "decline" ? "已拒绝" : "已拒绝并拉黑"
    return replyMarkdown(
      e,
      `✅ ${label} **${sanitizeName(nickname)}** 的入群申请。${reason ? `\n> 理由：${shortText(reason, 120)}` : ""}`,
    )
  }
}

// ---------------------------------------------------------------------------
// 事件注册（支持热更新：先移除上一次注册的监听）
// ---------------------------------------------------------------------------

const handlers = {
  "message.group.normal": onGroupMessage,
  "notice.group.increase": onMemberJoin,
  "notice.group.decrease": onMemberLeave,
  "notice.group.join_request": onJoinRequest,
  "notice.group.bot.increase": onBotJoin,
  "notice.group.bot.decrease": onBotLeave,
  "notice.group.bot_proactive_msg_change": onBotStateChange,
  "notice.group.bot_recv_scope_change": onBotStateChange,
  "notice.group.bot_permission_change": onBotStateChange,
  "notice.group.member_role_change": onBotStateChange,
}

watchConfigRoot()

if (typeof globalThis.Bot?.on === "function") {
  const BotRef = globalThis.Bot
  const registryKey = Symbol.for("qqbot.group-admin.listeners")
  const registry = (globalThis[registryKey] ||= new Map())
  for (const [event, handler] of Object.entries(handlers)) {
    const wrapped = (...args) => {
      try {
        return Promise.resolve(handler(...args)).catch(err =>
          logger.error(`[群管] ${event} 处理错误：${errText(err)}`),
        )
      } catch (err) {
        logger.error(`[群管] ${event} 处理错误：${errText(err)}`)
      }
    }
    const old = registry.get(event)
    if (old && typeof BotRef.removeListener === "function") BotRef.removeListener(event, old)
    BotRef.on(event, wrapped)
    registry.set(event, wrapped)
  }
}

// ---------------------------------------------------------------------------
// at 解析
// ---------------------------------------------------------------------------

function atIds(e) {
  const list = []
  for (const item of e.message || []) {
    if (item?.type !== "at") continue
    const id = rawId(item.qq ?? item.user_id ?? "")
    if (!id || id === "all" || id === rawId(e.self_id)) continue
    if (String(item.qq ?? "").startsWith("qg_")) continue
    list.push(id)
  }
  return list
}
