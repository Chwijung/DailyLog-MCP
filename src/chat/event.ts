/**
 * AI 도구 hook 입력(JSON) → 취몽에 보낼 대화 이벤트.
 *
 * 보내는 것: 프롬프트 원문(키는 가림), 사용한 도구 이름, 응답 끝부분(최대 500자, 키는 가림),
 *          데스크톱 앱의 턴 요약(wrap_up recap), 작업 폴더 이름.
 * 버리는 것: 도구 입력·출력, 파일 내용, 전체 경로(사용자 이름이 들어 있음), transcript 경로.
 *
 * Claude Code와 Codex는 hook 입력에 같은 이름(hook_event_name, session_id, cwd, prompt,
 * tool_name)을 쓴다. 응답 원문은 Stop 입력의 last_assistant_message (Claude Code 2.1.332에서 확인).
 */

import { randomUUID } from "node:crypto";

export type ChatAgent = "claude" | "codex";
export type ChatEventType = "prompt" | "tool" | "stop";

export interface ChatEvent {
  event_id: string;
  session_id: string;
  agent: ChatAgent;
  type: ChatEventType;
  content?: string;
  tool_name?: string;
  project?: string;
  occurred_at: string;
}

/** Backend 스키마와 같은 값 (app/schemas/ai_chat.py) */
export const MAX_CONTENT = 20_000;
const MAX_SESSION_ID = 128;
const MAX_TOOL_NAME = 100;
const MAX_PROJECT = 200;
/**
 * Stop 이벤트에 붙이는 응답 끝부분 길이(글자). 응답 끝에 보통 결과 요약·질문·선택지가 오므로
 * 앞이 아니라 끝을 남긴다. 프롬프트 코칭에서 "응, 진행" 같은 짧은 답의 문맥을 보려는 용도.
 */
export const MAX_REPLY_TAIL = 500;

const MASK = "[MASKED]";

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic(sk-ant-…)
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT (Supabase 키 포함)
];

// "password: hunter2", "API_KEY=abc", 'password="hunter 2"', '{"password":"x"}'.
// 1: 키를 감싼 따옴표, 2: 키, 3: 구분자, 4: 값을 감싼 따옴표 (있으면 따옴표 안 전체가 값).
// 따옴표 없는 값 끝에 붙은 닫는 괄호("(password=x)")는 문장 부호로 보고 남긴다.
const KEY_VALUE =
  /(["']?)\b([A-Za-z_]*(?:password|passwd|pwd|secret|token|api[_-]?key)[A-Za-z_]*)\1(\s*[:=]\s*)(?:(["'])(?!\[MASKED\]\4)(?:\\.|(?!\4)[^\\])*\4|(?!\[MASKED\])[^\s,;'"]+?(?=[)\]}>]*(?:[\s,;'"]|$)))/gi;

/** 프롬프트 안의 흔한 키·토큰·비밀번호 값을 [MASKED]로 바꾼다. */
export function maskSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, MASK);
  return out.replace(KEY_VALUE, (_m, keyQuote: string, key: string, sep: string, valueQuote?: string) => {
    // 따옴표가 없으면 예전처럼 "key=[MASKED]", 있으면 JSON·코드 모양을 그대로 둔다
    if (!keyQuote && !valueQuote) return `${key}=${MASK}`;
    const q = valueQuote ?? "";
    return `${keyQuote}${key}${keyQuote}${sep}${q}${MASK}${q}`;
  });
}

/** 전체 경로 대신 마지막 폴더 이름만 (Windows·POSIX 모두). */
function projectName(cwd: unknown): string | undefined {
  if (typeof cwd !== "string" || !cwd.trim()) return undefined;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const name = parts[parts.length - 1];
  return name ? name.slice(0, MAX_PROJECT) : undefined;
}

/**
 * 응답 끝부분만 남긴다. 키를 먼저 가린 뒤 자른다(자르다 키 일부가 남지 않게).
 * 글자(code point) 단위로 잘라 이모지 반쪽(lone surrogate)이 생기지 않게 한다.
 * DB가 거절하는 NUL은 가리기 전에 뺀다(키 중간의 NUL이 패턴을 피한 뒤 빠지면 키가 그대로 남는다).
 */
export function replyTail(text: string, max: number = MAX_REPLY_TAIL): string {
  const chars = Array.from(maskSecrets(text.replace(/\u0000/g, "")).trim());
  return chars.length > max ? `…${chars.slice(-max).join("")}` : chars.join("");
}

/** Claude 데스크톱 앱의 턴 마무리 도구 (mcp__ccd_turn__wrap_up). 입력 { recap }이 턴 요약. */
const RECAP_TOOL_SUFFIX = "ccd_turn__wrap_up";

function toolInput(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const input = data.tool_input;
  return input && typeof input === "object" ? (input as Record<string, unknown>) : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** hook 입력을 이벤트로 바꾼다. 보낼 게 없으면 null. */
export function buildEvent(
  input: unknown,
  agent: ChatAgent,
  now: Date = new Date(),
  newId: () => string = randomUUID,
): ChatEvent | null {
  if (!input || typeof input !== "object") return null;
  const data = input as Record<string, unknown>;
  const sessionId = str(data.session_id);
  if (!sessionId) return null;

  const base = {
    event_id: newId(),
    session_id: sessionId.slice(0, MAX_SESSION_ID),
    agent,
  };
  const tail = {
    project: projectName(data.cwd),
    occurred_at: now.toISOString(),
  };

  switch (data.hook_event_name) {
    case "UserPromptSubmit": {
      const prompt = str(data.prompt);
      if (!prompt) return null;
      return clean({
        ...base,
        type: "prompt",
        content: maskSecrets(prompt).slice(0, MAX_CONTENT),
        ...tail,
      });
    }
    case "PostToolUse": {
      const tool = str(data.tool_name);
      if (!tool) return null;
      // 도구 입력은 보내지 않는다. 예외: Claude 데스크톱 앱이 턴을 마칠 때 부르는 wrap_up 도구의
      // recap(Claude가 쓴 1~2문장 턴 요약)만 붙인다. 파일 내용·명령이 아닌 요약문이다.
      const recap = tool.endsWith(RECAP_TOOL_SUFFIX) ? str(toolInput(data)?.recap) : undefined;
      return clean({
        ...base,
        type: "tool",
        tool_name: tool.slice(0, MAX_TOOL_NAME),
        content: recap ? replyTail(recap) || undefined : undefined,
        ...tail,
      });
    }
    case "Stop": {
      // Stop 입력의 마지막 응답 원문. 이 필드가 없는 버전·도구면 예전처럼 시각만 보낸다.
      const reply = str(data.last_assistant_message);
      return clean({ ...base, type: "stop", content: reply ? replyTail(reply) || undefined : undefined, ...tail });
    }
    default:
      return null;
  }
}

/** undefined 필드를 빼서 JSON을 작게 */
function clean(event: ChatEvent): ChatEvent {
  return Object.fromEntries(
    Object.entries(event).filter(([, v]) => v !== undefined),
  ) as unknown as ChatEvent;
}
