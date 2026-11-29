/**
 * MCP stdio 서버 실행 로직 — index.ts(직접 진입)와 cli.ts(서브커맨드)에서 공유.
 * stdout은 MCP 프로토콜 전용이므로 이 모듈은 로그를 stdout에 쓰지 않는다.
 */

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerTools } from "./server.js";
import { checkAndUpdate } from "./update.js";

/**
 * 실제로 돌고 있는 빌드의 버전. package.json 은 자동 업데이트가 소스만 받고 빌드에 실패해도
 * 새 버전으로 바뀌므로, 빌드할 때 남긴 build/.version 을 먼저 본다(없으면 package.json).
 */
export function runningVersion(): string {
  for (const file of ["./.version", "../package.json"]) {
    try {
      const { version } = JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as {
        version?: unknown;
      };
      if (typeof version === "string" && version) return version;
    } catch {
      // 다음 후보를 본다.
    }
  }
  return "0.0.0";
}

export async function runStdioServer(): Promise<void> {
  await checkAndUpdate();
  const server = new McpServer({ name: "chwijung", version: runningVersion() });
  registerTools(server);
  await server.connect(new StdioServerTransport());
}
