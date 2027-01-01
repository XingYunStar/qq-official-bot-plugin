export class MarketFlowTest extends plugin {
  constructor() {
    super({
      name: "市场流程测试",
      dsc: "插件市场 PR 自动合并测试（触发）",
      version: "1.0.0",
      author: "XingYunStar",
      tags: ["测试"],
      event: "message",
      rule: [],
    })
  }
}
