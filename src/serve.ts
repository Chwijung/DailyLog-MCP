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
  // 업데이트가 빌드까지 마치고 재실행에 실패하면 이 프로세스는 옛 코드로 계속 돈다.
  // 그때 build/.version 은 이미 새 버전이므로, 실행 중인 코드의 버전은 업데이트 전에 읽어 둔다.
  const version = runningVersion();
  await checkAndUpdate();
  const server = new McpServer({ name: "chwijung", version });
  registerTools(server);
  await server.connect(new StdioServerTransport());
}
