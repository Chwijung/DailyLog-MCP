/**
 * AI 대화 기록 범위 설정: 수집에서 뺄 폴더 목록, hook을 켠 프로젝트 폴더 목록.
 *
 * 경로: ~/.chwijung/chat-scope.json (테스트는 CHWIJUNG_CHAT_SCOPE_FILE)
 * - excluded: 이 폴더와 하위 폴더에서 연 대화는 hook이 대기열에 쌓지 않는다 (전역으로 켰을 때 일부만 빼기).
 * - projects: `hooks install` 로 켠 폴더. `hooks uninstall --all` 이 이 목록을 돌며 끈다.
 * 파일이 없거나 깨졌으면 빈 설정으로 본다 (hook은 늘 조용히 동작해야 하므로).
 */

import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, isAbsolute, sep } from "node:path";

export interface ChatScope {
  excluded: string[];
  projects: string[];
}

export function scopeFile(home: string = homedir()): string {
  return process.env.CHWIJUNG_CHAT_SCOPE_FILE ?? join(home, ".chwijung", "chat-scope.json");
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];

export async function loadScope(file: string = scopeFile()): Promise<ChatScope> {
  try {
    const data = JSON.parse(await fs.readFile(file, "utf-8"));
    return { excluded: strings(data?.excluded), projects: strings(data?.projects) };
  } catch {
    return { excluded: [], projects: [] };
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * 설정을 통째로 바꾼다. hook은 도구 호출마다 이 파일을 읽으므로, 쓰는 도중(비어 있는 파일)을
 * 읽고 제외 폴더를 놓치지 않게 같은 폴더의 임시 파일에 다 쓴 뒤 rename 으로 교체한다.
 * Windows에서는 다른 프로세스가 파일을 잡고 있으면 rename 이 잠깐 실패할 수 있어 몇 번 다시 시도한다.
 */
export async function saveScope(scope: ChatScope, file: string = scopeFile()): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(scope, null, 2)}\n`, "utf-8");
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (attempt >= 9 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw err;
        await sleep(50);
      }
    }
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

/** 이보다 오래된 설정 잠금은 중단된 명령이 남긴 것으로 본다. 설정 갱신은 길어야 1초 안팎이다. */
const SCOPE_LOCK_STALE_MS = 30_000;
/** 잠금을 기다리는 최대 시간. 넘기면 실패로 알린다(조용히 덮어쓰지 않는다). */
const SCOPE_LOCK_WAIT_MS = 10_000;

/**
 * 설정 읽기~저장을 프로세스 간에 한 번에 하나만 하게 `<설정 파일>.lock` 을 배타적으로 만든다.
 * 해제 함수를 돌려준다. hook의 읽기는 잠그지 않는다(교체가 원자적이라 완성된 설정만 본다).
 */
async function lockScope(file: string): Promise<() => Promise<void>> {
  const lock = `${file}.lock`;
  await fs.mkdir(dirname(file), { recursive: true });
  const deadline = Date.now() + SCOPE_LOCK_WAIT_MS;
  for (;;) {
    try {
      await (await fs.open(lock, "wx")).close();
      return () => fs.rm(lock, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - (await fs.stat(lock)).mtimeMs >= SCOPE_LOCK_STALE_MS) {
        // 바로 지우면 다른 프로세스가 방금 만든 잠금을 지울 수 있어, 고유한 이름으로 옮긴 뒤 지운다.
        const moved = `${lock}.${process.pid}.${Date.now()}.stale`;
        await fs.rename(lock, moved);
        await fs.rm(moved, { force: true });
        continue;
      }
    } catch {
      // 그 사이 풀렸거나 다른 프로세스가 치웠다. stat·rename 이 계속 실패해도 끝없이 돌지 않게
      // 아래에서 대기 제한을 검사하고 잠깐 쉰 뒤 다시 본다.
    }
    if (Date.now() >= deadline) {
      throw new Error(`다른 chwijung-mcp 명령이 설정을 고치는 중입니다. 잠시 뒤 다시 실행하세요 (${lock})`);
    }
    await sleep(50);
  }
}

/** 비교용 경로: 절대 경로, Windows는 대소문자 무시. */
function key(p: string): string {
  const abs = resolve(p);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function samePath(a: string, b: string): boolean {
  return key(a) === key(b);
}

/** child가 parent 자신이거나 그 안에 있으면 true. */
export function isInsidePath(child: string, parent: string): boolean {
  const rel = relative(key(parent), key(child));
  // `..cache` 처럼 점 두 개로 시작하는 하위 폴더는 안쪽이다. 바깥은 `..` 자체이거나 `../` 로 시작할 때뿐.
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return rel === "" || !outside;
}

/** cwd가 제외 목록의 폴더(또는 그 하위)면 그 제외 폴더를 돌려준다. */
export function excludedBy(cwd: string, scope: ChatScope): string | null {
  return scope.excluded.find((ex) => isInsidePath(cwd, ex)) ?? null;
}

const withPath = (list: string[], p: string): string[] =>
  list.some((x) => samePath(x, p)) ? list : [...list, resolve(p)];
const withoutPath = (list: string[], p: string): string[] => list.filter((x) => !samePath(x, p));

/**
 * 설정 파일을 읽어 고친 뒤 저장. 바뀐 설정을 돌려준다.
 * 두 명령이 같은 이전 설정을 읽고 차례로 저장하면 앞의 변경(예: 제외 폴더)이 사라지므로 잠금 안에서 한다.
 */
async function updateScope(file: string, change: (s: ChatScope) => ChatScope): Promise<ChatScope> {
  const unlock = await lockScope(file);
  try {
    const next = change(await loadScope(file));
    await saveScope(next, file);
    return next;
  } finally {
    await unlock();
  }
}

export const addExcluded = (p: string, file = scopeFile()) =>
  updateScope(file, (s) => ({ ...s, excluded: withPath(s.excluded, p) }));
export const removeExcluded = (p: string, file = scopeFile()) =>
  updateScope(file, (s) => ({ ...s, excluded: withoutPath(s.excluded, p) }));
export const addProject = (p: string, file = scopeFile()) =>
  updateScope(file, (s) => ({ ...s, projects: withPath(s.projects, p) }));
export const removeProjects = (paths: string[], file = scopeFile()) =>
  updateScope(file, (s) => ({ ...s, projects: s.projects.filter((x) => !paths.some((p) => samePath(x, p))) }));
