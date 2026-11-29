import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { excludedBy, isInsidePath } from "../src/chat/scope.js";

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
