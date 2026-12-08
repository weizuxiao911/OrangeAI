import { Show } from "solid-js"
import type { SessionStatus } from "../../services/sessionStatus"

/**
 * Session activity mark, aligned with the reference implementation:
 * - working: solid orange dot with a 1.4s breathing animation;
 * - asking: outlined amber question mark, no fill.
 */
export const SessionStatusMark = (props: { readonly state: SessionStatus }) => {
  const label = () => (props.state === "asking" ? "在等你回答" : "进行中")
  return (
    <span class="session-status" data-state={props.state} title={label()} aria-label={label()}>
      <Show
        when={props.state === "asking"}
        fallback={
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="3.2" />
          </svg>
        }
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.2" />
          <path d="M6.4 6.4a1.7 1.7 0 1 1 2.3 1.6c-.5.2-.7.5-.7 1" />
          <path d="M8 11.4v.1" />
        </svg>
      </Show>
    </span>
  )
}
