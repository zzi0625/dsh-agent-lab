/**
 * plugins/web-search.ts — web-search 插件（实验四核心工具）
 * 多后端融合检索：内部并发调用 search-backends.ts 中注册的全部后端
 * （当前为 Bing 中文搜索页、360 搜索），按链接去重后合并返回；
 * 单个后端不可用时自动跳过，不影响其余后端结果。无需第三方搜索 API 密钥。
 */

import type { ToolPlugin } from "./types";
import { searchAll } from "./search-backends";

export const webSearchPlugin: ToolPlugin = {
  name: "web-search",
  description: "在多个搜索引擎（Bing、360）上融合搜索关键词，返回若干条网页结果（标题、链接、摘要，并标注来源后端）。用精简关键词检索，不要重复提交意思相同的查询。",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" },
      count: { type: "number", description: "返回结果条数，默认 5" },
    },
    required: ["query"],
  },

  async execute(args) {
    const query = String(args.query ?? "").trim();
    if (!query) return "[error] 缺少 query 参数";
    const count = Math.min(Math.max(Number(args.count ?? 5) || 5, 1), 10);

    const results = await searchAll(query, count);
    if (results.length === 0) {
      return `未搜到与「${query}」相关的结果。`;
    }

    return results
      .map((r, i) => `${i + 1}. [${r.backend}] ${r.title}\n   ${r.link}\n   ${r.snippet || "(无摘要)"}`)
      .join("\n\n");
  },
};
