/**
 * QQBot WebUI 插件市场
 *
 * - 本地插件：扫描 plugins/ 目录与 plugins/example/*.js
 * - 插件市场：本地 catalog + 插件文件，支持搜索、安装到 plugins/example/、发布
 * - 开发教程：读取 docs/qqbot-plugin-tutorial.md
 *
 * 市场数据目录：data/QQBot/plugin-market/
 * 市场插件文件：data/QQBot/plugin-market/plugins/<id>.js
 */
import fs from "node:fs/promises"
import path from "node:path"
import crypto from "node:crypto"
import { validateCatalogEntry, validatePluginFile } from "../scripts/market-lib.mjs"

const PLUGINS_ROOT = path.join("plugins")
const EXAMPLE_DIR = path.join(PLUGINS_ROOT, "example")
const MARKET_ROOT = path.join("data", "QQBot", "plugin-market")
const MARKET_PLUGINS_DIR = path.join(MARKET_ROOT, "plugins")
const MARKET_CATALOG = path.join(MARKET_ROOT, "catalog.json")
const REPO_MARKET_DIR = path.join(import.meta.dirname, "..", "market")
const SOURCES_FILE = path.join(REPO_MARKET_DIR, "sources.json")
const TUTORIAL_FILE = path.join(import.meta.dirname, "..", "docs", "qqbot-plugin-tutorial.md")
const BUILTIN_SOURCE = path.join(REPO_MARKET_DIR, "plugins", "qqbot-group-admin.js")
const REMOTE_CACHE_FILE = path.join(MARKET_ROOT, "remote-cache.json")
const REMOTE_TTL = 5 * 60 * 1000

const MAX_PLUGIN_BYTES = 2 * 1024 * 1024
const MAX_LOCAL_SCAN_BYTES = 256 * 1024

const DEFAULT_REPO = {
  github: "https://github.com/XingYunStar/qq-official-bot-plugin",
  gitee: "https://gitee.com/XingYunStar/qq-official-bot-plugin",
  branch: "main",
}
const DEFAULT_SOURCES = [
  {
    id: "gitee",
    name: "Gitee 镜像",
    type: "gitee",
    base: "https://gitee.com/XingYunStar/qq-official-bot-plugin/raw/main/",
    priority: 10,
    timeoutMs: 5000,
  },
  {
    id: "github",
    name: "GitHub Raw",
    type: "github",
    base: "https://raw.githubusercontent.com/XingYunStar/qq-official-bot-plugin/main/",
    priority: 20,
    timeoutMs: 3000,
  },
  {
    id: "jsdelivr",
    name: "jsDelivr",
    type: "mirror",
    base: "https://cdn.jsdelivr.net/gh/XingYunStar/qq-official-bot-plugin@main/",
    priority: 30,
    timeoutMs: 5000,
  },
]

const BUILTIN_PLUGIN = {
  id: "qqbot-group-admin",
  name: "QQBot 群管",
  description:
    "独立群管插件：禁言/解禁、撤回、入群申请、进群欢迎/退群欢送、违禁词检测；支持乱序中文时长、自动审批、带声调拼音列表。",
  author: "XingYunStar",
  version: "1.1.0",
  tags: ["群管", "禁言", "解禁", "入群申请", "违禁词", "QQBot"],
  filename: "qqbot-group-admin.js",
  homepage: "",
  source: "builtin",
}

const sha256 = value => crypto.createHash("sha256").update(String(value ?? "")).digest("hex")

async function readJson(file, fallback = null) {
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
  await fs.rename(tmp, file)
}

async function writeTextAtomic(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, String(content ?? ""), "utf8")
  await fs.rename(tmp, file)
}

function cleanText(value, max = 500) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, max)
}

function safePluginFilename(value) {
  const base = path.basename(String(value || "plugin.js").replace(/\\/g, "/"))
  let name = base.replace(/[^\p{L}\p{N}._-]/gu, "_").replace(/^\.+/, "").slice(0, 100)
  if (!name) name = "plugin"
  if (/\.js$/i.test(name)) name = name.replace(/\.js$/i, ".js")
  else name += ".js"
  return name
}

function safeId(value) {
  const text = String(value || "")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return text || "plugin"
}

function normalizeTags(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,，\s]+/)
  return [...new Set(list.map(item => cleanText(item, 24)).filter(Boolean))].slice(0, 12)
}

function normalizeEntry(raw = {}) {
  const filename = safePluginFilename(raw.filename || `${raw.id || "plugin"}.js`)
  const id = safeId(raw.id || filename.replace(/\.js$/i, ""))
  const source = ["official", "builtin", "published", "remote"].includes(raw.source) ? raw.source : "official"
  const file = String(raw.file || `market/plugins/${filename}`)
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
    sha256: String(raw.sha256 || ""),
    source,
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

async function readCatalog() {
  const raw = await readJson(MARKET_CATALOG, null)
  const plugins = Array.isArray(raw?.plugins) ? raw.plugins.filter(Boolean).map(normalizeEntry) : []
  return {
    version: 1,
    updatedAt: Number(raw?.updatedAt) || 0,
    plugins,
  }
}

async function writeCatalog(catalog) {
  const data = {
    version: 1,
    updatedAt: Date.now(),
    plugins: catalog.plugins.map(normalizeEntry),
  }
  await writeJsonAtomic(MARKET_CATALOG, data)
  return data
}

let remoteCache = null
let remotePromise = null

async function readSources() {
  const raw = await readJson(process.env.QQBOT_MARKET_SOURCES_FILE || SOURCES_FILE, null)
  const repo = { ...DEFAULT_REPO, ...(raw?.repo || {}) }
  const branch = cleanText(repo.branch || "main", 40) || "main"
  const list = Array.isArray(raw?.sources) && raw.sources.length ? raw.sources : DEFAULT_SOURCES
  const sources = list
    .filter(Boolean)
    .map((source, index) => ({
      id: cleanText(source.id || `source-${index + 1}`, 40),
      name: cleanText(source.name || source.id || `源 ${index + 1}`, 60),
      type: cleanText(source.type || "mirror", 20),
      base: `${String(source.base || "").replace(/\/+$/, "")}/`,
      priority: Number(source.priority) || (index + 1) * 10,
      timeoutMs: Number(source.timeoutMs) || 6000,
      note: cleanText(source.note || "", 120),
      enabled: source.enabled !== false,
    }))
    .filter(source => source.base !== "/" && source.enabled)
    .sort((a, b) => a.priority - b.priority)
  return { repo, branch, sources, testedAt: raw?.testedAt || "" }
}

async function fetchText(url, timeoutMs = 6000) {
  if (typeof fetch !== "function") throw new Error("当前 Node.js 不支持 fetch")
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "QQBot-Plugin-Market/1.0" },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

function sourceLabel(source) {
  return { official: "官方", builtin: "内置", published: "已发布", remote: "远程" }[source] || source || "未知"
}

async function fetchRemoteMarket({ force = false } = {}) {
  try {
    await ensurePluginMarket()
  } catch {}
  if (process.env.QQBOT_MARKET_OFFLINE === "1" && !force) {
    const { repo, branch } = await readSources()
    const localCatalog = await readCatalog().catch(() => ({ plugins: [] }))
    return {
      entries: localCatalog.plugins.map(entry => ({
        ...entry,
        source: entry.source === "builtin" ? "builtin" : entry.source,
        sourceId: "local",
        sourceName: entry.source === "builtin" ? "本地内置" : "本地发布",
        sourceType: "local",
        sourceBase: "",
        sourcePriority: 999,
        remote: false,
      })),
      sources: [],
      repo,
      branch,
      updatedAt: 0,
      fromCache: false,
      cacheAt: Date.now(),
      offline: true,
    }
  }
  if (!force && remoteCache && Date.now() - remoteCache.at < REMOTE_TTL) return remoteCache.data
  if (!force && remotePromise) return remotePromise
  remotePromise = (async () => {
    const { repo, branch, sources } = await readSources()
    const results = await Promise.all(
      sources.map(async source => {
        const started = Date.now()
        try {
          const text = await fetchText(`${source.base}market/catalog.json`, source.timeoutMs)
          const raw = JSON.parse(text)
          if (!raw || raw.version !== 1 || !Array.isArray(raw.plugins))
            throw new Error("catalog.json 格式错误")
          const entries = raw.plugins.filter(Boolean).map(entry => {
            const normalized = normalizeEntry(entry)
            return {
              ...normalized,
              file: normalized.file || `market/plugins/${normalized.filename}`,
              source: normalized.source === "builtin" ? "official" : normalized.source,
              sourceId: source.id,
              sourceName: source.name,
              sourceType: source.type,
              sourceBase: source.base,
              sourcePriority: source.priority,
              remote: true,
            }
          })
          return {
            source,
            ok: true,
            latencyMs: Date.now() - started,
            entries,
            updatedAt: Number(raw.updatedAt) || 0,
          }
        } catch (err) {
          return {
            source,
            ok: false,
            latencyMs: Date.now() - started,
            entries: [],
            error: String(err?.message || err),
          }
        }
      }),
    )

    const sourceStatus = results.map(result => ({
      id: result.source.id,
      name: result.source.name,
      type: result.source.type,
      base: result.source.base,
      priority: result.source.priority,
      note: result.source.note,
      ok: result.ok,
      latencyMs: result.latencyMs,
      pluginCount: result.entries.length,
      error: result.error || "",
    }))

    const merged = new Map()
    const successes = results.filter(result => result.ok).sort((a, b) => a.source.priority - b.source.priority)
    for (const result of successes) {
      for (const entry of result.entries) {
        const existing = merged.get(entry.id)
        if (!existing || (Number(entry.updatedAt) || 0) > (Number(existing.updatedAt) || 0))
          merged.set(entry.id, entry)
      }
    }

    const localCatalog = await readCatalog().catch(() => ({ plugins: [] }))
    for (const local of localCatalog.plugins) {
      if (merged.has(local.id)) continue
      merged.set(local.id, {
        ...local,
        source: local.source === "builtin" ? "builtin" : local.source,
        sourceId: "local",
        sourceName: local.source === "builtin" ? "本地内置" : "本地发布",
        sourceType: "local",
        sourceBase: "",
        sourcePriority: 999,
        remote: false,
      })
    }

    const data = {
      entries: [...merged.values()],
      sources: sourceStatus,
      repo,
      branch,
      updatedAt: successes.length ? Math.max(...successes.map(result => result.updatedAt || 0)) : 0,
      fromCache: false,
      cacheAt: Date.now(),
    }

    if (successes.length) {
      remoteCache = { at: Date.now(), data }
      await writeJsonAtomic(REMOTE_CACHE_FILE, { at: data.cacheAt, data }).catch(() => {})
      return data
    }

    const cached = await readJson(REMOTE_CACHE_FILE, null)
    if (cached?.data?.entries?.length) {
      const dataFromCache = {
        ...cached.data,
        sources: sourceStatus,
        repo,
        branch,
        fromCache: true,
        cacheAt: Number(cached.at) || 0,
      }
      remoteCache = { at: Date.now(), data: dataFromCache }
      return dataFromCache
    }

    remoteCache = { at: Date.now(), data }
    return data
  })().finally(() => {
    remotePromise = null
  })
  return remotePromise
}

async function fetchRemotePlugin(entry, remote) {
  const candidates = []
  const add = source => {
    if (!source?.base) return
    const base = source.base.endsWith("/") ? source.base : `${source.base}/`
    if (!candidates.some(item => item.base === base))
      candidates.push({ ...source, base, timeoutMs: Math.max(12000, Number(source.timeoutMs) || 0) })
  }
  if (entry.sourceBase) add({ id: entry.sourceId, name: entry.sourceName, base: entry.sourceBase })
  for (const source of (remote.sources || []).filter(item => item.ok).sort((a, b) => a.priority - b.priority))
    add({ ...source, timeoutMs: 12000 })
  if (!candidates.length)
    for (const source of remote.sources || []) add({ ...source, timeoutMs: 12000 })

  for (const source of candidates.slice(0, 4)) {
    try {
      const content = await fetchText(`${source.base}${entry.file}`, 12000)
      if (entry.sha256 && sha256(content) !== entry.sha256) continue
      return content
    } catch {}
  }
  return null
}

/** 从插件源码里提取 super({ name, dsc, version, author }) */
function extractPluginMeta(content, fallbackName = "plugin") {
  const source = String(content || "")
  const superMatch = source.match(/super\s*\(\s*\{([\s\S]{0,5000}?)\}\s*\)/)
  const block = superMatch?.[1] || source.slice(0, 8000)
  const pick = key => {
    const match = block.match(new RegExp(`\\b${key}\\s*:\\s*(["'\`])([\\s\\S]*?)\\1`))
    return match?.[2]?.trim() || ""
  }
  const tagsMatch = block.match(/\btags\s*:\s*\[([\s\S]*?)\]/)
  const tags = tagsMatch
    ? normalizeTags([...tagsMatch[1].matchAll(/(["'\`])([\s\S]*?)\1/g)].map(match => match[2]))
    : []
  return {
    name: pick("name") || fallbackName,
    dsc: pick("dsc") || pick("description") || "",
    version: pick("version") || "",
    author: pick("author") || "",
    tags,
  }
}

function isSinglePluginFile(name) {
  return /\.js$/i.test(String(name || "")) && !/\.d\.ts$/i.test(String(name || ""))
}

async function readFileMeta(file) {
  try {
    const stat = await fs.stat(file)
    if (!stat.isFile()) return null
    const length = Math.min(stat.size, MAX_LOCAL_SCAN_BYTES)
    const handle = await fs.open(file, "r")
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, 0)
      return { stat, content: buffer.subarray(0, bytesRead).toString("utf8") }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

export async function listLocalPlugins() {
  try {
    await ensurePluginMarket()
  } catch {}
  const plugins = []
  let entries = []
  try {
    entries = await fs.readdir(PLUGINS_ROOT, { withFileTypes: true })
  } catch {
    return {
      plugins: [],
      root: "plugins",
      exampleDir: "plugins/example",
      counts: { total: 0, singleFile: 0, directory: 0, example: 0 },
    }
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "example") continue
    const abs = path.join(PLUGINS_ROOT, entry.name)
    if (entry.isDirectory()) {
      const indexFile = path.join(abs, "index.js")
      const indexInfo = await readFileMeta(indexFile)
      if (!indexInfo) continue
      const pkg = await readJson(path.join(abs, "package.json"), null)
      const meta = extractPluginMeta(indexInfo.content, entry.name)
      const author =
        typeof pkg?.author === "string"
          ? pkg.author
          : pkg?.author?.name || meta.author || ""
      plugins.push({
        id: `dir:${entry.name}`,
        name: cleanText(pkg?.name || meta.name || entry.name, 80),
        description: cleanText(pkg?.description || meta.dsc || "", 500),
        author: cleanText(author, 60),
        version: cleanText(pkg?.version || meta.version || "", 30),
        type: "directory",
        typeLabel: "目录插件",
        path: `plugins/${entry.name}`,
        entry: `plugins/${entry.name}/index.js`,
        filename: "",
        singleFile: false,
        canPublish: false,
        isAdapter: entry.name === "qq-official-bot-plugin",
        isExample: false,
        size: 0,
        mtime: indexInfo.stat.mtimeMs || 0,
      })
      continue
    }
    if (entry.isFile() && isSinglePluginFile(entry.name)) {
      const info = await readFileMeta(abs)
      if (!info) continue
      const meta = extractPluginMeta(info.content, entry.name.replace(/\.js$/i, ""))
      plugins.push({
        id: `file:${entry.name}`,
        name: cleanText(meta.name || entry.name.replace(/\.js$/i, ""), 80),
        description: cleanText(meta.dsc || "", 500),
        author: cleanText(meta.author || "", 60),
        version: cleanText(meta.version || "", 30),
        type: "file",
        typeLabel: "单文件插件",
        path: `plugins/${entry.name}`,
        entry: `plugins/${entry.name}`,
        filename: entry.name,
        singleFile: true,
        canPublish: true,
        isAdapter: false,
        isExample: false,
        size: info.stat.size || 0,
        mtime: info.stat.mtimeMs || 0,
      })
    }
  }

  let exampleEntries = []
  try {
    exampleEntries = await fs.readdir(EXAMPLE_DIR, { withFileTypes: true })
  } catch {}
  for (const entry of exampleEntries) {
    if (!entry.isFile() || !isSinglePluginFile(entry.name)) continue
    const abs = path.join(EXAMPLE_DIR, entry.name)
    const info = await readFileMeta(abs)
    if (!info) continue
    const meta = extractPluginMeta(info.content, entry.name.replace(/\.js$/i, ""))
    plugins.push({
      id: `example:${entry.name}`,
      name: cleanText(meta.name || entry.name.replace(/\.js$/i, ""), 80),
      description: cleanText(meta.dsc || "", 500),
      author: cleanText(meta.author || "", 60),
      version: cleanText(meta.version || "", 30),
      type: "example",
      typeLabel: "单文件",
      path: `plugins/example/${entry.name}`,
      entry: `plugins/example/${entry.name}`,
      filename: entry.name,
      singleFile: true,
      canPublish: true,
      isAdapter: false,
      isExample: true,
      size: info.stat.size || 0,
      mtime: info.stat.mtimeMs || 0,
    })
  }

  const order = { example: 0, file: 1, directory: 2 }
  plugins.sort((a, b) => {
    const diff = (order[a.type] ?? 9) - (order[b.type] ?? 9)
    return diff || String(a.name).localeCompare(String(b.name), "zh-CN")
  })

  return {
    plugins,
    root: "plugins",
    exampleDir: "plugins/example",
    counts: {
      total: plugins.length,
      singleFile: plugins.filter(item => item.singleFile).length,
      directory: plugins.filter(item => item.type === "directory").length,
      example: plugins.filter(item => item.isExample).length,
    },
  }
}

function resolveLocalPluginPath(rel) {
  const raw = String(rel || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^plugins\/+/, "")
  if (!raw || raw.includes("..")) throw new Error("非法插件路径")
  const root = path.resolve(PLUGINS_ROOT)
  const abs = path.resolve(root, raw)
  if (!abs.startsWith(root + path.sep)) throw new Error("插件路径越界")
  if (!/\.js$/i.test(abs)) throw new Error("只支持读取单文件 .js 插件")
  return { abs, rel: raw }
}

export async function readLocalPlugin(rel) {
  const { abs, rel: safeRel } = resolveLocalPluginPath(rel)
  const stat = await fs.lstat(abs)
  if (stat.isSymbolicLink()) throw new Error("不支持读取符号链接")
  if (!stat.isFile()) throw new Error("不是文件")
  if (stat.size > MAX_PLUGIN_BYTES) throw new Error("插件文件超过 2MB")
  const content = await fs.readFile(abs, "utf8")
  const filename = path.basename(abs)
  return {
    path: `plugins/${safeRel}`,
    filename,
    size: stat.size,
    mtime: stat.mtimeMs || 0,
    content,
    meta: extractPluginMeta(content, filename.replace(/\.js$/i, "")),
  }
}

async function ensureMarketDirs() {
  await fs.mkdir(MARKET_PLUGINS_DIR, { recursive: true })
  await fs.mkdir(EXAMPLE_DIR, { recursive: true })
}

async function seedBuiltin(catalog) {
  let sourceContent = null
  let sourceStat = null
  try {
    sourceContent = await fs.readFile(BUILTIN_SOURCE, "utf8")
    sourceStat = await fs.stat(BUILTIN_SOURCE)
  } catch {}

  const marketFile = path.join(MARKET_PLUGINS_DIR, `${BUILTIN_PLUGIN.id}.js`)
  let marketContent = null
  let marketStat = null
  try {
    marketContent = await fs.readFile(marketFile, "utf8")
    marketStat = await fs.stat(marketFile)
  } catch {}

  const shouldSync =
    sourceContent != null &&
    (marketContent == null ||
      (marketContent !== sourceContent &&
        (!marketStat || !sourceStat || sourceStat.mtimeMs >= marketStat.mtimeMs)))
  if (shouldSync) {
    marketContent = sourceContent
    await writeTextAtomic(marketFile, sourceContent)
  }

  let entry = catalog.plugins.find(item => item.id === BUILTIN_PLUGIN.id)
  if (!entry && marketContent != null) {
    entry = normalizeEntry({
      ...BUILTIN_PLUGIN,
      size: Buffer.byteLength(marketContent),
      sha256: sha256(marketContent),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    catalog.plugins.push(entry)
    return true
  }
  if (entry && shouldSync) {
    Object.assign(entry, {
      name: BUILTIN_PLUGIN.name,
      description: BUILTIN_PLUGIN.description,
      author: BUILTIN_PLUGIN.author,
      version: BUILTIN_PLUGIN.version,
      tags: [...BUILTIN_PLUGIN.tags],
      filename: BUILTIN_PLUGIN.filename,
      homepage: BUILTIN_PLUGIN.homepage,
      source: "builtin",
      size: Buffer.byteLength(marketContent),
      sha256: sha256(marketContent),
      updatedAt: Date.now(),
    })
    return true
  }
  return false
}

let readyPromise = null

/** 初始化市场目录并同步内置插件；幂等，可重复调用 */
export async function ensurePluginMarket() {
  if (readyPromise) return readyPromise
  readyPromise = (async () => {
    await ensureMarketDirs()
    const catalog = await readCatalog()
    const changed = await seedBuiltin(catalog)
    if (changed) await writeCatalog(catalog)
    return catalog
  })().catch(err => {
    readyPromise = null
    throw err
  })
  return readyPromise
}

async function marketFileFor(entry) {
  const file = path.join(MARKET_PLUGINS_DIR, `${entry.id}.js`)
  try {
    const stat = await fs.stat(file)
    if (stat.isFile()) return file
  } catch {}
  return null
}

export async function listMarketPlugins(query = "", { force = false } = {}) {
  await ensurePluginMarket()
  const remote = await fetchRemoteMarket({ force })
  const q = cleanText(query, 200).toLowerCase()
  const entries = [...(remote.entries || [])].sort((a, b) => {
    const remoteDiff = Number(!!b.remote) - Number(!!a.remote)
    if (remoteDiff) return remoteDiff
    const officialDiff = Number(b.source === "official") - Number(a.source === "official")
    if (officialDiff) return officialDiff
    return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || a.name.localeCompare(b.name, "zh-CN")
  })
  const filtered = entries.filter(entry => {
    if (!q) return true
    const haystack = [entry.name, entry.description, entry.author, entry.version, entry.filename, entry.id, ...entry.tags]
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  })
  const items = []
  for (const entry of filtered) {
    const target = path.join(EXAMPLE_DIR, safePluginFilename(entry.filename))
    let installed = false
    let installedSame = false
    let installedSize = 0
    try {
      const stat = await fs.stat(target)
      if (stat.isFile()) {
        installed = true
        installedSize = stat.size
        const installedContent = await fs.readFile(target, "utf8")
        installedSame = !!entry.sha256 && sha256(installedContent) === entry.sha256
      }
    } catch {}
    let broken = false
    if (!entry.remote) {
      const localFile = await marketFileFor(entry)
      broken = !localFile
    }
    items.push({
      ...entry,
      installed,
      installedSame,
      installedSize,
      path: `plugins/example/${safePluginFilename(entry.filename)}`,
      broken,
      sourceLabel: sourceLabel(entry.source),
    })
  }
  items.sort((a, b) => {
    const remoteDiff = Number(!!b.remote) - Number(!!a.remote)
    if (remoteDiff) return remoteDiff
    const officialDiff = Number(b.source === "official") - Number(a.source === "official")
    if (officialDiff) return officialDiff
    return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || a.name.localeCompare(b.name, "zh-CN")
  })
  return {
    plugins: items,
    total: entries.length,
    matched: items.length,
    query: q,
    exampleDir: "plugins/example",
    marketDir: "data/QQBot/plugin-market",
    sources: remote.sources || [],
    repo: remote.repo || DEFAULT_REPO,
    branch: remote.branch || "main",
    fromCache: !!remote.fromCache,
    cacheAt: remote.cacheAt || 0,
    remoteUpdatedAt: remote.updatedAt || 0,
  }
}

export async function installMarketPlugin(id, { overwrite = false } = {}) {
  await ensurePluginMarket()
  const remote = await fetchRemoteMarket()
  const entry = (remote.entries || []).find(item => item.id === id)
  if (!entry) throw new Error("插件不存在")

  let content = null
  if (entry.remote) {
    content = await fetchRemotePlugin(entry, remote)
    if (content == null) {
      const localFile = await marketFileFor(entry)
      if (localFile) content = await fs.readFile(localFile, "utf8")
    }
  } else {
    const localFile = await marketFileFor(entry)
    if (localFile) content = await fs.readFile(localFile, "utf8")
  }
  if (content == null) throw new Error("无法获取插件文件，请检查市场镜像或网络")
  if (entry.sha256 && sha256(content) !== entry.sha256) throw new Error("插件文件校验失败（sha256 不匹配）")

  const filename = safePluginFilename(entry.filename)
  const exampleRoot = path.resolve(EXAMPLE_DIR)
  const target = path.resolve(exampleRoot, filename)
  if (!target.startsWith(exampleRoot + path.sep)) throw new Error("安装路径越界")

  let targetStat = null
  try {
    targetStat = await fs.lstat(target)
  } catch {}
  if (targetStat) {
    if (targetStat.isSymbolicLink()) throw new Error("目标文件是符号链接，拒绝覆盖")
    if (!targetStat.isFile()) throw new Error("目标路径不是文件")
    const old = await fs.readFile(target, "utf8")
    if (old === content) {
      return {
        ok: true,
        unchanged: true,
        installed: true,
        filename,
        path: `plugins/example/${filename}`,
        name: entry.name,
        version: entry.version,
        source: entry.sourceName || sourceLabel(entry.source),
        remote: !!entry.remote,
        hotReload: true,
      }
    }
    if (!overwrite) {
      const err = new Error("目标文件已存在")
      err.code = "PLUGIN_EXISTS"
      err.details = { filename, path: `plugins/example/${filename}` }
      throw err
    }
  }

  await writeTextAtomic(target, content)
  return {
    ok: true,
    unchanged: false,
    overwritten: !!targetStat,
    installed: true,
    filename,
    path: `plugins/example/${filename}`,
    name: entry.name,
    version: entry.version,
    size: Buffer.byteLength(content),
    source: entry.sourceName || sourceLabel(entry.source),
    remote: !!entry.remote,
    hotReload: true,
  }
}

export async function validateMarketPlugin(payload = {}) {
  const content = String(payload.content ?? "")
  const filename = safePluginFilename(payload.filename || "plugin.js")
  const result = await validatePluginFile({ filename, content })
  const meta = result.meta || {}
  const name = cleanText(payload.name || meta.name || filename.replace(/\.js$/i, ""), 80)
  const description = cleanText(payload.description || meta.dsc || "", 500)
  const author = cleanText(payload.author || meta.author || "匿名", 60)
  const version = cleanText(payload.version || meta.version || "1.0.0", 30)
  const tags = normalizeTags(payload.tags || meta.tags || [])
  const errors = [...result.errors]
  const warnings = [...result.warnings]
  if (!name) errors.push("缺少插件名称")
  if (!description) errors.push("缺少插件简介")
  if (!author) errors.push("缺少作者")
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) errors.push("版本号必须类似 1.0.0")
  if (!tags.length) errors.push("至少填写一个标签")

  let id = safeId(payload.id || name || filename.replace(/\.js$/i, ""))
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{1,59}$/u.test(id)) errors.push("插件 id 必须是 2-60 字符标识")
  const remote = await fetchRemoteMarket().catch(() => null)
  const entries = remote?.entries || []
  if (entries.some(entry => entry.id === id))
    warnings.push(`id ${id} 已存在；更新已有插件请保留原 id，新插件请改用 ${id}-2`)
  if (entries.some(entry => entry.filename === filename))
    warnings.push(`filename ${filename} 已存在；更新已有插件请保留原文件名，新插件请改名`)

  const now = Date.now()
  const catalogEntry = {
    id,
    name,
    description,
    author,
    version,
    tags,
    filename,
    file: `market/plugins/${filename}`,
    homepage: cleanText(payload.homepage || "", 300),
    size: result.size,
    sha256: result.sha256,
    source: "official",
    createdAt: now,
    updatedAt: now,
  }

  if (result.ok && errors.length === 0) {
    const catalogResult = await validateCatalogEntry(catalogEntry, {
      files: { [catalogEntry.file]: content },
    })
    errors.push(...catalogResult.errors)
    warnings.push(...catalogResult.warnings)
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    plugin: {
      filename,
      file: `market/plugins/${filename}`,
      content,
      size: result.size,
      sha256: result.sha256,
      meta,
    },
    catalogEntry,
    repo: remote?.repo || DEFAULT_REPO,
    branch: remote?.branch || "main",
  }
}

export async function publishMarketPlugin(payload = {}) {
  await ensurePluginMarket()
  const content = String(payload.content ?? "")
  if (!content.trim()) throw new Error("插件代码不能为空")
  if (content.includes("\u0000")) throw new Error("插件代码包含二进制内容")
  if (Buffer.byteLength(content) > MAX_PLUGIN_BYTES) throw new Error("插件代码超过 2MB")
  const filename = safePluginFilename(payload.filename || "plugin.js")
  const name = cleanText(payload.name || filename.replace(/\.js$/i, ""), 80) || "未命名插件"
  const description = cleanText(payload.description || "", 500)
  const author = cleanText(payload.author || "匿名", 60)
  const version = cleanText(payload.version || "1.0.0", 30)
  const tags = normalizeTags(payload.tags)
  const homepage = cleanText(payload.homepage || "", 300)
  const hash = sha256(content)

  const catalog = await readCatalog()
  const existing = catalog.plugins.find(item => item.sha256 === hash)
  if (existing) return { ok: true, existing: true, plugin: normalizeEntry(existing) }

  let id
  do {
    id = `${safeId(name)}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`
  } while (catalog.plugins.some(item => item.id === id))

  const now = Date.now()
  const entry = normalizeEntry({
    id,
    name,
    description,
    author,
    version,
    tags,
    filename,
    homepage,
    size: Buffer.byteLength(content),
    sha256: hash,
    source: "published",
    createdAt: now,
    updatedAt: now,
  })
  await writeTextAtomic(path.join(MARKET_PLUGINS_DIR, `${id}.js`), content)
  catalog.plugins.push(entry)
  await writeCatalog(catalog)

  const warnings = []
  if (!/export\s+class\s+\w+\s+extends\s+plugin/.test(content))
    warnings.push("代码中未检测到 `export class ... extends plugin`，请确认这是 TRSS 单文件插件")
  return { ok: true, existing: false, plugin: entry, warnings }
}

export async function getPluginTutorial() {
  try {
    const stat = await fs.stat(TUTORIAL_FILE)
    const markdown = await fs.readFile(TUTORIAL_FILE, "utf8")
    return {
      markdown,
      path: "docs/qqbot-plugin-tutorial.md",
      size: stat.size,
      updatedAt: stat.mtimeMs || 0,
    }
  } catch {
    throw new Error("插件开发教程不存在")
  }
}

export {
  BUILTIN_PLUGIN,
  EXAMPLE_DIR,
  MARKET_ROOT,
  MARKET_PLUGINS_DIR,
  MARKET_CATALOG,
  REMOTE_CACHE_FILE,
  PLUGINS_ROOT,
  TUTORIAL_FILE,
  extractPluginMeta,
  fetchRemoteMarket,
  readSources,
  safePluginFilename,
  sourceLabel,
}
