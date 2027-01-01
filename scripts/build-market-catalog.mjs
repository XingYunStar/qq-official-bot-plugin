/**
 * 根据 market/plugins/*.js 生成 market/catalog.json。
 *
 * 用法：
 *   node scripts/build-market-catalog.mjs
 *
 * 会保留已有条目的 tags、description、homepage、createdAt；
 * 文件内容变化时更新 size、sha256、updatedAt。
 */
import fs from "node:fs/promises"
import path from "node:path"
import { extractPluginMeta, normalizeEntry, sha256 } from "./market-lib.mjs"

const root = process.cwd()
const pluginsDir = path.join(root, "market", "plugins")
const catalogFile = path.join(root, "market", "catalog.json")

let existing = { version: 1, updatedAt: 0, plugins: [] }
try {
  existing = JSON.parse(await fs.readFile(catalogFile, "utf8"))
} catch {}
const oldPlugins = Array.isArray(existing.plugins) ? existing.plugins : []
const oldByFilename = new Map(oldPlugins.filter(Boolean).map(entry => [entry.filename, entry]))

const files = (await fs.readdir(pluginsDir).catch(() => []))
  .filter(name => name.endsWith(".js"))
  .sort((a, b) => a.localeCompare(b, "zh-CN"))

const now = Date.now()
const usedIds = new Set()
const entries = []
const warnings = []

for (const filename of files) {
  const content = await fs.readFile(path.join(pluginsDir, filename), "utf8")
  const meta = extractPluginMeta(content, filename.replace(/\.js$/i, ""))
  const old = oldByFilename.get(filename)
  const baseId = old?.id || meta.name || filename.replace(/\.js$/i, "")
  let id = normalizeEntry({ id: baseId }).id
  let suffix = 2
  while (usedIds.has(id)) id = `${normalizeEntry({ id: baseId }).id}-${suffix++}`
  usedIds.add(id)

  const hash = sha256(content)
  const entry = normalizeEntry({
    id,
    name: meta.name || old?.name || filename.replace(/\.js$/i, ""),
    description: old?.description || meta.dsc || "",
    author: meta.author || old?.author || "匿名",
    version: meta.version || old?.version || "1.0.0",
    tags: old?.tags || meta.tags || [],
    filename,
    file: `market/plugins/${filename}`,
    homepage: old?.homepage || "",
    size: Buffer.byteLength(content),
    sha256: hash,
    source: "official",
    createdAt: old?.createdAt || now,
    updatedAt: old && old.sha256 === hash ? old.updatedAt || now : now,
  })
  entries.push(entry)
  if (!entry.description) warnings.push(`${filename}: 缺少 description，请在 catalog.json 中补充`)
  if (!entry.tags.length) warnings.push(`${filename}: 缺少 tags，请在 catalog.json 中补充`)
}

entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id, "zh-CN"))
const changed = JSON.stringify(oldPlugins) !== JSON.stringify(entries)
const catalog = {
  version: 1,
  updatedAt: changed ? now : existing.updatedAt || now,
  plugins: entries,
}
await fs.writeFile(catalogFile, JSON.stringify(catalog, null, 2) + "\n", "utf8")
console.log(`已生成 ${path.relative(root, catalogFile)}：${entries.length} 个插件`)
for (const warning of warnings) console.warn(`警告：${warning}`)
