# Stream-JSON Protocol Reference

## Overview

The Claude CLI supports machine-readable communication via `--output-format stream-json` and `--input-format stream-json`. Each message is a single JSON object on one line (newline-delimited JSON / NDJSON).

**CLI invocation:**
```bash
claude -p --verbose \
  --output-format stream-json \
  --input-format stream-json \
  --include-partial-messages \
  --replay-user-messages
```

**Flag meanings:**
| Flag | Purpose |
|------|---------|
| `-p` | Print mode (non-interactive, reads from stdin) |
| `--verbose` | Include tool use details in output |
| `--output-format stream-json` | Emit JSON lines on stdout |
| `--input-format stream-json` | Accept JSON lines on stdin |
| `--include-partial-messages` | Emit streaming deltas (not just final messages) |
| `--replay-user-messages` | Include user messages in output stream |

---

## Output Events (stdout)

### system/init

Emitted once when the session is initialized.

```json
{
  "type": "system",
  "subtype": "init",
  "session_id": "abc-123",
  "tools": ["Read", "Write", "Bash", "Glob", "Grep"],
  "model": "claude-sonnet-4-5-20250929",
  "cwd": "/path/to/workspace",
  "mcp_servers": []
}
```

### stream_event

Wraps Anthropic API streaming events. The `event` field contains the actual streaming payload.

#### message_start
```json
{
  "type": "stream_event",
  "event": {
    "type": "message_start",
    "message": {
      "id": "msg_123",
      "type": "message",
      "role": "assistant",
      "model": "claude-sonnet-4-5-20250929"
    }
  }
}
```

#### content_block_start (text)
```json
{
  "type": "stream_event",
  "event": {
    "type": "content_block_start",
    "index": 0,
    "content_block": {
      "type": "text",
      "text": ""
    }
  }
}
```

#### content_block_start (tool_use)
```json
{
  "type": "stream_event",
  "event": {
    "type": "content_block_start",
    "index": 1,
    "content_block": {
      "type": "tool_use",
      "id": "toolu_123",
      "name": "Read",
      "input": ""
    }
  }
}
```

#### content_block_delta (text)
```json
{
  "type": "stream_event",
  "event": {
    "type": "content_block_delta",
    "index": 0,
    "delta": {
      "type": "text_delta",
      "text": "Here is the "
    }
  }
}
```

#### content_block_delta (tool input)
```json
{
  "type": "stream_event",
  "event": {
    "type": "content_block_delta",
    "index": 1,
    "delta": {
      "type": "input_json_delta",
      "partial_json": "{\"file_path\":"
    }
  }
}
```

#### content_block_stop
```json
{
  "type": "stream_event",
  "event": {
    "type": "content_block_stop",
    "index": 0
  }
}
```

#### message_delta
```json
{
  "type": "stream_event",
  "event": {
    "type": "message_delta",
    "delta": {
      "stop_reason": "end_turn"
    },
    "usage": {
      "output_tokens": 150
    }
  }
}
```

#### message_stop
```json
{
  "type": "stream_event",
  "event": {
    "type": "message_stop"
  }
}
```

### assistant

Complete assistant message (emitted after all streaming events for that turn).

```json
{
  "type": "assistant",
  "message": {
    "id": "msg_123",
    "type": "message",
    "role": "assistant",
    "content": [
      { "type": "text", "text": "Here is the answer..." },
      { "type": "tool_use", "id": "toolu_123", "name": "Read", "input": { "file_path": "/foo" } }
    ],
    "model": "claude-sonnet-4-5-20250929",
    "stop_reason": "end_turn",
    "usage": {
      "input_tokens": 500,
      "output_tokens": 150,
      "cache_creation_input_tokens": 0,
      "cache_read_input_tokens": 400
    }
  },
  "session_id": "abc-123"
}
```

### user

Replayed user message (when `--replay-user-messages` is used). Two variants share this envelope:

**(1) Real user input** echoed back from stdin:

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": [
      { "type": "text", "text": "Hello Claude" }
    ]
  },
  "session_id": "abc-123"
}
```

**(2) Synthetic / meta** — content the CLI injects on Claude's behalf (skill body loaded by `Skill` tool, sub-agent dispatch context, system reminders). Marked with `isMeta: true` and (typically) a `sourceToolUseID` pointing back to the originating assistant `tool_use` block. ClaUi routes these to the assistant flow (never as "YOU"):

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": [{ "type": "text", "text": "Base directory for this skill: ..." }]
  },
  "isMeta": true,
  "sourceToolUseID": "toolu_014vXJwZ...",
  "session_id": "abc-123"
}
```

Tool results also arrive via this envelope (`isMeta: false`, content is `tool_result` blocks); ClaUi strips those before adding any chat message.

**(3) Subagent origin** — when Claude invokes the Task / Agent tool, the spawned subagent's first user message (which is the `prompt` the parent passed via `tool_use.input.prompt`) is re-emitted on the parent stream tagged with `parent_tool_use_id`. The same prompt is already rendered inside `AgentSpawnBlock` for the parent's `tool_use`, so ClaUi drops these envelopes outright at `MessageHandler` (early-return before the `isMeta` branch) — otherwise they double-render as "YOU":

```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": [{ "type": "text", "text": "<the prompt the parent passed to the Agent tool>" }]
  },
  "parent_tool_use_id": "toolu_01parentTaskCall...",
  "session_id": "abc-123"
}
```

### result (success)

Emitted when a turn completes successfully.

```json
{
  "type": "result",
  "subtype": "success",
  "cost_usd": 0.0045,
  "total_cost_usd": 0.0123,
  "duration_ms": 3500,
  "duration_api_ms": 2800,
  "is_error": false,
  "num_turns": 1,
  "session_id": "abc-123",
  "usage": {
    "input_tokens": 500,
    "output_tokens": 150
  }
}
```

### result (error)

Emitted when a turn fails.

```json
{
  "type": "result",
  "subtype": "error",
  "error": "Rate limit exceeded",
  "is_error": true,
  "session_id": "abc-123"
}
```

### Prompt blocked by a UserPromptSubmit hook

A `UserPromptSubmit` hook (for example an organization security policy) can
refuse a prompt. Nothing reaches the model; the CLI emits two events and goes
idle (verified against CLI 2.1.348 and 2.1.355):

```json
{
  "type": "system",
  "subtype": "informational",
  "level": "warning",
  "content": "UserPromptSubmit operation blocked by hook:\n<reason>\n\nOriginal prompt: <prompt>",
  "prevent_continuation": true,
  "prompt_submit_outcome": { "kind": "blocked_by_hook", "prompt_kept": false, "reason": "<reason>" },
  "prompt_hook_notice": { "kind": "blocked", "event": "UserPromptSubmit", "reason_at": 44, "reason_end": 93, "prompt_at": 112, "content_length": 130 },
  "uuid": "<same as the session-file entry>"
}
```

```json
{
  "type": "result",
  "subtype": "success",
  "is_error": false,
  "num_turns": 0,
  "result": "UserPromptSubmit operation blocked by hook:\n<reason>\n\nOriginal prompt: <prompt>",
  "prompt_ending": { "kind": "blocked_by_hook" }
}
```

The session file gets one `system` / `informational` entry with
`promptSubmitEnding.ending.kind: "blocked_by_hook"` and no `user` entry for the
refused prompt. The stdout event and that entry share one `uuid`. For a prompt the
CLI submitted on its own (a background agent's report, another session's message)
the notice has `level: "notice"`, no `Original prompt:` part and no `prompt_at`, and a prompt
refused in the middle of a turn has no closing `num_turns: 0` result. ClaUi marks
the prompt as blocked and records no turn for the closing `result`. See
`BLOCKED_PROMPT_NOTICE.md`.

---

## Input Messages (stdin)

### user_message

Send a user message (text or content blocks).

**Text only:**
```json
{ "type": "user_message", "content": "What files are in the src directory?" }
```

**With images:**
```json
{
  "type": "user_message",
  "content": [
    { "type": "text", "text": "What does this screenshot show?" },
    {
      "type": "image",
      "source": {
        "type": "base64",
        "media_type": "image/png",
        "data": "iVBORw0KGgo..."
      }
    }
  ]
}
```

### Compact context (the `/compact` slash command)

The CLI has **no `compact` control request** (it answers
`{"subtype":"error","error":"Unsupported control request subtype: compact"}`).
In-place compaction is the local `/compact` command, which headless
(`-p` stream-json) mode runs when it arrives as a user message. Optional text
after the command becomes custom summarization instructions:

```json
{ "type": "user", "message": { "role": "user", "content": "/compact Focus on the authentication module" } }
```

Posted while a turn is running, it is queued and runs right after that turn.
The CLI then emits, in order (verified against CLI 2.1.280):

| Event | Notes |
|-------|-------|
| `system/status` `status: "compacting"` | Compaction started |
| `system/hook_*` | `SessionStart:compact` hooks, if configured |
| `system/status` `compact_result: "success"` or `"failed"` | Failure carries `compact_error` (e.g. `"Not enough messages to compact."`) and has no boundary; the CLI then sends a `<synthetic>` assistant message with the reason |
| `system/init` | Same session id |
| `system/compact_boundary` | `compact_metadata: { trigger: "manual", pre_tokens, post_tokens, ... }` |
| `user` (`isSynthetic: true`) | The summary ("This session is being continued from a previous conversation...") |
| `user` (`isReplay: true`) | `<local-command-stdout>Compacted </local-command-stdout>` |
| `result` | `num_turns: 0`, `result: ""` |

ClaUi consumes the two `user` envelopes and the closing `result` without
rendering them or recording a turn (`MessageHandler.manualCompactClosing`).

### control_request

**Cancel current request:**
```json
{
  "type": "control_request",
  "request": {
    "subtype": "cancel"
  }
}
```

> **Cancel reliability note:** The CLI acknowledges the cancel with a
> `{ "type": "control_response" }` event but may continue generating
> (especially during agentic tool-use loops). ClaUi therefore kills
> the process (stdin close + SIGTERM) and auto-resumes the session
> via `--resume` to guarantee the generation stops while keeping the
> conversation alive.

---

## Control Protocol (can_use_tool)

In **full-access** mode ClaUi adds `--permission-prompt-tool stdio` (alongside
`--permission-mode bypassPermissions`). This makes the CLI route permission asks for
`AskUserQuestion` and `ExitPlanMode` through the bidirectional control protocol, turning
those tools into a true synchronous pause. Every other tool is still auto-bypassed by the
CLI and never reaches the host. The protocol is **not** used in supervised mode.

> Full mechanism + decision mapping: `Kingdom_of_Claudes_Beloved_MDs/CONTROL_PROTOCOL_PERMISSIONS.md`

### initialize handshake (stdin)

The CLI only emits `can_use_tool` requests after this handshake, sent as the first stdin
line right after spawn:

```json
{
  "type": "control_request",
  "request_id": "claui-init-1716900000000",
  "request": { "subtype": "initialize", "hooks": {} }
}
```

### can_use_tool request (stdout)

When the model calls `AskUserQuestion`/`ExitPlanMode`, the CLI emits this and **blocks**
until ClaUi replies with a matching `control_response`:

```json
{
  "type": "control_request",
  "request_id": "req-789",
  "request": {
    "subtype": "can_use_tool",
    "tool_name": "AskUserQuestion",
    "tool_use_id": "toolu_123",
    "input": { "questions": [ { "question": "...", "options": [ { "label": "..." } ] } ] }
  }
}
```

### control_response (stdin)

ClaUi replies referencing the same `request_id`. The `response` field is a
`PermissionResult` -- either an allow (with the possibly-modified tool input) or a deny
(with a reason the model uses to revise):

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "req-789",
    "response": { "behavior": "allow", "updatedInput": { "answers": { "Which option?": "Option A" } } }
  }
}
```

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "req-789",
    "response": { "behavior": "deny", "message": "The user requested changes: ..." }
  }
}
```

For `AskUserQuestion`, an allow carries the user's answer under `updatedInput.answers` as a
`{ [questionText]: answerLabel }` map. For `ExitPlanMode`, an allow simply lets the model
exit plan mode and continue.

---

## Event Sequence (Typical Turn)

A typical request-response cycle produces events in this order:

```
1. -> stdin:  { type: "user_message", content: "..." }
2. <- stdout: { type: "user", message: {...} }                    (if --replay-user-messages)
3. <- stdout: { type: "stream_event", event: { type: "message_start", ... } }
4. <- stdout: { type: "stream_event", event: { type: "content_block_start", index: 0, ... } }
5. <- stdout: { type: "stream_event", event: { type: "content_block_delta", index: 0, ... } }  (repeated)
6. <- stdout: { type: "stream_event", event: { type: "content_block_stop", index: 0 } }
7. <- stdout: { type: "stream_event", event: { type: "message_delta", ... } }
8. <- stdout: { type: "stream_event", event: { type: "message_stop" } }
9. <- stdout: { type: "assistant", message: {...} }                (complete message)
10.<- stdout: { type: "result", subtype: "success", ... }          (cost/usage)
```

If the assistant uses tools, steps 4-6 repeat for each content block (text blocks and tool_use blocks alternate).

---

## Session Management Flags

| Flag | Purpose |
|------|---------|
| `--resume <session-id>` | Resume an existing session |
| `--fork-session` | Used with --resume, creates a fork instead of continuing |

---

## Important Notes

- **CLAUDECODE env var**: Must be unset before spawning to prevent nested-session detection
- **Working directory**: The `cwd` passed to spawn determines the workspace context for file operations
- **Encoding**: All communication is UTF-8
- **Line termination**: Each JSON object must be followed by `\n`
