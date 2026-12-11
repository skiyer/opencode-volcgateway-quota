/**
 * 本地 mock：模拟「火山 AI 网关」的 OpenAI 兼容入口与个人用量接口
 * 用于在沙箱里验证本插件（不接触真实网关、不需要真实 Key）。
 *
 *   node mock/server.mjs 8099           # 旧后端：by-model 无行级 credit，插件按 /v1/models 系数估算
 *   MOCK_NEW_BACKEND=1 node mock/server.mjs 8099   # 新后端：by-model 行级 credit 直读
 *   MOCK_KEY=test-key 认证用 Key（默认 test-key）
 */

import { createServer } from "node:http"

const PORT = Number(process.argv[2] || process.env.PORT || 8099)
const KEY = process.env.MOCK_KEY || "test-key"
const NEW_BACKEND = process.env.MOCK_NEW_BACKEND === "1"

/** id → Credit 系数（Credit / 百万 tokens），仅旧后端估算用 */
const MODELS = [
  { id: "deepseek-v4.1-flash", credit: 8 },
  { id: "glm-5.3", credit: 28 },
  { id: "doubao-seed-2.1-pro", credit: 30 },
  { id: "kimi-k3", credit: 100 },
]

/** 各窗口的用量规模（tokens），按模型拆分 */
const WINDOWS = {
  today: { total: 1_250_000, req: 42 },
  week: { total: 9_800_000, req: 310 },
  month: { total: 31_900_000, req: 1120 },
}

const SPLIT = [
  { model: "deepseek-v4.1-flash", share: 0.6, cachedRatio: 0.45 },
  { model: "glm-5.3", share: 0.3, cachedRatio: 0.2 },
  { model: "kimi-k3", share: 0.1, cachedRatio: 0.1 },
]

function daysAgo(n) {
  const d = new Date(Date.now() + 8 * 3600e3 - n * 86400e3)
  return d.toISOString().slice(0, 10)
}

function summaryFor(windowKey) {
  const w = WINDOWS[windowKey] || WINDOWS.today
  const req_tokens = Math.round(w.total * 0.8)
  const cached_tokens = Math.round(req_tokens * 0.35)
  const rsp_tokens = w.total - req_tokens
  return {
    consumer: "api-key-demo",
    window: windowKey,
    data: {
      req_tokens,
      rsp_tokens,
      total_tokens: w.total,
      cached_tokens,
      cache_hit_rate: Number((cached_tokens / req_tokens).toFixed(4)),
      request_count: w.req,
    },
    compare: { window: "yesterday", req_tokens: 1, rsp_tokens: 1, cached_tokens: 1, request_count: 1 },
  }
}

function byModelFor(windowKey) {
  const w = WINDOWS[windowKey] || WINDOWS.today
  const days = windowKey === "today" ? 1 : windowKey === "week" ? 7 : 30
  const data = SPLIT.map(({ model, share, cachedRatio }) => {
    const total = Math.round(w.total * share)
    const cached = Math.round(total * 0.8 * cachedRatio)
    // 逐日明细：均分到每一天，余数落最后一天，保证 Σ daily.total_tokens === 窗口总量
    const per = Math.floor(total / Math.max(days, 1))
    const daily = Array.from({ length: days }, (_, i) => {
      const d = i === days - 1 ? total - per * (days - 1) : per
      return { date: daysAgo(days - 1 - i), req_tokens: Math.round(d * 0.8), rsp_tokens: d - Math.round(d * 0.8), cached_tokens: Math.round(d * 0.8 * cachedRatio), total_tokens: d }
    })
    const row = {
      model,
      req_tokens: Math.round(total * 0.8),
      rsp_tokens: total - Math.round(total * 0.8),
      cached_tokens: cached,
      total_tokens: total,
      request_count: Math.round(w.req * share),
      share: Number((share * 100).toFixed(2)),
      daily,
    }
    if (NEW_BACKEND) {
      // 新后端：服务端已按当日折后价算好窗口 Credit 与分项
      row.credit = Number(((total / 1e6) * (MODELS.find((m) => m.id === model)?.credit || 0) * 0.9).toFixed(4))
      row.credit_breakdown = { input: row.credit * 0.5, cached: row.credit * 0.2, output: row.credit * 0.3 }
    }
    return row
  })
  return { object: "list", window: windowKey, data }
}

function send(res, status, body, headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body)
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers })
  res.end(text)
}

function completion(reqBody, stream) {
  const model = reqBody?.model || "deepseek-v4.1-flash"
  const text = "pong"
  if (!stream) {
    return {
      id: "chatcmpl-mock",
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14 },
    }
  }
  const chunk = (delta, finish = null) => ({
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })
  return (
    `data: ${JSON.stringify(chunk({ role: "assistant", content: text }))}\n\n` +
    `data: ${JSON.stringify(chunk({}, "stop"))}\n\n` +
    `data: ${JSON.stringify({ ...chunk({}), choices: [], usage: { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14 } })}\n\n` +
    "data: [DONE]\n\n"
  )
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const auth = req.headers["authorization"] || ""

  if (url.pathname === "/healthz") return send(res, 200, { ok: true, newBackend: NEW_BACKEND })

  if (auth !== `Bearer ${KEY}`) return send(res, 401, { error: { message: "Consumer authentication failed.", type: "unauthorized" } })

  if (req.method === "GET" && url.pathname === "/v1/models") {
    return send(res, 200, {
      object: "list",
      consumer: "api-key-demo",
      data: MODELS.map((m) => ({
        id: m.id,
        object: "model",
        created: 1_700_000_000,
        owned_by: "volcengine",
        credit: m.credit,
        credit_history: [{ from: "2026-07-01", credit: m.credit }],
      })),
    })
  }

  if (req.method === "GET" && url.pathname === "/v1/usage/summary") {
    return send(res, 200, summaryFor(url.searchParams.get("window") || "today"))
  }

  if (req.method === "GET" && url.pathname === "/v1/usage/by-model") {
    return send(res, 200, byModelFor(url.searchParams.get("window") || "today"))
  }

  if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
    let raw = ""
    req.on("data", (c) => (raw += c))
    req.on("end", () => {
      let body = {}
      try {
        body = JSON.parse(raw || "{}")
      } catch {
        /* ignore */
      }
      const stream = body?.stream === true
      const out = completion(body, stream)
      if (stream) {
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" })
        res.end(out)
      } else {
        send(res, 200, out)
      }
    })
    return
  }

  send(res, 404, { error: { message: `mock: ${req.method} ${url.pathname} not found` } })
})

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock gateway on http://127.0.0.1:${PORT}  (key: ${KEY}, new backend: ${NEW_BACKEND})`)
})
