import { useState } from "react";
import { ASK_PREFIX, ASK_PROMPT, askState, askTimes } from "@/domain/asks.ts";
import { Tag } from "@/components/ui/Tag.tsx";
import type { Todo } from "@/types/domain.ts";
import { Button } from "@/components/ui/Button.tsx";
import {
  EmptyState,
  Group,
  Help,
  Label,
  ViewHeader,
} from "@/components/ui/Layout.tsx";
import { useApp } from "@/store/ui.ts";
import { TodoRow } from "../todo/TodoRow.tsx";
import { Fold } from "@/components/ui/Layout.tsx";
import s from "./Claude.module.css";

/** Claude 브리핑: 여러 채팅방에서 Claude 에 맡긴 일을 한곳에 (확인 필요 → 결과 보고 완료, 진행 중) */
export function ClaudeView() {
  const todos = useApp((st) => st.todos);
  const asks = [...todos.values()]
    .filter((t) => askState(t))
    .sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  const done = asks.filter((t) => !t.done && askState(t) === "done");
  const doing = asks.filter((t) => !t.done && askState(t) === "doing");
  const closed = asks.filter((t) => t.done);

  return (
    <section>
      <ViewHeader title="Claude 브리핑">
        <Label>
          {done.length || doing.length
            ? `확인 필요 ${done.length} · 진행 중 ${doing.length}`
            : "여러 채팅방에서 맡긴 일을 여기 모아 봐요"}
        </Label>
      </ViewHeader>
      {!!done.length && (
        <Group
          title="확인 필요 — 결과 보고 동그라미 눌러 완료"
          count={done.length}
        >
          <AskList items={done} />
        </Group>
      )}
      {!!doing.length && (
        <Group title="진행 중" count={doing.length}>
          <AskList items={doing} />
        </Group>
      )}
      {!done.length && !doing.length && (
        <EmptyState>
          아직 맡긴 일이 없어요. 아래 안내를 claude.ai 에 한 번 넣어 두면,
          채팅방마다 맡긴 일이 여기 쌓여요.
        </EmptyState>
      )}
      {!!closed.length && (
        <Fold id="claude-done" label={"완료 " + closed.length}>
          <AskList items={closed} />
        </Fold>
      )}
      <Setup />
    </section>
  );
}

/** 할 일 줄 + 확인 필요·진행 중·완료 꼬리표, 요청·확인 필요·완료 시각 */
function AskList({ items }: { items: Todo[] }) {
  return items.map((t) => {
    const at = askTimes(t);
    return (
      <TodoRow
        key={t.id}
        todo={t}
        strip={ASK_PREFIX}
        lead={
          <Tag tone={t.done ? "default" : askState(t) === "done" ? "danger" : "default"} className={t.done ? s.tagDone : askState(t) === "done" ? s.tagCheck : s.tagDoing}>
            {t.done ? "완료" : askState(t) === "done" ? "확인 필요" : "진행 중"}
          </Tag>
        }
        extra={at && <div className={s.times}>{at}</div>}
      />
    );
  });
}

/** 처음 한 번: claude.ai 설정에 붙여 넣을 안내 */
function Setup() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ASK_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className={s.setup}>
      <strong>처음 한 번만</strong>
      <Help>
        claude.ai → 설정 → 일반 → "Claude가 응답할 때 고려했으면 하는 개인
        선호사항" 칸에 아래 글을 붙여 넣으세요. 그 뒤로 새 채팅방에서 맡기는
        일부터 여기 모여요. 채팅에서 "맡긴 일 브리핑"이라고 하면 짧게 정리해
        줘요.
      </Help>
      <pre className={s.prompt}>{ASK_PROMPT}</pre>
      <Button size="sm" onClick={copy}>
        {copied ? "복사됨" : "복사"}
      </Button>
    </div>
  );
}
