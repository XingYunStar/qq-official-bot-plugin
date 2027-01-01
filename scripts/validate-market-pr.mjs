/**
 * 校验插件市场 PR / 当前市场状态。
 *
 * 用法：
 *   node scripts/validate-market-pr.mjs
 *   node scripts/validate-market-pr.mjs --changed-json pr-files.json --json
 *
 * 只读取文件内容并做格式/语法检查，不执行插件代码。
 */
import fs from "node:fs/promises"
import path from "node:path"
import { validateMarketState } from "./market-lib.mjs"

const args = process.argv.slice(2)
const changedIndex = args.indexOf("--changed-json")
const changedFile = changedIndex >= 0 ? args[changedIndex + 1] : ""
const jsonOutput = args.includes("--json")
const root = process.cwd()

async function readMarketFiles() {
  const files = {}
  async function walk(absDir, relDir) {
    const entries = await fs.readdir(absDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue
      const abs = path.join(absDir, entry.name)
      const rel = `${relDir}/${entry.name}`.replace(/^\/+/, "")
      if (entry.isDirectory()) await walk(abs, rel)
      else if (entry.isFile()) files[rel] = await fs.readFile(abs, "utf8")
    }
  }
  await walk(path.join(root, "market"), "market")
  return files
}

let files = await readMarketFiles()
const changedPaths = []
let isPr = false

if (changedFile) {
  isPr = true
  let payload
  try {
    payload = JSON.parse(await fs.readFile(changedFile, "utf8"))
  } catch (err) {
    console.error(`无法读取 PR 文件列表：${err.message || err}`)
    process.exit(1)
  }
  const changes = Array.isArray(payload?.files) ? payload.files : Array.isArray(payload) ? payload : []
  for (const change of changes) {
    const file = String(change.path || change.filename || "").replace(/\\/g, "/")
    if (!file) continue
    const status = String(change.status || "modified")
    changedPaths.push({
      path: file,
      status,
      previousPath: change.previous_path || change.previousPath || "",
    })
    if (!file.startsWith("market/")) continue
    if (status === "removed") {
      delete files[file]
      continue
    }
    if (typeof change.content === "string") files[file] = change.content
    else if (typeof change.contentBase64 === "string")
      files[file] = Buffer.from(change.contentBase64, "base64").toString("utf8")
  }
}

const result = await validateMarketState({ files, changedPaths, isPr })

if (jsonOutput) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(result.ok ? "✅ 插件市场校验通过" : "❌ 插件市场校验失败")
  console.log(`插件数：${result.summary.pluginCount}，插件文件：${result.summary.pluginFileCount}，变更：${result.summary.changedCount}`)
  if (result.errors.length) {
    console.log("\n错误：")
    for (const error of result.errors) console.log(`- ${error}`)
  }
  if (result.warnings.length) {
    console.log("\n警告：")
    for (const warning of result.warnings) console.log(`- ${warning}`)
  }
}
process.exit(result.ok ? 0 : 1)
