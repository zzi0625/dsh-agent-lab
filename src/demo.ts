/**
 * demo.ts — 非交互演示入口
 * 不依赖终端交互，直接跑一条提问并打印工具轨迹，便于冒烟测试和留档截图。
 * 用法：npx ts-node src/demo.ts "你的问题"
 */

import { Agent } from "./agents";
import type { LoopEvent } from "./agent-loop";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[90m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const BLUE = "\x1b[34m";
const YELLOW = "\x1b[33m";

const color = (text: string, code: string): string => `${code}${text}${RESET}`;

const TOOL_MARK: Record<string, { mark: string; color: string }> = {
  "web-search": { mark: "◇", color: CYAN },
  "web-fetch": { mark: "◈", color: BLUE },
  execute_bash: { mark: "▸", color: YELLOW },
};
const DEFAULT_MARK = { mark: "●", color: GREEN };

function renderEvent(event: LoopEvent): void {
  if (event.type === "tool") {
    const meta = TOOL_MARK[event.name] ?? DEFAULT_MARK;
    const args = JSON.stringify(event.args);
    const step = color(`#${event.step}`, DIM);
    const name = color(event.name, BOLD + GREEN);
    const mark = color(meta.mark, meta.color);
    const elapsed = color(`${event.elapsedMs} ms`, YELLOW);
    console.log(`  ${mark} ${step} ${name}  ${color(args, DIM)}  ${elapsed}`);
  } else if (event.type === "final") {
    console.log(`\n  ${color("──────────────────────────────", DIM)}`);
    console.log(event.content);
    console.log();
  }
}

async function main(): Promise<void> {
  const prompt = process.argv[2] ?? "帮我查一下 Python 是什么";
  const agent = new Agent({ onEvent: renderEvent });
  const session = await agent.run(prompt);
  const file = session.dump("logs");
  console.log(`  ${color("✓", GREEN)} ${color("本轮完成", BOLD)} · ${color(`会话已保存 ${file}`, DIM)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
