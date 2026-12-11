/**
 * opencode-volcgateway-quota — magpie / OpenCode 供应商插件
 *
 * 面向「火山 AI 网关」（火山引擎 API 网关，APIG）的 OpenAI 兼容入口：
 *   - 登录：网关发放的个人 API Key（Authorization: Bearer）
 *   - 转发：/v1/chat/completions（chat completions，@ai-sdk/openai-compatible）
 *   - 模型：GET /v1/models 动态目录（失败时回退内置清单）
 *   - 额度：GET /v1/usage/summary + /v1/usage/by-model，风格与 BlueRegionUsage 面板一致：
 *           窗口 Credit 用量（服务端行级 credit 直读，旧后端按模型目录系数估算）
 *           与用户配置的每日 / 每周 / 每月 Credit 限额对比，得出「已用 / 限额」。
 *           面板原理：额度不是厂商下发的余额，而是「个人 Key 的 token 用量 × 价目 = Credit」
 *           对上限额，故本插件同样只读个人 Key、不接触任何管理级凭证。
 *
 * magpie 自己的钩子：auth.usage（额度窗口）、provider.models（按账号列模型）。
 */

import { readFileSync } from "node:fs"
import { MODEL_META } from "./model-meta.mjs"

/* ------------------------------------------------------------------ */
/* 常量                                                                 */
/* ------------------------------------------------------------------ */

const VERSION = "0.1.0"
const PROVIDER = "volceapi"
const PROVIDER_NAME = "火山 AI 网关"
/** 网关地址：不在仓库里内置任何私有部署地址。
 *  取值优先级见 resolveBaseUrl：登录时填写 > 插件 options > ~/.config/bru-usage/config.json
 *  > 环境变量 BRU_BASE_URL / BRU_GATEWAY_BASE_URL。这里只作为代码里的兜底默认值。 */
const DEFAULT_BASE_URL = (typeof process !== "undefined" && process.env?.BRU_BASE_URL) || ""
const TIMEOUT_MS = 10_000
const UA = `opencode-volcgateway-quota/${VERSION}`

const DEFAULT_CONTEXT = 256_000
const DEFAULT_OUTPUT = 32_000

/** 网关尚未答复 /v1/models 时用来占位的模型清单（可按需改） */
const FALLBACK_MODELS = ["deepseek-v4.1-flash", "glm-5.3", "doubao-seed-2.1-pro", "kimi-k3"]

/** 三个统计窗口：网关按 UTC+8 日历对齐 */
const WINDOWS = [
  { id: "day", key: "today", name: "Day", limitKey: "dailyCreditLimit", span: 86_400 },
  { id: "week", key: "week", name: "Week", limitKey: "weeklyCreditLimit", span: 7 * 86_400 },
  { id: "month", key: "month", name: "Month", limitKey: "monthlyCreditLimit", span: null },
]

/** 窗口偏好：windows 决定报哪几个，aside 决定哪些只展示（不提醒、不参与额度路由） */
function windowPrefs(options, auth) {
  const opts = options || {}
  const meta = auth?.metadata || {}
  const list = (v) =>
    (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [])
      .map((x) => String(x).trim().toLowerCase())
      .filter(Boolean)
  const only = list(pick(meta.windows, opts.windows))
  const aside = list(pick(meta.aside, opts.aside))
  const known = WINDOWS.map((w) => w.id)
  return {
    windows: only.length ? WINDOWS.filter((w) => only.includes(w.id)) : WINDOWS,
    aside: new Set(aside.filter((id) => known.includes(id))),
  }
}

/* ------------------------------------------------------------------ */
/* 小工具                                                               */
/* ------------------------------------------------------------------ */

function pick(...vals) {
  for (const v of vals) {
    if (v !== undefined && v !== null && v !== "") return v
  }
  return undefined
}

function num(v) {
  const n = typeof v === "string" ? Number(v) : v
  return typeof n === "number" && Number.isFinite(n) ? n : null
}

function toLimit(v) {
  const n = num(v)
  return n !== null && n >= 0 ? n : null
}

/** 去尾斜杠，并容错去掉误填的 /v1（与面板 api.js 相同） */
function normalizeBase(raw) {
  return String(raw || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v\d+(\.\d+)?$/, "")
}

function apiKeyOf(auth) {
  if (!auth) return ""
  return String(pick(auth.key, auth.access) || "")
}

/**
 * 限额来源优先级：账号登录时填写 > 插件 options > 环境变量 > 共享用户配置
 * 共享用户配置与 BlueRegionUsage 的 opencode 插件同源（~/.config/bru-usage/config.json），
 * 已经配过那份文件的机器无需重复填写。
 */
function readUserConfig() {
  try {
    const env = (typeof process !== "undefined" && process.env) || {}
    const home = env.XDG_CONFIG_HOME || (env.HOME ? env.HOME + "/.config" : "")
    if (!home) return {}
    const parsed = JSON.parse(readFileSync(home + "/bru-usage/config.json", "utf8"))
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function resolveLimits(auth, options) {
  const env = (typeof process !== "undefined" && process.env) || {}
  const opts = options || {}
  const meta = auth?.metadata || {}
  const file = readUserConfig()
  const optsLimits = opts.limits || {}
  const out = {}
  const sources = {
    dailyCreditLimit: ["daily", "dailyCreditLimit", "DAILY_CREDIT_LIMIT"],
    weeklyCreditLimit: ["weekly", "weeklyCreditLimit", "WEEKLY_CREDIT_LIMIT"],
    monthlyCreditLimit: ["monthly", "monthlyCreditLimit", "MONTHLY_CREDIT_LIMIT"],
  }
  for (const [key, [oKey, cKey, envKey]] of Object.entries(sources)) {
    out[key] =
      toLimit(pick(meta[key], meta[oKey], optsLimits[oKey], opts[key], file[key], file[oKey], env[envKey], env["BRU_" + envKey])) ??
      null
  }
  return out
}

/** 网关地址：账号登录时填写 > 插件 options > 环境变量 > 内置默认 */
function resolveBaseUrl(auth, options) {
  const env = (typeof process !== "undefined" && process.env) || {}
  const opts = options || {}
  const meta = auth?.metadata || {}
  const file = readUserConfig()
  return normalizeBase(
    pick(meta.baseUrl, meta.gatewayBaseUrl, opts.baseUrl, opts.gatewayBaseUrl, file.baseUrl, file.gatewayBaseUrl, env.BRU_BASE_URL, env.BRU_GATEWAY_BASE_URL, DEFAULT_BASE_URL),
  )
}

/* ------------------------------------------------------------------ */
/* 网关请求                                                             */
/* ------------------------------------------------------------------ */

async function getJson(base, path, key, params) {
  const url = new URL(base + path)
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
    }
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  let resp
  try {
    resp = await fetch(url.toString(), {
      method: "GET",
      headers: { authorization: `Bearer ${key}`, "user-agent": UA, accept: "application/json" },
      signal: ctrl.signal,
    })
  } catch (e) {
    const err = new Error(e?.name === "AbortError" ? `请求超时（${TIMEOUT_MS / 1000} 秒）：${url.pathname}` : `网络失败：${e?.message || e}`)
    err.status = null
    throw err
  } finally {
    clearTimeout(timer)
  }

  const text = await resp.text().catch(() => "")
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }

  if (!resp.ok) {
    const err = new Error(
      resp.status === 401
        ? "网关拒绝了这个 API Key（401）"
        : resp.status === 403
          ? "API Key 有效但被限制访问（403），可能已临时封禁"
          : `网关返回错误（HTTP ${resp.status}）`,
    )
    err.status = resp.status
    // 保留 HTTP 状态语义，附上网关原话（面板同样把网关 message 放在首位）
    if (body?.error?.message) err.message = `${err.message}：${body.error.message}`
    throw err
  }
  if (!body || typeof body !== "object") {
    const err = new Error("响应不是合法 JSON")
    err.status = resp.status
    throw err
  }
  return body
}

/* ------------------------------------------------------------------ */
/* Credit 估算（对齐 BlueRegionUsage 面板口径）                          */
/* ------------------------------------------------------------------ */

/** 模型目录：id → { credit, creditHistory: [{from, credit}] } */
function catalogFromModels(resp) {
  const out = new Map()
  for (const m of Array.isArray(resp?.data) ? resp.data : []) {
    if (!m || typeof m.id !== "string") continue
    const hist = []
    if (Array.isArray(m.credit_history)) {
      for (const e of m.credit_history) {
        if (e && typeof e.from === "string" && typeof e.credit === "number") hist.push({ from: e.from, credit: e.credit })
      }
      hist.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
    }
    out.set(m.id, { id: m.id, credit: num(m.credit), creditHistory: hist })
  }
  return out
}

/** 某天生效的系数（区间语义 [from, 下一条 from)） */
function creditOn(entry, dateStr) {
  if (!entry) return null
  if (entry.creditHistory.length && dateStr) {
    let v = null
    for (const e of entry.creditHistory) {
      if (e.from <= dateStr) v = e.credit
      else break
    }
    return v
  }
  return entry.credit
}

/** 单模型 Credit：优先逐日分段，其次总量 × 当前系数 */
function modelCredit(row, catalog) {
  const entry = catalog?.get(row?.model)
  if (!entry) return null
  if (Array.isArray(row.daily) && row.daily.length) {
    let sum = 0
    let has = false
    for (const d of row.daily) {
      const c = creditOn(entry, d?.date)
      if (c === null) continue
      has = true
      sum += ((num(d.total_tokens) || 0) * c) / 1e6
    }
    return has ? sum : null
  }
  const c = creditOn(entry, null)
  return c === null ? null : ((num(row.total_tokens) || 0) * c) / 1e6
}

/**
 * 窗口 Credit：
 *  1) 新后端：by-model 行级 credit（服务端按当日折后价计量）直读求和；
 *  2) 旧后端：无行级 credit 时，用 /v1/models 的系数按模型估算；
 *  3) 都没有：null（面板显示 "--"，不静默按原价计量）。
 */
function creditFromRows(rows, catalog) {
  let direct = 0
  let hasDirect = false
  for (const r of rows) {
    const c = num(r?.credit)
    if (c !== null) {
      hasDirect = true
      direct += c
    }
  }
  if (hasDirect) return direct
  if (!catalog) return null
  let sum = 0
  let has = false
  for (const r of rows) {
    const v = modelCredit(r, catalog)
    if (v !== null) {
      has = true
      sum += v
    }
  }
  return has ? sum : null
}

/* ------------------------------------------------------------------ */
/* 展示格式化                                                           */
/* ------------------------------------------------------------------ */

/** token 缩写（对齐面板 format.abbrev 的 intl 风格：K / M / B） */
function fmtTokens(n) {
  if (n === null) return null
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}

/** Credit 两位小数，千分位；极小值显示 <0.01（对齐面板 format.credit） */
function fmtCredit(n) {
  if (n === null) return null
  if (n > 0 && n < 0.01) return "<0.01"
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 各窗口下次重置时间（网关按 UTC+8 日历对齐：次日 0 点 / 下周一 0 点 / 下月 1 日 0 点） */
function nextResets(now = Date.now()) {
  const TZ = 8 * 3_600_000
  const t = new Date(now + TZ) // 用 UTC 字段读北京时间
  const day = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())
  const tomorrow = day + 86_400_000
  const dow = new Date(day).getUTCDay() // 0 = 周日
  const toMonday = (8 - dow) % 7 || 7
  const monday = day + toMonday * 86_400_000
  const month = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)
  const daysInMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  return {
    today: new Date(tomorrow - TZ).toISOString(),
    week: new Date(monday - TZ).toISOString(),
    month: new Date(month - TZ).toISOString(),
    monthSpan: daysInMonth * 86_400,
  }
}

/* ------------------------------------------------------------------ */
/* 数据抓取                                                             */
/* ------------------------------------------------------------------ */

async function fetchWindow(base, key, windowKey) {
  const [summary, byModel] = await Promise.all([
    getJson(base, "/v1/usage/summary", key, { window: windowKey }),
    getJson(base, "/v1/usage/by-model", key, { window: windowKey }).catch(() => null),
  ])
  return {
    consumer: String(summary?.consumer || ""),
    data: summary?.data || null,
    rows: Array.isArray(byModel?.data) ? byModel.data : null,
  }
}

function buildWindow(spec, resets, limits, fetched, catalog, forcedAside) {
  const limit = limits[spec.limitKey]
  const credit = fetched?.rows ? creditFromRows(fetched.rows, catalog) : null
  const summary = fetched?.data || null
  const tokens = num(summary?.total_tokens)
  const requestCount = num(summary?.request_count)
  const cacheRate = num(summary?.cache_hit_rate)
  // 网关给的是比率（0..1，同面板 format.hitRate ×100）；兼容已给百分比的后端
  const cachePct = cacheRate === null ? null : cacheRate <= 1 ? cacheRate * 100 : cacheRate

  // 展示风格对齐 magpie 里的订阅供应商：百分比由 magpie 依 amount/limit 自己算，
  // display 只放「窗口量」这类补充信息，不再重复「x / y Credit」。
  const parts = []
  if (limit === null || credit === null) {
    if (credit !== null) parts.push(`${fmtCredit(credit)} Credit`)
    else parts.push("Credit 暂不可计量")
  }
  if (tokens !== null) parts.push(`${fmtTokens(tokens)} tokens`)
  if (requestCount !== null) parts.push(`${Math.round(requestCount)} req`)
  if (cachePct !== null) parts.push(`缓存 ${cachePct.toFixed(1)}%`)

  const win = {
    name: spec.name,
    resetsAt: resets[spec.key],
    span: spec.span ?? resets.monthSpan,
    display: parts.length ? parts.join(" · ") : "暂无用量数据",
    // 有读数才算「卡额度」的窗口；只配了限额但读不到用量时不让它阻塞路由；
    // forcedAside（默认额度之外的显示型窗口）只展示，不提醒、不参与额度路由
    aside: Boolean(forcedAside) || limit === null || credit === null,
  }
  if (credit !== null && limit !== null && limit > 0) {
    win.amount = Number(credit.toFixed(4))
    win.limit = limit
    win.unit = "Credit"
  }
  return win
}

/** 账号名：网关 consumer（如 api-key-xxxxxxx）。/v1/models 不一定回显，回退问一次 summary */
async function fetchConsumer(base, key, modelsResp) {
  const fromModels = modelsResp && typeof modelsResp.consumer === "string" ? modelsResp.consumer.trim() : ""
  if (fromModels) return fromModels
  try {
    const summary = await getJson(base, "/v1/usage/summary", key, { window: "today" })
    return typeof summary?.consumer === "string" ? summary.consumer.trim() : ""
  } catch {
    return ""
  }
}

/**
 * 把网关的 consumer 写成这个账号的名字（magpie 依次用 accountId / metadata.email / email 命名账号，
 * 都没有时只会显示「API key …末4位」）。写失败不影响用量与转发，只是名字退回去。
 */
async function nameAccount(client, auth, consumer) {
  if (!consumer || !auth || auth.accountId === consumer) return
  try {
    await client?.auth?.set?.({ path: { id: PROVIDER }, body: { ...auth, accountId: consumer } })
  } catch {
    /* 只影响显示名 */
  }
}

/* ------------------------------------------------------------------ */
/* 模型形状                                                             */
/* ------------------------------------------------------------------ */

/** variants 可写数组（["low","medium","high"]）或对象（{low:{}}） */
function normalizeVariants(v) {
  if (!v) return undefined
  if (Array.isArray(v)) {
    const out = {}
    for (const n of v) if (typeof n === "string" && n.trim()) out[n.trim()] = {}
    return Object.keys(out).length ? out : undefined
  }
  if (typeof v === "object") return Object.keys(v).length ? v : undefined
  return undefined
}

/**
 * 每个模型的元数据。来源三层，后者覆盖前者：
 *   1. model-meta.mjs —— 从 models.dev 生成的表（上下文 / 输出上限 / 是否思考 / 思考档位 / 收图）
 *   2. 插件选项 models —— 想「等同于另一个模型」就在这里写同一组数字
 *   3. 供应商已有定义 → 插件默认值（见 modelEntry）
 * 键三种写法，优先级 `*` < 模型名（去掉厂商前缀） < 完整 id。
 */
function modelMeta(id, options) {
  const family = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id
  const known = MODEL_META[id] || MODEL_META[family] || {}
  const specs = (options && options.models) || {}
  const spec = { ...(specs["*"] || {}), ...(specs[family] || {}), ...(specs[id] || {}) }

  const meta = { ...known }
  const ctx = toLimit(spec.context)
  if (ctx !== null) meta.context = ctx
  const inputLimit = toLimit(spec.inputLimit)
  if (inputLimit !== null) meta.inputLimit = inputLimit
  const out = toLimit(spec.output)
  if (out !== null) meta.output = out
  if (typeof spec.reasoning === "boolean") meta.reasoning = spec.reasoning
  if (typeof spec.toolCall === "boolean") meta.toolCall = spec.toolCall
  const variants = normalizeVariants(spec.variants)
  if (variants) meta.variants = variants
  else if (known.variants) meta.variants = normalizeVariants(known.variants)
  const input = Array.isArray(spec.input) ? spec.input.filter((x) => typeof x === "string" && x.trim()) : null
  if (input && input.length) meta.modalities = { input }
  else if (Array.isArray(known.input) && known.input.length) meta.modalities = { input: known.input }
  return meta
}

/** 组装一个模型：插件选项 > 供应商已有定义 > 插件默认值 */
function modelEntry(id, prev, apiName, options) {
  const base = prev && typeof prev === "object" ? { ...prev } : {}
  const meta = modelMeta(id, options)
  const name = base.name || (typeof apiName === "string" && apiName.trim()) || id
  const limit = {
    context: meta.context ?? base.limit?.context ?? DEFAULT_CONTEXT,
    output: meta.output ?? base.limit?.output ?? DEFAULT_OUTPUT,
  }
  if (meta.inputLimit ?? base.limit?.input) limit.input = meta.inputLimit ?? base.limit.input

  const input = (meta.modalities ?? base.modalities ?? { input: ["text"] }).input || ["text"]
  const reasoning = meta.reasoning ?? base.reasoning ?? false
  const toolCall = meta.toolCall ?? base.tool_call ?? true
  const can = (name) => input.includes(name)

  return {
    ...base,
    name,
    limit,
    // OpenCode 的 config 钩子形状
    tool_call: toolCall,
    reasoning,
    variants: meta.variants ?? base.variants,
    modalities: { input },
    // provider.models 钩子交给 magpie 的 OpenCode Model 形状（magpie 读的是 capabilities）
    capabilities: {
      reasoning,
      toolcall: toolCall,
      attachment: can("image") || can("audio") || can("video") || can("pdf"),
      input: {
        text: can("text") || true,
        image: can("image"),
        audio: can("audio"),
        video: can("video"),
        pdf: can("pdf"),
      },
    },
  }
}

/* ------------------------------------------------------------------ */
/* 插件                                                                 */
/* ------------------------------------------------------------------ */

export default async function VolcGatewayQuotaPlugin(input, options) {
  const client = input?.client

  return {
    /* ---------- 供应商声明（??= 不覆盖用户已配置的项） ---------- */
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: "@ai-sdk/openai-compatible", // chat completions
        ...(DEFAULT_BASE_URL ? { api: DEFAULT_BASE_URL + "/v1" } : {}),
        models: Object.fromEntries(FALLBACK_MODELS.map((id) => [id, modelEntry(id, null, null, options)])),
      }
    },

    /* ---------- 按账号列模型 ---------- */
    provider: {
      id: PROVIDER,
      async models(provider, { auth } = {}) {
        const key = apiKeyOf(auth)
        if (!key) return provider.models // 未登录：保留 config 给出的清单
        const base = resolveBaseUrl(auth, options)
        const resp = await getJson(base, "/v1/models", key) // 失败则抛错，magpie 保留上一份列表
        if (auth && !auth.accountId) void nameAccount(client, auth, await fetchConsumer(base, key, resp))
        const list = Array.isArray(resp?.data) ? resp.data : []
        if (!list.length) return provider.models
        const out = {}
        for (const m of list) {
          const id = typeof m?.id === "string" ? m.id.trim() : ""
          if (!id) continue
          out[id] = modelEntry(id, provider.models?.[id], m?.name, options)
        }
        return Object.keys(out).length ? out : provider.models
      },
    },

    /* ---------- 登录与转发 ---------- */
    auth: {
      provider: PROVIDER,
      methods: [
        {
          type: "api",
          label: "网关 API Key",
          placeholder: "sk-… / api-key-…",
          prompts: [
            {
              type: "text",
              key: "baseUrl",
              message: "网关地址（必填，如 https://<网关>.apigateway-cn-beijing.volceapi.com）",
              placeholder: "https://<网关>.apigateway-cn-beijing.volceapi.com",
            },
            {
              type: "text",
              key: "dailyCreditLimit",
              message: "每日 Credit 限额（留空 = 不设限）",
              placeholder: "如 150",
              validate: (v) => (v === "" || v === undefined || (Number(v) >= 0 && Number.isFinite(Number(v))) ? undefined : "请填数字，或留空"),
            },
            {
              type: "text",
              key: "weeklyCreditLimit",
              message: "每周 Credit 限额（留空 = 不设限）",
              placeholder: "如 500",
              validate: (v) => (v === "" || v === undefined || (Number(v) >= 0 && Number.isFinite(Number(v))) ? undefined : "请填数字，或留空"),
            },
            {
              type: "text",
              key: "monthlyCreditLimit",
              message: "每月 Credit 限额（留空 = 不设限）",
              placeholder: "如 1000",
              validate: (v) => (v === "" || v === undefined || (Number(v) >= 0 && Number.isFinite(Number(v))) ? undefined : "请填数字，或留空"),
            },
          ],
        },
      ],

      /** 每个请求：Bearer 个人的网关 Key，地址取该账号登录时填的网关 */
      async loader(getAuth) {
        const auth = await getAuth()
        const key = apiKeyOf(auth)
        const base = resolveBaseUrl(auth, options)
        if (!base) throw new Error("未配置网关地址：请 magpie plugin login volceapi 时填写，或设置 baseUrl / BRU_BASE_URL")
        return {
          baseURL: base + "/v1",
          apiKey: key,
          headers: { "user-agent": UA },
          async fetch(input, init) {
            const headers = new Headers(init?.headers || {})
            if (key && !headers.has("authorization")) headers.set("authorization", `Bearer ${key}`)
            headers.set("user-agent", UA)
            return fetch(input, { ...init, headers })
          },
        }
      },

      /**
       * 额度：与 BlueRegionUsage 面板同源的个人用量口径
       *   日/周/月 Credit 用量（估算）× 用户配置限额
       */
      async usage(getAuth) {
        const auth = await getAuth()
        const key = apiKeyOf(auth)
        const base = resolveBaseUrl(auth, options)
        const limits = resolveLimits(auth, options)

        if (!key) return { windows: [], error: `未登录：请先 magpie plugin login ${PROVIDER}` }
        if (!base) return { windows: [], error: "未配置网关地址：请在登录时填写 baseUrl，或设置 BRU_BASE_URL" }

        const resets = nextResets()
        const prefs = windowPrefs(options, auth)
        const specs = prefs.windows.length ? prefs.windows : WINDOWS
        const catalogPromise = getJson(base, "/v1/models", key)
          .then(catalogFromModels)
          .catch(() => null)

        const settled = await Promise.all(
          specs.map(async (spec) => {
            try {
              return { spec, ok: true, value: await fetchWindow(base, key, spec.key) }
            } catch (e) {
              return { spec, ok: false, error: e }
            }
          }),
        )

        const catalog = await catalogPromise
        const firstError = settled.find((s) => !s.ok)?.error
        const oks = settled.filter((s) => s.ok)

        if (!oks.length) {
          const err = firstError || new Error("读取用量失败")
          const out = { windows: [], error: err.message || String(err) }
          if (err.status === 401) out.signIn = "expired"
          return out
        }

        const consumer = oks.find((s) => s.value.consumer)?.value.consumer || ""
        await nameAccount(client, auth, consumer)
        const out = {
          windows: oks.map((s) => buildWindow(s.spec, resets, limits, s.value, catalog, prefs.aside.has(s.spec.id))),
          readAt: new Date().toISOString(),
        }
        if (consumer) out.user = consumer
        if (firstError) out.error = `部分窗口读取失败：${firstError.message || firstError}`
        return out
      },
    },
  }
}

/* 供 node --test 使用；不是插件函数，magpie 不会把它当钩子调用 */
export const _internal = {
  VERSION,
  MODEL_META,
  PROVIDER,
  DEFAULT_BASE_URL,
  normalizeBase,
  resolveLimits,
  windowPrefs,
  resolveBaseUrl,
  catalogFromModels,
  creditOn,
  modelCredit,
  creditFromRows,
  nextResets,
  fmtTokens,
  fmtCredit,
  apiKeyOf,
  modelEntry,
  modelMeta,
  normalizeVariants,
}
