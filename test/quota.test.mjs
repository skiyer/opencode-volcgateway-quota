import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import plugin, { _internal } from "../index.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const MOCK = join(HERE, "..", "mock", "server.mjs")
const PORT = 18000 + Math.floor(Math.random() * 1000)
const BASE = `http://127.0.0.1:${PORT}`
const KEY = "test-key"

let child

async function waitReady(url) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url + "/healthz")
      if (r.ok) return
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error("mock server did not start")
}

test.before(async () => {
  child = spawn(process.execPath, [MOCK, String(PORT)], { stdio: "ignore", env: { ...process.env, MOCK_NEW_BACKEND: "" } })
  await waitReady(BASE)
})

test.after(() => {
  child?.kill()
})

/** 以 mock 网关为地址、给定限额，取回使用钩子的返回值 */
async function usageWith(options, authOverrides) {
  const hooks = await plugin({ magpie: {} }, { baseUrl: BASE, ...options })
  return hooks.auth.usage(async () => ({ type: "api", key: KEY, metadata: {}, ...authOverrides }))
}

test("额度窗口：配置限额时给出 已用 / 限额", async () => {
  const q = await usageWith({ limits: { daily: 150, weekly: 500, monthly: 1000 } })
  assert.equal(q.windows.length, 3)
  assert.deepEqual(q.windows.map((w) => w.name), ["Day", "Week", "Month"])
  for (const w of q.windows) {
    assert.equal(typeof w.amount, "number")
    assert.equal(w.limit > 0, true)
    assert.equal(w.unit, "Credit")
    assert.equal(w.aside, false, "配了限额的窗口要能卡路由")
    assert.match(w.display, /tokens/, "百分比交给 magpie 算，display 只放窗口量")
    assert.doesNotMatch(w.display, /Credit/, "有 amount/limit 时不重复 x / y Credit")
    assert.ok(Date.parse(w.resetsAt) > Date.now(), "重置时间应当在未来")
  }
  assert.equal(q.user, "api-key-demo")
})

test("额度窗口：未配置限额时只报用量、不卡路由", async () => {
  const q = await usageWith({})
  for (const w of q.windows) {
    assert.equal(w.amount, undefined)
    assert.equal(w.limit, undefined)
    assert.equal(w.aside, true)
    assert.match(w.display, /Credit/)
  }
})

test("Credit 估算走 /v1/models 系数（旧后端无行级 credit）", async () => {
  const q = await usageWith({ limits: { daily: 100 } })
  const today = q.windows[0]
  // mock：deepseek 0.6 + glm 0.3 + kimi 0.1，系数 8 / 28 / 100（Credit / 百万 tokens）
  const total = 1_250_000
  const expected = (total * 0.6 * 8 + total * 0.3 * 28 + total * 0.1 * 100) / 1e6
  assert.ok(Math.abs(today.amount - expected) < 0.01, `期望 ${expected}，实际 ${today.amount}`)
})

test("Credit 直读行级 credit（新后端），无需模型系数", () => {
  const rows = [
    { model: "deepseek-v4.1-flash", total_tokens: 3_000_000, credit: 0.42 },
    { model: "glm-5.3", total_tokens: 1_000_000, credit: 0.08 },
    { model: "未在目录里", total_tokens: 900_000, credit: null },
  ]
  assert.equal(Math.round(_internal.creditFromRows(rows, null) * 100) / 100, 0.5)
})

test("Credit 无法计量时返回 null（面板显示 --，不按原价静默计量）", () => {
  const rows = [{ model: "未知模型", total_tokens: 1_000_000 }]
  assert.equal(_internal.creditFromRows(rows, new Map()), null)
})

test("缓存命中率按面板口径显示（比率 ×100）", async () => {
  const q = await usageWith({})
  assert.match(q.windows[0].display, /缓存 35\.0%/)
})

test("限额来自登录时填写的 metadata，优先级高于插件 options", async () => {
  const hooks = await plugin({ magpie: {} }, { baseUrl: BASE, limits: { daily: 1 } })
  const q = await hooks.auth.usage(async () => ({
    type: "api",
    key: KEY,
    metadata: { baseUrl: BASE, dailyCreditLimit: "150", weeklyCreditLimit: "500" },
  }))
  assert.equal(q.windows[0].limit, 150)
  assert.equal(q.windows[1].limit, 500)
  assert.equal(q.windows[2].limit, undefined, "未填的月限额不设限")
  assert.equal(q.windows[2].aside, true)
})

test(`aside: ["day"] 让「每日」只展示、不提醒不卡路由`, async () => {
  const q = await usageWith({ limits: { daily: 300, weekly: 1000, monthly: 2000 }, aside: ["day"] })
  assert.equal(q.windows.length, 3, "窗口仍要显示")
  const [day, week] = q.windows
  assert.equal(day.aside, true)
  assert.equal(day.amount > 0, true, "aside 不影响读数")
  assert.equal(week.aside, false)
})

test(`windows: ["week","month"] 干脆不报「每日」`, async () => {
  const q = await usageWith({ limits: { weekly: 1000, monthly: 2000 }, windows: ["week", "month"] })
  assert.deepEqual(q.windows.map((w) => w.name), ["Week", "Month"])
})

test("windows / aside 也接受逗号字符串，未知值忽略", async () => {
  const q = await usageWith({ limits: { daily: 300, weekly: 1000 }, windows: "day, foo", aside: "foo" })
  assert.deepEqual(q.windows.map((w) => w.name), ["Day"])
  assert.equal(q.windows[0].aside, false, "未知 aside 值忽略，Day 仍参与路由")
})

test("401 时标记账号需要重新登录", async () => {
  const hooks = await plugin({ magpie: {} }, { baseUrl: BASE })
  const q = await hooks.auth.usage(async () => ({ type: "api", key: "wrong-key", metadata: {} }))
  assert.equal(q.windows.length, 0)
  assert.equal(q.signIn, "expired")
  assert.match(q.error, /401/)
})

test("provider.models 读 /v1/models 并补全模型形状", async () => {
  const hooks = await plugin({ magpie: {} }, { baseUrl: BASE })
  const models = await hooks.provider.models({ models: {} }, { auth: { type: "api", key: KEY, metadata: { baseUrl: BASE } } })
  assert.deepEqual(Object.keys(models).sort(), ["deepseek-v4.1-flash", "doubao-seed-2.1-pro", "glm-5.3", "kimi-k3"])
  assert.equal(models["glm-5.3"].tool_call, true)
  assert.ok(models["glm-5.3"].limit.context >= 100000)
})

test("provider.models 顺手把账号名写成网关 consumer（不再显示「API key …末4位」）", async () => {
  const saved = []
  const hooks = await plugin({ magpie: {}, client: { auth: { set: async (arg) => saved.push(arg) } } }, { baseUrl: BASE })
  await hooks.provider.models(
    { models: {} },
    { auth: { type: "api", key: KEY, metadata: { baseUrl: BASE } } },
  )
  await new Promise((r) => setTimeout(r, 20)) // nameAccount 是 fire-and-forget
  assert.equal(saved.length, 1)
  assert.equal(saved[0].path.id, "volceapi")
  assert.equal(saved[0].body.accountId, "api-key-demo")
  assert.equal(saved[0].body.key, KEY, "替换整个 auth 时 key 必须保留")
})

test("usage 把 consumer 写成账号名，已是同名时不重复写", async () => {
  const saved = []
  const hooks = await plugin({ magpie: {}, client: { auth: { set: async (arg) => saved.push(arg) } } }, { baseUrl: BASE, limits: { daily: 300 } })
  await hooks.auth.usage(async () => ({ type: "api", key: KEY, metadata: {} }))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].body.accountId, "api-key-demo")
  await hooks.auth.usage(async () => ({ type: "api", key: KEY, metadata: {}, accountId: "api-key-demo" }))
  assert.equal(saved.length, 1, "同名就不再写")
})

test("模型元数据：options.models 可设上下文 / 输出 / 思考档位，优先级 * < 模型名 < 完整 id", () => {
  const meta = _internal.modelMeta("volcengine/hy4", {
    models: {
      "*": { context: 200_000, reasoning: false },
      hy4: { context: 131_072, reasoning: true, variants: ["low", "medium", "high"] },
      "volcengine/hy4": { output: 8192, input: ["text", "image"] },
    },
  })
  assert.equal(meta.context, 131_072)
  assert.equal(meta.output, 8192)
  assert.equal(meta.reasoning, true)
  assert.deepEqual(Object.keys(meta.variants), ["low", "medium", "high"])
  assert.deepEqual(meta.modalities.input, ["text", "image"])
})

test("模型元数据：未知模型用插件默认值，非法覆盖值被忽略", () => {
  assert.deepEqual(_internal.modelMeta("no-such-model", {}), {})
  assert.deepEqual(_internal.modelMeta("no-such-model", { models: { "no-such-model": { context: -1, variants: [] } } }), {})
  const entry = _internal.modelEntry("no-such-model", null, null, { models: { "no-such-model": { context: 65_536, reasoning: true } } })
  assert.equal(entry.limit.context, 65_536)
  assert.equal(entry.limit.output, 32_000)
  assert.equal(entry.reasoning, true)
})

test("models.dev 生成表：deepseek-v4.1-flash 是 1017 版（1M 上下文 / 384K 输出 / 收图 / 思考档位）", () => {
  const a = _internal.modelEntry("deepseek-v4.1-flash", null, null, {})
  assert.equal(a.limit.context, 1_000_000)
  assert.equal(a.limit.output, 384_000)
  assert.equal(a.reasoning, true)
  assert.deepEqual(a.modalities.input, ["text", "image"])
  assert.deepEqual(Object.keys(a.variants), ["none", "low", "high", "max"])

  // 带上游前缀的同一个模型，结果一致
  const b = _internal.modelEntry("volcengine/deepseek-v4.1-flash", null, null, {})
  assert.deepEqual(b.limit, a.limit)
  assert.deepEqual(Object.keys(b.variants), Object.keys(a.variants))

  // 表里每个模型都有上下文与输出上限
  for (const [id, meta] of Object.entries(_internal.MODEL_META)) {
    assert.equal(typeof meta.context, "number", id)
    assert.equal(typeof meta.output, "number", id)
    assert.equal(typeof meta.reasoning, "boolean", id)
  }
})

test("provider.models 失败时原样返回旧列表（magpie 保留上一份）", async () => {
  const hooks = await plugin({ magpie: {} }, { baseUrl: BASE })
  await assert.rejects(
    hooks.provider.models({ models: {} }, { auth: { type: "api", key: "wrong-key", metadata: {} } }),
    /401/,
  )
})

test("loader：地址去重 /v1，并注入 Bearer", async () => {
  const hooks = await plugin({ magpie: {} }, {})
  const loader = await hooks.auth.loader(async () => ({
    type: "api",
    key: KEY,
    metadata: { baseUrl: BASE + "/v1/" },
  }))
  assert.equal(loader.baseURL, BASE + "/v1")
  assert.equal(loader.apiKey, KEY)
  const r = await loader.fetch(BASE + "/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "glm-5.3", messages: [{ role: "user", content: "ping" }] }),
  })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.equal(body.choices[0].message.content, "pong")
})

test("normalizeBase 容错", () => {
  assert.equal(_internal.normalizeBase("https://a.example/v1/"), "https://a.example")
  assert.equal(_internal.normalizeBase("https://a.example"), "https://a.example")
  assert.equal(_internal.normalizeBase("https://a.example/v1/v1"), "https://a.example/v1")
})

test("nextResets：UTC+8 次日零点 / 下周一 / 下月一日", () => {
  // 2026-11-20 12:00 +08:00（周五）
  const r = _internal.nextResets(Date.UTC(2026, 10, 20, 4, 0, 0))
  assert.equal(r.today, "2026-11-20T16:00:00.000Z") // = 11-21 00:00 +08
  assert.equal(r.week, "2026-11-22T16:00:00.000Z") // = 11-23 00:00 +08（周一）
  assert.equal(r.month, "2026-11-30T16:00:00.000Z") // = 12-01 00:00 +08
  assert.equal(r.monthSpan, 30 * 86400)
})
