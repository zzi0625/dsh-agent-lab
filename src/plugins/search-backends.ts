/**
 * plugins/search-backends.ts — 多搜索后端抽象与融合
 * 每个后端实现 SearchBackend 接口：按关键词返回标题 / 链接 / 摘要列表。
 * searchAll() 并发调用全部后端，某个后端超时、被反爬或解析为空时自动跳过，
 * 按链接去重后合并结果；新增后端只要实现接口并加进 searchBackends 数组即可。
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export interface SearchResult {
  title: string;
  link: string;
  snippet: string;
  backend: string;
}

export interface SearchBackend {
  /** 后端名，结果里标注来源 */
  name: string;
  /** 检索关键词，返回解析后的结果列表 */
  search(query: string, count: number): Promise<SearchResult[]>;
}

/** 解码常见 HTML 实体，并去掉标签 */
function cleanHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;|&#160;|&ensp;|&emsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchHtml(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 后端一：Bing 中文搜索页（cn.bing.com）
// ---------------------------------------------------------------------------

function parseBing(html: string): Omit<SearchResult, "backend">[] {
  const blocks = html.split(/<li\s+class="b_algo"/).slice(1);
  const results: Omit<SearchResult, "backend">[] = [];

  for (const block of blocks) {
    const titleMatch = block.match(/<h2>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) continue;

    const link = titleMatch[1];
    const title = cleanHtml(titleMatch[2]);
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    const snippet = snippetMatch ? cleanHtml(snippetMatch[1]) : "";

    if (title && link) results.push({ title, link, snippet });
  }
  return results;
}

const bingBackend: SearchBackend = {
  name: "bing",
  async search(query, count) {
    const url = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&count=${count}`;
    const html = await fetchHtml(url);
    return parseBing(html).slice(0, count).map((r) => ({ ...r, backend: this.name }));
  },
};

// ---------------------------------------------------------------------------
// 后端二：360 搜索（www.so.com）
// ---------------------------------------------------------------------------

function parse360(html: string): Omit<SearchResult, "backend">[] {
  const blocks = html.split(/<li\s+class="res-list"/).slice(1);
  const results: Omit<SearchResult, "backend">[] = [];

  for (const block of blocks) {
    const titleMatch = block.match(
      /<h3[^>]*>\s*<a[^>]*data-mdurl="([^"]+)"[^>]*>([\s\S]*?)<\/a>/,
    );
    const hrefFallback = block.match(
      /<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/,
    );
    const matched = titleMatch ?? hrefFallback;
    if (!matched) continue;

    const link = titleMatch ? titleMatch[1] : matched[1];
    const title = cleanHtml(matched[2]);
    const snippetMatch = block.match(/res-list-summary[^>]*>([\s\S]*?)<\/span>/);
    const snippet = snippetMatch ? cleanHtml(snippetMatch[1]) : "";

    if (title && link && !link.startsWith("javascript:")) {
      results.push({ title, link, snippet });
    }
  }
  return results;
}

const so360Backend: SearchBackend = {
  name: "360",
  async search(query, count) {
    const url = `https://www.so.com/s?q=${encodeURIComponent(query)}`;
    const html = await fetchHtml(url);
    // 被反爬验证码拦截时页面不含结果块，parse360 返回空列表
    return parse360(html).slice(0, count).map((r) => ({ ...r, backend: this.name }));
  },
};

/** 当前启用的全部搜索后端；新增后端在此追加即可 */
export const searchBackends: SearchBackend[] = [bingBackend, so360Backend];

/** 链接归一化：去掉移动版子域名前缀和结尾斜杠，避免同一篇文章的桌面/移动版重复 */
function normalizeLink(link: string): string {
  try {
    const u = new URL(link);
    u.hostname = u.hostname.replace(/^m\./, "");
    return u.href.replace(/\/$/, "");
  } catch {
    return link;
  }
}

/**
 * 融合检索：并发跑所有后端，按链接去重后轮询穿插合并。
 * 单个后端失败只跳过该后端，不影响其余后端结果；
 * 轮询穿插保证前几条结果能同时来自不同后端，而不是被某一个后端占满。
 */
export async function searchAll(query: string, count: number): Promise<SearchResult[]> {
  const settled = await Promise.allSettled(
    searchBackends.map((backend) => backend.search(query, count)),
  );

  const perBackend: SearchResult[][] = [];
  for (const item of settled) {
    if (item.status === "fulfilled") perBackend.push(item.value);
  }

  const merged: SearchResult[] = [];
  const seen = new Set<string>();
  let index = 0;
  let added = true;
  while (added) {
    added = false;
    for (const list of perBackend) {
      if (index >= list.length) continue;
      const result = list[index];
      const key = result.link ? normalizeLink(result.link) : result.title;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(result);
      }
      added = true;
    }
    index += 1;
  }
  return merged.slice(0, count);
}
