/**
 * 生成 model-meta.mjs：把 models.dev 的模型元数据（上下文 / 输出上限 / 是否思考 / 思考档位 /
 * 是否收图 / 工具调用）固化进插件，避免运行时联网。
 *
 *   node scripts/gen-model-meta.mjs [models.dev.json] [gateway-models.json]
 *   node scripts/gen-model-meta.mjs --fetch      # 直接下载 https://models.dev/api.json 后生成
 *
 * 参数可省略：省略时用内置 MAP 里登记过的模型；给了 gateway-models.json（GET /v1/models 的
 * 返回）就只按网关实际列出的模型生成，并提示有哪些模型还没登记。
 */

import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, "..", "model-meta.mjs")

/**
 * 网关模型名 → models.dev 的「供应商 / 模型」。
 * 网关里带前缀的 id（volcengine/…、baidu/…、dashscope/…）是「哪个上游在服务」，模型本身的
 * 元数据与去前缀后的名字一致，所以这里只登记去前缀后的名字。
 *
 * 选择依据：火山自己托管的模型取 models.dev 的 volcengine 条目（带日期的那种，例如
 * deepseek-v4.1-flash 对应 261017 = 1017 版）；第三方模型取各家官方条目（zai / moonshotai /
 * alibaba-cn / minimax），"hy*" 取 tencent-tokenhub（models.dev 没有 tencent 条目）。
 */
export const MAP = {
  "deepseek-v4-flash": "volcengine/deepseek-v4-flash-ga-260731",
  "deepseek-v4.1-flash": "volcengine/deepseek-v4-1-flash-261017", // 1017 版
  "deepseek-v4-pro": "volcengine/deepseek-v4-pro-ga-260813",
  "doubao-seed-2.1-pro": "volcengine/doubao-seed-2-1-pro-260915",
  "glm-5.2": "zai/glm-5.2",
  "glm-5.3": "zai/glm-5.3",
  "glm-5.3-flash": "zai/glm-5.3-flash",
  "glm-5.4": "volcengine-coding-plan/glm-5.4",
  hy3: "tencent-tokenhub/hy3",
  hy4: "tencent-tokenhub/hy4",
  "hy4-flash": "tencent-tokenhub/hy4-flash",
  "kimi-k2.7-code": "moonshotai/kimi-k2.7-code",
  "kimi-k3": "moonshotai/kimi-k3",
  "kimi-k3.1-pro": "moonshotai/kimi-k3.1-pro",
  "MiniMax-M3": "minimax/MiniMax-M3",
  "MiniMax-M3.1-Flash": "minimax/MiniMax-M3.1-Flash",
  "qwen3.7-max": "alibaba-cn/qwen3.7-max",
  "qwen3.7-plus": "alibaba-cn/qwen3.7-plus",
  "qwen3.8-flash": "alibaba-cn/qwen3.8-flash",
  "qwen3.8-max": "alibaba-cn/qwen3.8-max",
  "qwen4-max": "alibaba-cn/qwen4-max",
}

function loadModelsDev(arg) {
  if (arg && arg !== "--fetch") return JSON.parse(readFileSync(arg, "utf8"))
  return fetch("https://models.dev/api.json").then((r) => {
    if (!r.ok) throw new Error(`models.dev answered ${r.status}`)
    return r.json()
  })
}

/** models.dev 条目 → 插件模型元数据 */
export function toMeta(m) {
  const limit = m.limit || {}
  const opts = Array.isArray(m.reasoning_options) ? m.reasoning_options : []
  const efforts = opts.find((o) => o && o.type === "effort" && Array.isArray(o.values))?.values
  const input = (m.modalities && m.modalities.input) || []
  const meta = {}
  if (typeof limit.context === "number") meta.context = limit.context
  if (typeof limit.input === "number") meta.inputLimit = limit.input
  if (typeof limit.output === "number") meta.output = limit.output
  if (typeof m.reasoning === "boolean") meta.reasoning = m.reasoning
  if (efforts && efforts.length) meta.variants = efforts.slice()
  if (input.length) meta.input = input.slice()
  if (typeof m.tool_call === "boolean") meta.toolCall = m.tool_call
  return meta
}

async function main() {
  const [devArg, gwArg] = process.argv.slice(2)
  const dev = await loadModelsDev(devArg)
  const wanted = gwArg
    ? [...new Set(JSON.parse(readFileSync(gwArg, "utf8")).data.map((m) => String(m.id).split("/").pop()))]
    : Object.keys(MAP)

  const table = {}
  const missing = []
  const unknown = []

  for (const name of wanted) {
    const ref = MAP[name]
    if (!ref) {
      missing.push(name)
      continue
    }
    const [pid, mid] = [ref.slice(0, ref.indexOf("/")), ref.slice(ref.indexOf("/") + 1)]
    const entry = (dev[pid] && dev[pid].models && dev[pid].models[mid]) || null
    if (!entry) {
      unknown.push(ref)
      continue
    }
    table[name] = toMeta(entry)
  }

  const lines = [
    "// 由 scripts/gen-model-meta.mjs 从 models.dev 生成，请勿手改。",
    "// 重新生成：node scripts/gen-model-meta.mjs --fetch [gateway-models.json]",
    "// 优先级：插件选项 models > 本表（完整 id > 模型名）> 插件默认值。",
    "",
    "export const MODEL_META = " + JSON.stringify(table, null, 2),
    "",
  ]
  writeFileSync(OUT, lines.join("\n"))

  console.log(`wrote ${OUT}: ${Object.keys(table).length} models`)
  if (missing.length) console.log("未登记（走插件默认值）:", missing.join(", "))
  if (unknown.length) console.log("models.dev 里找不到:", unknown.join(", "))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message || e)
    process.exit(1)
  })
}
