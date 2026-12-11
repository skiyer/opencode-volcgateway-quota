# opencode-volcgateway-quota

[magpie](https://usemagpie.ai/docs/zh/plugins) / OpenCode 供应商插件：把**火山 AI 网关**（火山引擎 API 网关，APIG）当成一个供应商接入，用自己的**个人 API Key** 查自己的**额度**。

- **转发**：OpenAI 兼容 `POST /v1/chat/completions`（`@ai-sdk/openai-compatible`）
- **模型**：`GET /v1/models` 动态目录（按账号列，失败时回退内置清单）
- **额度**：`GET /v1/usage/summary` + `GET /v1/usage/by-model`，按「Credit 用量 / 用户配置的限额」给出**今日 / 本周 / 本月**三个窗口，显示在 magpie 的账号行、`magpie quota` 和网关的 `GET /v1/magpie/quotas`

额度口径与 [BlueRegionUsage](https://gitcode.com/solcao/BlueRegionUsage) 面板（`panel/`）一致：**额度不是厂商下发的余额，而是「个人 Key 的 token 用量 × 当日价目 = Credit」对着自己的限额**。所以插件只需要个人推理 Key，不接触任何管理级凭证。

```
magpie quota
  volceapi · api-key-xxxxxxx (API key …abcd)  subscription
    Day   0% (8.2M tokens · 112 req · 缓存 98.0%)   ↻6h22m tomorrow 00:00
    Week  2% (441.9M tokens · 1520 req · 缓存 97.8%) ↻2d6h Mon 00:00
    Month 2% (984.6M tokens · 4830 req · 缓存 98.3%) ↻10d6h Dec 1 00:00
```

窗口名与展示风格对齐 magpie 里的订阅供应商（`5h 37% ↻59m` 那种）：**百分比由 magpie 依 `amount/limit` 自己算**，`display` 只放窗口量（tokens / 请求数 / 缓存命中率），不重复 `x / y Credit`。

## 安装

**文件夹（开发 / 自用）**

```bash
magpie plugin add /path/to/opencode-volcgateway-quota
```

**npm**

```bash
magpie plugin add opencode-volcgateway-quota
```

OpenCode 也能直接用：把它加进 `opencode.json` 的 `plugins`（它就是一个 OpenCode v1 供应商插件），只是 OpenCode 会忽略 `auth.usage`，看不到额度窗口。

## 登录

```bash
magpie plugin login volceapi
```

依次问你：

| 问题 | 说明 |
| --- | --- |
| 网关 API Key | 网关发给你的个人 Key（`Authorization: Bearer`），保存在 `plugin-auth.json`（600） |
| 网关地址 | 火山 AI 网关地址（形如 `https://<网关>.apigateway-cn-beijing.volceapi.com`）；本仓库不内置任何具体部署地址，必须填写 |
| 每日 / 每周 / 每月 Credit 限额 | 留空 = 不设限，见下节（示例：300 / 1000 / 2000） |

登录完成后 `magpie provider test volceapi` 会发一个很小的请求验证转发，`magpie quota` 验证额度钩子。

**账号名自动取网关的 consumer**：magpie 给插件账号命名时依次看 `accountId` / `metadata.email` / `email`，都没有只会显示「API key …末 4 位」。所以插件在第一次读模型或读额度时，把 `/v1/models`（不回显时退回 `/v1/usage/summary`）返回的 `consumer`（如 `api-key-xxxxxxx`，也就是面板里的 `consumer`）通过 `client.auth.set` 写成这个账号的 `accountId`——供应商行就显示 `● signed in as api-key-xxxxxxx`，同一把 Key 的账号一眼能对上。写入只替换 `plugin-auth.json` 里这个账号的登录信息，`key` 与 `metadata` 原样保留；写失败只影响显示名。

## 限额（额度分母）从哪里来

网关只提供**用量**，不提供「总额度」，所以限额由用户配置。取值优先级从高到低：

1. **登录时填写**（存在账号的 `metadata.dailyCreditLimit` / `weeklyCreditLimit` / `monthlyCreditLimit`，改限额重新 `login` 即可）
2. **插件 options**

   ```bash
   magpie plugin options opencode-volcgateway-quota '{"limits":{"daily":300,"weekly":1000,"monthly":2000}}'
   # 或 {"baseUrl":"https://other-gateway.example.com"}
   ```

3. **共享用户配置** `~/.config/bru-usage/config.json`（与 BlueRegionUsage 的 opencode 插件同源，key 名 `apiKey` / `dailyCreditLimit` / `weeklyCreditLimit` / `monthlyCreditLimit` / `baseUrl`）——已经配过那份文件的机器不用重复填
4. **环境变量** `BRU_DAILY_CREDIT_LIMIT` / `BRU_WEEKLY_CREDIT_LIMIT` / `BRU_MONTHLY_CREDIT_LIMIT`、`BRU_BASE_URL` / `BRU_GATEWAY_BASE_URL`

配了限额的窗口会参与 magpie 的额度路由（用完即降权 / 切换），没配的窗口 `aside: true`，只展示、不卡路由。

## 模型元数据（从 models.dev 来）

网关的 `GET /v1/models` 只有 `id` / `name` / `credit`，没有上下文、输出上限、是否思考、思考档位。插件里带一张 `model-meta.mjs`，是**从 models.dev 生成**的（21 个模型，网关 31 个 id 全部覆盖，带前缀的如 `baidu/…`、`moonshot/…` 与去前缀的同名模型一致）：

| 模型 | 上下文 | 输出 | 收图 | 思考档位 |
| --- | --- | --- | --- | --- |
| deepseek-v4.1-flash（**1017 版**，取自 `volcengine/deepseek-v4-1-flash-261017`） | 1,000,000 | 384,000 | text+image | none / low / high / max |
| deepseek-v4-flash / v4-pro | 1,000,000 | 384,000 | text | none / low / high / max |
| doubao-seed-2.1-pro | 1,024,000 | 256,000 | text+image+video | none / low / medium / high |
| glm-5.2 / 5.3 / 5.3-flash / 5.4 | 1,000,000 | 131,072 | 视模型 | 见 `model-meta.mjs` |
| kimi-k3 / k3.1-pro / k2.7-code | 1,048,576 / 262,144 | 1,048,576 / 262,144 | text+image+video | low / high / max |
| hy3 / hy4 / hy4-flash | 256,000 / 1,048,576 | 128,000 / 65,536 | text(+image) | none / low / high（hy4 只有 none / high） |
| MiniMax-M3 / M3.1-Flash | 1,000,000 | 524,288 | text+image+video | M3 无档位 / M3.1 五档 |
| qwen3.7-max / 3.7-plus / 3.8-flash / 3.8-max / qwen4-max | 1,000,000 | 131,072 / 262,144 | 视模型 | 见 `model-meta.mjs` |

来源：火山托管的模型取 models.dev 的 `volcengine` 条目（带日期的，`deepseek-v4.1-flash` → `deepseek-v4-1-flash-261017`，即 1017 版）；第三方模型取各家官方条目（`zai` / `moonshotai` / `alibaba-cn` / `minimax`），`hy*` 取 `tencent-tokenhub`（models.dev 没有 `tencent` 条目）。

重新生成（`scripts/gen-model-meta.mjs` 里有映射表 `MAP`，可自己改）：

```bash
curl -s https://<网关>/v1/models -H "Authorization: Bearer $KEY" > /tmp/gw-models.json
node scripts/gen-model-meta.mjs --fetch /tmp/gw-models.json   # 只生成网关实际列出的模型
node scripts/gen-model-meta.mjs --fetch                       # 或生成 MAP 里全部登记项
```

优先级：**插件选项 `models` > `model-meta.mjs` > 插件默认值（256K / 32K，非思考）**。所以表里的值不满意，用下一节的 `models` 选项覆盖即可，不用改代码。

## 模型上下文 / 思考档位（为什么模型设置里改不了）

magpie 的「模型设置」里那些字段，对**插件供应商**是不生效的：模型定义由插件在 `provider.models` 里产出，每次列模型都会重建，magpie 以插件给的为准。实测：`magpie provider set volceapi context.hy4=128k` 会返回 `✓ saved` 并写进 `providers.json` 的 `contexts`，但 magpie 报出来的 `hy4` 仍是插件给的 256000；社区插件 `opencode-zen-free` 一样（写 64k，仍报 200000）。所以这不是本插件的问题，是插件供应商的统一处理。

而网关的 `GET /v1/models` 只有 `id` / `name` / `credit`，没有上下文长度、也没有推理档位，插件也无从自动得知。于是这些数字只能由插件声明——现在可以用插件选项按模型覆盖：

```bash
magpie plugin options opencode-volcgateway-quota '{
  "limits": {"daily": 300, "weekly": 1000, "monthly": 2000},
  "aside": ["day"],
  "models": {
    "hy4":                {"context": 131072, "output": 65536, "reasoning": true,
                            "variants": ["low", "medium", "high"], "input": ["text"]},
    "volcengine/glm-5.3": {"context": 200000, "reasoning": true, "variants": {"low": {}, "high": {}}},
    "*":                  {"context": 256000}
  }
}'
```

- 键三种写法，优先级 `*` < 模型名（去掉 `厂商/` 前缀）< 完整 id，所以能「全供应商一个默认 + 个别模型单设」
- `context` / `output`：上下文窗口与回复上限（token）
- `reasoning`：是否思考模型；`variants`：思考档位，可写数组（`["low","medium","high"]`）或对象（`{"low":{}}`），档位名会原样给 agent 选
- `input`：`["text"]` / `["text","image"]`，决定模型是否收图
- 想「等同于另一个模型」，就把另一个模型的这几个数字抄过来（模型的 `限`/思考档位看对方供应商的模型设置）
- ⚠️ `magpie plugin options` 整体替换 options，改的时候记得把 `limits`（以及 `aside` / `windows`）一起带上

## 静音某个窗口（比如「每日」）

magpie 的额度提醒只有**全局一个百分比阈值**（`magpie quota alert off|90`，`magpie quota alert` 查看；`--balance` 是余额提醒），没有按供应商 / 按窗口的开关。要只针对本供应商的某条窗口，用插件选项：

```bash
# Day 只展示（列表里还能看到用量），不提醒、也不参与额度路由
magpie plugin options opencode-volcgateway-quota '{"limits":{"daily":300,"weekly":1000,"monthly":2000},"aside":["day"]}'

# 干脆不报 Day，只留 Week / Month
magpie plugin options opencode-volcgateway-quota '{"limits":{"weekly":1000,"monthly":2000},"windows":["week","month"]}'
```

- `windows`：报哪几个窗口（`day` / `week` / `month`，也接受 `"day,week"` 这种逗号串）
- `aside`：哪些窗口只展示、不提醒、不参与路由（等同 magpie 的 `aside` 语义）
- 两个选项都是**整体替换** `options`，所以命令里要带上 `limits`；也可以在登录时用 `metadata.windows` / `metadata.aside` 写死到账号上

## 额度是怎么算出来的（与面板同一套降级链路）

1. **新后端**：`/v1/usage/by-model` 每行带服务端算好的 `credit`（= Σ 逐日[（未命中 × 输入价 + 命中 × 缓存价 + 输出 × 输出价）× 厂商折扣]），插件直接求和。
2. **旧后端**：行上无 `credit` 时，用 `GET /v1/models` 的模型系数 `credit` / `credit_history` 按 `daily[]` 逐日分段估算（`Σ total_tokens × 当日系数 ÷ 1e6`）。
3. **都拿不到**：该窗口不报用量（面板显示 `--`，插件只显示 token 数并把窗口标成 `aside`），**不会静默按原价计量**。

窗口按网关的 UTC+8 日历对齐，`resetsAt` 为次日 0 点 / 下周一 0 点 / 下月 1 日 0 点；窗口名分别是 `Day` / `Week` / `Month`（与订阅供应商同样的 `used% ↻倒计时` 呈现）。

用量读取失败时：`401` 会把账号标成需要重新登录（`signIn: "expired"`）；`403` / 网络错误只报 `error`，不影响转发。

## 模型暴露（`3 of 29` 是什么意思）

`/v1/models` 列出的模型不等于 agent 能用的模型：magpie 只把**挑中（exposed）**的模型给 agent，其余显示在 `not picked`。新账号通常只自动挑少数几个，想多用就逐个暴露：

```bash
magpie provider models volceapi            # 看已暴露 / 未挑中
magpie provider models volceapi +glm-5.3   # 暴露一个（+<model>）
```

## 与已有 `volceapi` 供应商的关系

插件用的供应商 id 是 `volceapi`。如果你在 magpie 里**已经手动加过一个** id 为 `volceapi` 的供应商（name「火山引擎」），magpie 会把插件这个命名为 `volceapi-plugin`（agent 里写 `volceapi-plugin/<model>`）。二选一：

- 删掉手动那个，保持 `volceapi`；
- 或者留着，插件就是 `volceapi-plugin`。

## 本地验证（不碰真实网关）

```bash
node mock/server.mjs 8099        # 本地 mock：/v1/models + /v1/usage/* + /v1/chat/completions，Key = test-key
npm test                         # = node --test（额度窗口 / 估算 / 降级 / 401 / 模型目录 / 时区）

# 沙箱 magpie（独立 HOME，不动你自己的配置）
sb=$(mktemp -d)
m() { env HOME=$sb XDG_CONFIG_HOME=$sb/.config MAGPIE_ADDR=127.0.0.1:3499 magpie "$@"; }
m plugin add ./opencode-volcgateway-quota </dev/null
printf 'http://127.0.0.1:8099\n150\n500\n1000\ntest-key\n' | m plugin login volceapi
m quota volceapi --json
m provider test volceapi glm-5.3
```

`MOCK_NEW_BACKEND=1 node mock/server.mjs 8099` 可切到「新后端」（行级 `credit`）验证直读路径。

## 目录

```
index.mjs         插件本体（config / provider.models / auth.loader / auth.usage）
mock/server.mjs   本地 mock 网关
test/quota.test.mjs
```

## 图标

`package.json` 的 `magpie.icon` 用的是 magpie 自带的火山引擎标志（从 magpie 资源里取出的 `volcengine-color.svg`，以 `data:image/svg+xml;base64,…` 内嵌，无需联网），所以插件的供应商行和「已安装」里显示的图标与内置的火山引擎供应商一致。

## 注意

- Credit 是网关侧的估算口径（折后价），仅供参考，最终用量以网关账单为准（面板页脚同样声明这一点）。
- 模型上下文长度等元数据取默认值（256K / 32K 输出），因为 `/v1/models` 不返回这些字段；如需按模型调整，改 `index.mjs` 的 `modelEntry`。
- 本仓库**不内置任何网关地址**：登录时填写，或设置插件 options 的 `baseUrl`、`~/.config/bru-usage/config.json` 的 `baseUrl`、环境变量 `BRU_BASE_URL` / `BRU_GATEWAY_BASE_URL`。
