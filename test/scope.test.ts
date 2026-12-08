import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addExcluded, addProject, excludedBy, isInsidePath, loadScope, saveScope } from "../src/chat/scope.js";

describe("설정 저장", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "chwijung-scope-"));
    file = join(dir, "chat-scope.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("임시 파일에 쓴 뒤 교체하고 찌꺼기를 남기지 않음", async () => {
    await saveScope({ excluded: ["/a"], projects: [] }, file);
    await saveScope({ excluded: ["/a", "/b"], projects: [] }, file);
    expect((await loadScope(file)).excluded).toEqual(["/a", "/b"]);
    expect(readdirSync(dir)).toEqual(["chat-scope.json"]);
  });

  it("여러 명령이 동시에 고쳐도 서로의 변경을 덮어쓰지 않음", async () => {
    const excluded = Array.from({ length: 8 }, (_, i) => resolve(dir, `ex${i}`));
    const projects = Array.from({ length: 8 }, (_, i) => resolve(dir, `p${i}`));
    await Promise.all([...excluded.map((p) => addExcluded(p, file)), ...projects.map((p) => addProject(p, file))]);
    const scope = await loadScope(file);
    expect(scope.excluded.sort()).toEqual(excluded.sort());
    expect(scope.projects.sort()).toEqual(projects.sort());
    expect(readdirSync(dir)).toEqual(["chat-scope.json"]);
  });

  it("중단된 명령이 남긴 오래된 잠금은 치우고 진행", async () => {
    const lock = `${file}.lock`;
    writeFileSync(lock, "");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    await addExcluded(resolve(dir, "x"), file);
    expect((await loadScope(file)).excluded).toEqual([resolve(dir, "x")]);
    expect(readdirSync(dir)).toEqual(["chat-scope.json"]);
  });
});

describe("isInsidePath", () => {
  const parent = resolve("work", "private");

  it("자기 자신과 하위 폴더는 안쪽", () => {
    expect(isInsidePath(parent, parent)).toBe(true);
    expect(isInsidePath(join(parent, "sub", "deep"), parent)).toBe(true);
  });

  it("점 두 개로 시작하는 하위 폴더(..notes)도 안쪽", () => {
    expect(isInsidePath(join(parent, "..notes"), parent)).toBe(true);
    expect(isInsidePath(join(parent, "..cache", "x"), parent)).toBe(true);
  });

  it("상위·형제 폴더는 바깥", () => {
    expect(isInsidePath(resolve("work"), parent)).toBe(false);
    expect(isInsidePath(resolve("work", "public"), parent)).toBe(false);
    expect(isInsidePath(resolve("work", "private-2"), parent)).toBe(false);
  });

  it("제외한 폴더 안의 ..notes 에서 연 대화는 제외 대상", () => {
    expect(excludedBy(join(parent, "..notes"), { excluded: [parent], projects: [] })).toBe(parent);
  });
});
