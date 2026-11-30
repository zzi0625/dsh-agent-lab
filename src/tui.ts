/**
 * tui.ts — 命令行交互入口（实验四交付的 TUI）
 * 启动后在终端里输入问题，Agent 自动调用 web-search / web-fetch，
 * 过程以工具轨迹逐条打印，最后给出模型答复。
 */

import readline from "node:readline";
import { Agent } from "./agents";
import type { LoopEvent } from "./agent-loop";
import { loadEnvFile } from "./env";

// ---------- 配色 ----------
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[90m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const BLUE = "\x1b[34m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const MAGENTA = "\x1b[35m";
const PINK = "\x1b[38;5;217m";
const WHITE = "\x1b[97m";

const color = (text: string, code: string): string => `${code}${text}${RESET}`;

// ---------- 小章鱼形象 ----------
const OCTOPUS_ART = [
  "   ▄▄▄▄▄▄▄▄▄",
  "  ███████████",
  "  █ ●     ● █",
  "  █    ◡    █",
  "  ███████████",
  "   ▀▀ ▀▀ ▀▀",
];

/** 章鱼身体粉色，眼睛和嘴巴用白色突出 */
function octopusLine(line: string): string {
  const colored = line.replace(/●|◡/g, (m) => `${WHITE}${BOLD}${m}${RESET}${PINK}`);
  return PINK + colored + RESET;
}

const GREETINGS = [
  "今天也祝你一路绿灯 ✦",
  "有问题尽管问，我先帮你查一查 ✦",
  "工具已就位，随时可以开工 ✦",
];

/** 不同工具配一个小标记，方便在轨迹里一眼认出 */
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
  // model 事件是内部推理过程，不在交互界面单独打印
}

function helpText(tools: { name: string; description: string }[]): string {
  const lines = [color("  可用工具", BOLD + CYAN)];
  for (const t of tools) {
    const meta = TOOL_MARK[t.name] ?? DEFAULT_MARK;
    lines.push(`    ${color(meta.mark, meta.color)} ${color(t.name, BOLD)}  ${t.description}`);
  }
  lines.push("", `  ${color("命令：/help 查看帮助 · /exit 退出", DIM)}`);
  return lines.join("\n");
}

/** 底部状态栏展示的模型名：优先取环境变量配置，离线 stub 时显示 stub */
function modelLabel(): string {
  loadEnvFile();
  return process.env.LLM_MODEL ?? process.env.DEEPSEEK_MODEL ?? "stub";
}

function printPrompt(): void {
  process.stdout.write(`🐙 ${color("❯ ", CYAN + BOLD)}`);
}

async function main(): Promise<void> {
  const agent = new Agent({ onEvent: renderEvent });
  const toolCount = agent.registry.toolDefinitions().length;
  const model = modelLabel();
  const greeting = GREETINGS[Math.floor(Date.now() % GREETINGS.length)];

  // 横幅：左侧小章鱼，右侧信息
  const headerLines = [
    color("✦ ", MAGENTA) + color("agent-harness", BOLD) + color(" · 联网搜索小助手", DIM),
    color(`已装载 ${toolCount} 个工具 · 模型 ${model}`, DIM),
    color(greeting, DIM),
  ];
  const artWidth = 16;
  OCTOPUS_ART.forEach((line, i) => {
    const art = octopusLine(line.padEnd(artWidth));
    const text = headerLines[i] ?? "";
    console.log(`  ${art}  ${text}`);
  });
  console.log();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  printPrompt();

  const handle = async (raw: string): Promise<void> => {
    const prompt = raw.trim();

    if (prompt === "/exit" || prompt === "quit") {
      rl.close();
      return;
    }
    if (prompt === "/help") {
      console.log(helpText(agent.registry.toolDefinitions()));
      printPrompt();
      return;
    }
    if (!prompt) {
      printPrompt();
      return;
    }

    try {
      const session = await agent.run(prompt);
      const file = session.dump(".dsh/sessions");
      console.log(`  ${color("✓", GREEN)} ${color("本轮完成", BOLD)} · ${color(model, DIM)}`);
      console.log(`  ${color("会话已保存", DIM)} ${color(file, DIM)}`);
    } catch (err) {
      console.error(`  ${color("✕", RED)} ${err instanceof Error ? err.message : String(err)}`);
    }
    printPrompt();
  };

  // 串行排队处理输入行；关闭时等当前这轮跑完再退出，避免管道/EOF 抢先结束
  let chain = Promise.resolve();
  rl.on("line", (raw) => {
    chain = chain.then(() => handle(raw));
  });

  rl.on("close", () => {
    chain.finally(() => {
      console.log(`\n  🐙 ${color("再见，下次见 ✦", DIM)}`);
      process.exit(0);
    });
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
