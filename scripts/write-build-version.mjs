// tsc 성공 뒤 build/ 가 어느 버전 소스로, 언제 만들어졌는지 기록한다.
// 자동 업데이트(src/update.ts)가 소스만 받고 빌드하지 않은 설치본을 구분하는 데 쓴다.
// 서버가 MCP 클라이언트에 알리는 버전도 이 기록을 쓴다(src/serve.ts).
import { rmSync, readFileSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
writeFileSync(
  new URL("../build/.version", import.meta.url),
  JSON.stringify({ version, builtAt: new Date().toISOString() }),
);
// 새로 빌드했으니, 이전 자동 업데이트가 남긴 "전역 설치 미완료" 표시는 지운다.
// 자동 업데이트는 빌드 뒤에 이 표시를 다시 남기고 전역 설치를 한다.
rmSync(new URL("../build/.install-pending", import.meta.url), { force: true });
