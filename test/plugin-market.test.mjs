import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

process.env.QQBOT_MARKET_OFFLINE = "1"

const work = await fs.mkdtemp(path.join(os.tmpdir(), "qqbot-plugin-market-"))
process.chdir(work)

await fs.mkdir("plugins/example", { recursive: true })
await fs.mkdir("plugins/MyPlugin", { recursive: true })
await fs.writeFile(
  "plugins/example/old.js",
  'export class Old extends plugin { constructor(){ super({ name: "旧插件", dsc: "旧插件描述", event: "message", rule: [] }) } }\n',
)
await fs.writeFile(
  "plugins/MyPlugin/index.js",
  'export class MyPlugin extends plugin { constructor(){ super({ name: "目录插件", dsc: "目录插件描述", event: "message", rule: [] }) } }\n',
)
await fs.writeFile(
  "plugins/MyPlugin/package.json",
  JSON.stringify({ name: "my-plugin", version: "2.0.0", description: "包描述", author: "作者" }),
)

const market = await import("../webui/plugin-market.js")
let pass = 0
let fail = 0
const ok = (name, cond, extra = "") => {
  if (cond) {
    pass++
    console.log("✅", name)
  } else {
    fail++
    console.log("❌", name, extra)
  }
}

await market.ensurePluginMarket()
const catalog = JSON.parse(await fs.readFile("data/QQBot/plugin-market/catalog.json", "utf8"))
ok(
  "内置群管插件入库",
  catalog.plugins.some(plugin => plugin.id === "qqbot-group-admin" && plugin.name === "QQBot 群管"),
  JSON.stringify(catalog.plugins.map(plugin => plugin.id)),
)
ok("市场插件文件已写入", (await fs.stat("data/QQBot/plugin-market/plugins/qqbot-group-admin.js")).isFile())

const local = await market.listLocalPlugins()
ok(
  "本地扫描 example",
  local.plugins.some(plugin => plugin.path === "plugins/example/old.js" && plugin.name === "旧插件" && plugin.canPublish),
  JSON.stringify(local.plugins.map(plugin => plugin.name)),
)
ok(
  "本地扫描目录",
  local.plugins.some(
    plugin =>
      plugin.path === "plugins/MyPlugin" &&
      plugin.type === "directory" &&
      plugin.name === "my-plugin" &&
      plugin.version === "2.0.0",
  ),
  JSON.stringify(local.plugins.map(plugin => plugin.name)),
)
ok("本地计数", local.counts.singleFile === 1 && local.counts.directory === 1, JSON.stringify(local.counts))

const marketList = await market.listMarketPlugins()
ok(
  "市场列出群管",
  marketList.plugins.some(plugin => plugin.id === "qqbot-group-admin" && plugin.source === "builtin" && plugin.installed === false),
  JSON.stringify(marketList.plugins.map(plugin => plugin.id)),
)
const search = await market.listMarketPlugins("群管")
ok("市场搜索", search.plugins.length === 1 && search.plugins[0].id === "qqbot-group-admin", JSON.stringify(search.plugins.map(plugin => plugin.id)))

const install = await market.installMarketPlugin("qqbot-group-admin")
ok("安装群管到 example", install.ok && install.path === "plugins/example/qqbot-group-admin.js", JSON.stringify(install))
const local2 = await market.listLocalPlugins()
ok(
  "安装后本地可见",
  local2.plugins.some(plugin => plugin.path === "plugins/example/qqbot-group-admin.js" && plugin.name === "QQBot 群管"),
  JSON.stringify(local2.plugins.map(plugin => plugin.name)),
)
const marketList2 = await market.listMarketPlugins("群管")
ok("市场显示已安装", marketList2.plugins[0].installed && marketList2.plugins[0].installedSame, JSON.stringify(marketList2.plugins[0]))
const install2 = await market.installMarketPlugin("qqbot-group-admin")
ok("重复安装不变更", install2.unchanged === true, JSON.stringify(install2))

const published = await market.publishMarketPlugin({
  name: "测试插件",
  description: "发布测试",
  author: "测试作者",
  version: "0.1.0",
  tags: "测试, 插件",
  filename: "test-plugin.js",
  content:
    'export class TestPlugin extends plugin { constructor(){ super({ name: "测试插件", dsc: "发布测试", event: "message", rule: [] }) } }\n',
})
ok("发布插件", published.ok && published.plugin?.id && published.plugin.filename === "test-plugin.js", JSON.stringify(published))
const pubSearch = await market.listMarketPlugins("测试插件")
ok("搜索已发布", pubSearch.plugins.some(plugin => plugin.id === published.plugin.id), JSON.stringify(pubSearch.plugins.map(plugin => plugin.name)))
const pubInstall = await market.installMarketPlugin(published.plugin.id)
ok("安装已发布", pubInstall.ok && pubInstall.path === "plugins/example/test-plugin.js", JSON.stringify(pubInstall))
const dup = await market.publishMarketPlugin({
  name: "测试插件2",
  filename: "test-plugin2.js",
  content:
    'export class TestPlugin extends plugin { constructor(){ super({ name: "测试插件", dsc: "发布测试", event: "message", rule: [] }) } }\n',
})
ok("相同内容去重", dup.existing === true && dup.plugin.id === published.plugin.id, JSON.stringify(dup))

const conflict = await market.publishMarketPlugin({
  name: "测试插件新",
  filename: "test-plugin.js",
  content:
    'export class TestPluginNew extends plugin { constructor(){ super({ name: "测试插件新", dsc: "新", event: "message", rule: [] }) } }\n',
})
try {
  await market.installMarketPlugin(conflict.plugin.id)
  fail++
  console.log("❌ 覆盖冲突未报错")
} catch (err) {
  ok("覆盖冲突报错", err.code === "PLUGIN_EXISTS" && err.details?.filename === "test-plugin.js", err.message)
}
const overwrite = await market.installMarketPlugin(conflict.plugin.id, { overwrite: true })
ok("覆盖安装", overwrite.ok && overwrite.overwritten === true, JSON.stringify(overwrite))

const read = await market.readLocalPlugin("plugins/example/old.js")
ok("读取本地插件", read.content.includes("Old extends plugin") && read.meta.name === "旧插件", JSON.stringify(read.meta))

const tutorial = await market.getPluginTutorial()
ok(
  "读取插件开发教程",
  tutorial.markdown.includes("QQBot 插件开发教程") && tutorial.markdown.includes("QQ 官方机器人") && tutorial.markdown.length > 10000,
  JSON.stringify({ size: tutorial.size, length: tutorial.markdown.length }),
)

const validPlugin = await market.validateMarketPlugin({
  name: "验证插件",
  description: "验证 PR 助手",
  author: "Tester",
  version: "1.0.0",
  tags: "测试, 验证",
  filename: "validate-plugin.js",
  content:
    'export class ValidatePlugin extends plugin { constructor(){ super({ name: "验证插件", dsc: "验证 PR 助手", event: "message", rule: [] }) } }\n',
})
ok(
  "PR 助手校验通过",
  validPlugin.ok && validPlugin.catalogEntry?.file === "market/plugins/validate-plugin.js" && validPlugin.catalogEntry?.sha256,
  JSON.stringify({ errors: validPlugin.errors, warnings: validPlugin.warnings }),
)
const invalidPlugin = await market.validateMarketPlugin({
  name: "坏插件",
  filename: "bad-plugin.js",
  content: "export class BadPlugin extends plugin { constructor( { }",
})
ok("PR 助手校验失败", invalidPlugin.ok === false && invalidPlugin.errors.length > 0, JSON.stringify(invalidPlugin.errors))

console.log(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail ? 1 : 0)
