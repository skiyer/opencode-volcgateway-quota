// 由 scripts/gen-model-meta.mjs 从 models.dev 生成，请勿手改。
// 重新生成：node scripts/gen-model-meta.mjs --fetch [gateway-models.json]
// 优先级：插件选项 models > 本表（完整 id > 模型名）> 插件默认值。

export const MODEL_META = {
  "deepseek-v4-flash": {
    "context": 1000000,
    "output": 384000,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "high",
      "max"
    ],
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "deepseek-v4.1-flash": {
    "context": 1000000,
    "output": 384000,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "high",
      "max"
    ],
    "input": [
      "text",
      "image"
    ],
    "toolCall": true
  },
  "deepseek-v4-pro": {
    "context": 1000000,
    "output": 384000,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "high",
      "max"
    ],
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "doubao-seed-2.1-pro": {
    "context": 1024000,
    "output": 256000,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "medium",
      "high"
    ],
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "glm-5.2": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "high",
      "max"
    ],
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "glm-5.3-flash": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "low",
      "high",
      "max"
    ],
    "input": [
      "text",
      "image",
      "video",
      "pdf"
    ],
    "toolCall": true
  },
  "glm-5.3": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "low",
      "high",
      "max"
    ],
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "hy3": {
    "context": 256000,
    "inputLimit": 192000,
    "output": 128000,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "high"
    ],
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "hy4": {
    "context": 1048576,
    "inputLimit": 983040,
    "output": 65536,
    "reasoning": true,
    "variants": [
      "none",
      "high"
    ],
    "input": [
      "text",
      "image"
    ],
    "toolCall": true
  },
  "hy4-flash": {
    "context": 1048576,
    "inputLimit": 983040,
    "output": 65536,
    "reasoning": true,
    "variants": [
      "none",
      "high"
    ],
    "input": [
      "text",
      "image"
    ],
    "toolCall": true
  },
  "kimi-k2.7-code": {
    "context": 262144,
    "output": 262144,
    "reasoning": true,
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "kimi-k3": {
    "context": 1048576,
    "output": 1048576,
    "reasoning": true,
    "variants": [
      "low",
      "high",
      "max"
    ],
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "kimi-k3.1-pro": {
    "context": 1048576,
    "output": 1048576,
    "reasoning": true,
    "variants": [
      "low",
      "high",
      "max"
    ],
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "MiniMax-M3": {
    "context": 1000000,
    "output": 524288,
    "reasoning": true,
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "MiniMax-M3.1-Flash": {
    "context": 1000000,
    "output": 524288,
    "reasoning": true,
    "variants": [
      "low",
      "medium",
      "high",
      "xhigh",
      "max"
    ],
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "qwen3.7-max": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "input": [
      "text"
    ],
    "toolCall": true
  },
  "qwen3.7-plus": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "qwen3.8-flash": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "low",
      "medium",
      "xhigh"
    ],
    "input": [
      "text",
      "image",
      "video"
    ],
    "toolCall": true
  },
  "qwen3.8-max": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "low",
      "medium",
      "xhigh"
    ],
    "input": [
      "text",
      "image",
      "video",
      "pdf"
    ],
    "toolCall": true
  },
  "qwen4-max": {
    "context": 1000000,
    "output": 262144,
    "reasoning": true,
    "variants": [
      "none",
      "low",
      "high",
      "xhigh"
    ],
    "input": [
      "text",
      "image",
      "video",
      "pdf"
    ],
    "toolCall": true
  },
  "glm-5.4": {
    "context": 1000000,
    "output": 131072,
    "reasoning": true,
    "variants": [
      "low",
      "high",
      "max"
    ],
    "input": [
      "text",
      "image",
      "video",
      "pdf"
    ],
    "toolCall": true
  }
}
