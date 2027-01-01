/**
 * QQBot 插件市场共享校验逻辑。
 *
 * 仅用于校验市场目录和插件文件格式；不会执行插件代码。
 * 供 PR 校验脚本、WebUI 发布助手和本地构建脚本复用。
 */
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import { execFileSync } from "node:child_process"

export const MAX_PLUGIN_BYTES = 2 * 1024 * 1024
export const MARKET_PLUGIN_PREFIX = "market/plugins/"
export const MARKET_CATALOG_FILE = "market/catalog.json"

const SOURCE_VALUES = new Set(["official", "builtin", "published", "remote"])

export const sha256 = value => crypto.createHash("sha256").update(String(value ?? "")).digest("hex")

export function cleanText(value, max = 500) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, max)
}

export function safePluginFilename(value) {
  const base = path.basename(String(value || "plugin.js").replace(/\\/g, "/"))
  let name = base.replace(/[^\p{L}\p{N}._-]/gu, "_").replace(/^\.+/, "").slice(0, 100)
  if (!name) name = "plugin"
  if (/\.js$/i.test(name)) name = name.replace(/\.js$/i, ".js")
  else name += ".js"
  return name
}

export function safeId(value) {
  const text = String(value || "")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return text || "plugin"
}

export function normalizeTags(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,，\s]+/)
  return [...new Set(list.map(item => cleanText(item, 24)).filter(Boolean))].slice(0, 12)
}

export function normalizeEntry(raw = {}) {
  const filename = safePluginFilename(raw.filename || `${raw.id || "plugin"}.js`)
  const id = safeId(raw.id || filename.replace(/\.js$/i, ""))
  const source = SOURCE_VALUES.has(raw.source) ? raw.source : "official"
  const file = String(raw.file || `${MARKET_PLUGIN_PREFIX}${filename}`)
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
  return {
    id,
    name: cleanText(raw.name || filename.replace(/\.js$/i, ""), 80),
    description: cleanText(raw.description || "", 500),
    author: cleanText(raw.author || "匿名", 60),
    version: cleanText(raw.version || "1.0.0", 30),
    tags: normalizeTags(raw.tags),
    filename,
    file,
    homepage: cleanText(raw.homepage || "", 300),
    size: Number(raw.size) || 0,
    sha256: String(raw.sha256 || "").toLowerCase(),
    source,
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

export function extractPluginMeta(content, fallbackName = "") {
  const source = String(content || "")
  const superMatch = source.match(/super\s*\(\s*\{([\s\S]{0,5000}?)\}\s*\)/)
  const block = superMatch?.[1] || source.slice(0, 8000)
  const pick = key => {
    const match = block.match(new RegExp(`\\b${key}\\s*:\\s*(["'\`])([\\s\\S]*?)\\1`))
    return match?.[2]?.trim() || ""
  }
  const tagsMatch = block.match(/\btags\s*:\s*\[([\s\S]*?)\]/)
  const tags = tagsMatch
    ? normalizeTags([...tagsMatch[1].matchAll(/(["'`])([\s\S]*?)\1/g)].map(match => match[2]))
    : []
  return {
    name: pick("name") || fallbackName,
    dsc: pick("dsc") || pick("description") || "",
    version: pick("version") || "",
    author: pick("author") || "",
    tags,
  }
}

/** 校验单个插件文件（只做格式/语法检查，不执行代码） */
export async function validatePluginFile({ filename, content }) {
  const errors = []
  const warnings = []
  const text = String(content ?? "")
  const safe = safePluginFilename(filename)
  if (!filename || safe !== filename) errors.push(`文件名必须是安全的 .js 文件名（建议 ${safe}）`)
  if (!text.trim()) errors.push("插件代码为空")
  if (text.includes("\u0000")) errors.push("插件代码包含二进制内容")
  if (Buffer.byteLength(text) > MAX_PLUGIN_BYTES) errors.push("插件代码超过 2MB")
  if (!/export\s+class\s+\w+\s+extends\s+plugin\b/.test(text))
    errors.push("未检测到 `export class ... extends plugin`")
  const meta = extractPluginMeta(text, "")
  if (!meta.name) errors.push("未检测到 `super({ name: ... })`")
  if (!meta.dsc) errors.push("未检测到 `super({ dsc: ... })`")

  if (text.trim()) {
    const tmp = path.join(
      os.tmpdir(),
      `qqbot-market-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`,
    )
    try {
      await fs.writeFile(tmp, text, "utf8")
      execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe", timeout: 10000 })
    } catch (err) {
      const detail = String(err.stderr || err.stdout || err.message || err)
        .replaceAll(tmp, "<plugin>")
        .trim()
        .split("\n")
        .slice(0, 4)
        .join(" ")
      errors.push(`语法检查失败：${detail}`)
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => {})
    }
  }

  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) errors.push("检测到私钥内容")
  if (/\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/.test(text))
    errors.push("检测到 GitHub Token")
  if (/\b(?:sk-[A-Za-z0-9]{20,})\b/.test(text)) warnings.push("检测到疑似 API Key")
  if (/\b(?:AppSecret|app_secret)\s*[:=]\s*["'][A-Za-z0-9]{16,}["']/i.test(text))
    warnings.push("检测到疑似 AppSecret，请确认不是真实密钥")

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    meta,
    size: Buffer.byteLength(text),
    sha256: sha256(text),
  }
}

export async function validateCatalogEntry(entry, { files }) {
  const errors = []
  const warnings = []
  const label = entry?.id || entry?.filename || "未知插件"
  const add = (message, list = errors) => list.push(`[${label}] ${message}`)

  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return { errors: ["catalog.json 中的插件条目必须是对象"], warnings, meta: null }
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{1,59}$/u.test(String(entry.id || "")))
    add("id 必须是 2-60 字符标识（字母/数字/._-，不能以 . 或 - 开头）")
  if (!entry.name) add("缺少 name")
  if (String(entry.name || "").length > 80) add("name 不能超过 80 字符")
  if (!entry.description) add("缺少 description")
  if (String(entry.description || "").length > 500) add("description 不能超过 500 字符")
  if (!entry.author) add("缺少 author")
  if (String(entry.author || "").length > 60) add("author 不能超过 60 字符")
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(String(entry.version || "")))
    add("version 必须类似 1.0.0")
  const tags = Array.isArray(entry.tags) ? entry.tags : []
  if (!tags.length) add("至少需要 1 个 tag")
  if (tags.length > 12) add("tag 最多 12 个")
  if (tags.some(tag => !String(tag || "").trim() || String(tag).length > 24)) add("tag 必须是非空字符串且不超过 24 字符")
  if (!entry.filename || safePluginFilename(entry.filename) !== entry.filename)
    add("filename 必须是安全的 .js 文件名")
  if (entry.file !== `${MARKET_PLUGIN_PREFIX}${entry.filename}`)
    add(`file 必须是 market/plugins/${entry.filename}`)
  if (entry.source !== "official") add('source 必须是 "official"')
  if (!Number.isInteger(entry.size) || entry.size <= 0) add("size 必须是正整数")
  if (!/^[0-9a-f]{64}$/i.test(String(entry.sha256 || ""))) add("sha256 必须是 64 位十六进制")
  if (!Number.isFinite(entry.createdAt) || entry.createdAt <= 0) add("createdAt 必须是时间戳")
  if (!Number.isFinite(entry.updatedAt) || entry.updatedAt <= 0) add("updatedAt 必须是时间戳")
  if (Number(entry.updatedAt) && Number(entry.createdAt) && Number(entry.updatedAt) < Number(entry.createdAt))
    add("updatedAt 不能早于 createdAt")
  if (entry.homepage && String(entry.homepage).length > 300) add("homepage 不能超过 300 字符")

  const content = files[entry.file]
  if (content == null) {
    add("file 指向的插件文件不存在")
    return { errors, warnings, meta: null }
  }
  const result = await validatePluginFile({ filename: entry.filename, content })
  for (const error of result.errors) add(error)
  for (const warning of result.warnings) add(warning, warnings)
  if (result.meta?.name && entry.name && result.meta.name !== entry.name)
    add(`name 与插件 super({ name }) 不一致（插件内为 ${result.meta.name}）`)
  if (entry.size !== result.size) add(`size 与插件文件不一致（应为 ${result.size}）`)
  if (String(entry.sha256 || "").toLowerCase() !== result.sha256)
    add(`sha256 与插件文件不一致（应为 ${result.sha256}）`)

  return { errors, warnings, meta: result.meta }
}

/**
 * 校验整个市场状态。
 * files: { "market/catalog.json": "...", "market/plugins/foo.js": "..." }
 * changedPaths: [{ path, status, previousPath }] 或字符串数组
 * isPr: 是否按 PR 规则要求至少新增/修改一个插件
 */
export async function validateMarketState({ files = {}, changedPaths = [], isPr = false } = {}) {
  const errors = []
  const warnings = []
  const normalizedChanges = changedPaths.map(item =>
    typeof item === "string" ? { path: item, status: "modified" } : { ...item },
  )
  if (normalizedChanges.length > 50) errors.push("PR 变更文件过多（最多 50 个）")
  const pluginFiles = Object.keys(files)
    .filter(file => file.startsWith(MARKET_PLUGIN_PREFIX) && file.endsWith(".js"))
    .sort()

  for (const change of normalizedChanges) {
    const file = String(change.path || "").replace(/\\/g, "/")
    if (!file.startsWith("market/")) {
      errors.push(`PR 只允许修改 market/ 下的文件：${file}`)
      continue
    }
    if (file !== MARKET_CATALOG_FILE && !/^market\/plugins\/[^/]+\.js$/.test(file))
      errors.push(`PR 只允许修改 market/catalog.json 和 market/plugins/*.js：${file}`)
    if (change.status === "removed" || change.status === "renamed")
      errors.push(`不支持删除或重命名市场文件：${file}`)
    if (change.previousPath && !String(change.previousPath).startsWith("market/"))
      errors.push(`重命名来源不在 market/ 下：${change.previousPath}`)
  }

  if (isPr) {
    const changedPlugins = normalizedChanges.filter(
      change =>
        /^market\/plugins\/[^/]+\.js$/.test(String(change.path || "")) &&
        change.status !== "removed" &&
        change.status !== "renamed",
    )
    if (!changedPlugins.length) errors.push("PR 至少需要新增或修改一个 market/plugins/*.js 插件文件")
    const changedCatalog = normalizedChanges.some(change => change.path === MARKET_CATALOG_FILE)
    if (changedPlugins.length && !changedCatalog)
      errors.push("修改插件后必须同步更新 market/catalog.json")
  }

  const catalogText = files[MARKET_CATALOG_FILE]
  let catalog = null
  if (catalogText == null) {
    errors.push("缺少 market/catalog.json")
  } else {
    try {
      catalog = JSON.parse(catalogText)
    } catch (err) {
      errors.push(`market/catalog.json 不是合法 JSON：${err.message || err}`)
    }
  }

  const entries = Array.isArray(catalog?.plugins) ? catalog.plugins : []
  if (catalog && catalog.version !== 1) errors.push("market/catalog.json 的 version 必须是 1")
  if (catalog && !Array.isArray(catalog.plugins)) errors.push("market/catalog.json 缺少 plugins 数组")
  if (catalog && !Number.isFinite(Number(catalog.updatedAt))) errors.push("market/catalog.json 缺少 updatedAt 时间戳")

  const seenIds = new Map()
  const seenFilenames = new Map()
  const seenFiles = new Map()
  const catalogedFiles = new Set()

  for (const entry of entries) {
    const result = await validateCatalogEntry(entry, { files })
    errors.push(...result.errors)
    warnings.push(...result.warnings)
    if (entry?.id) {
      if (seenIds.has(entry.id)) errors.push(`id 重复：${entry.id}`)
      seenIds.set(entry.id, true)
    }
    if (entry?.filename) {
      if (seenFilenames.has(entry.filename)) errors.push(`filename 重复：${entry.filename}`)
      seenFilenames.set(entry.filename, true)
    }
    if (entry?.file) {
      if (seenFiles.has(entry.file)) errors.push(`file 重复：${entry.file}`)
      seenFiles.set(entry.file, true)
      catalogedFiles.add(entry.file)
    }
  }

  for (const file of pluginFiles) {
    if (!catalogedFiles.has(file)) errors.push(`插件文件未登记到 catalog.json：${file}`)
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      pluginCount: entries.length,
      pluginFileCount: pluginFiles.length,
      changedCount: normalizedChanges.length,
      changedPluginCount: normalizedChanges.filter(change =>
        /^market\/plugins\/[^/]+\.js$/.test(String(change.path || "")),
      ).length,
      isPr,
    },
  }
}
