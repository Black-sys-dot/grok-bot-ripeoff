import { Fragment, KeyboardEvent, MouseEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bot, Message, ServerState } from "./api";
import { Character } from "./characters";
import { clock, day, plural, stepName } from "./format";
import { Markdown } from "./Markdown";
import { CopyButton, Icon } from "./ui";

const LONG = 1500;

function UserText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG;
  return (
    <div className="plain-text">
      {long && !open ? `${text.slice(0, LONG)}…` : text}
      {long && (
        <button type="button" className="more-btn" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

type Props = {
  bot: Bot;
  server: ServerState;
  online: boolean | null;
  linkNote: string;
  draft: string;
  pending: string;
  sending: boolean;
  onDraft: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onRoot: (message: Message, allow: boolean) => void;
  onTakeOver: () => void;
  onHandoffDone: (message: Message) => void;
  onActivity: () => void;
  onScreen: () => void;
  onEdit: () => void;
  onMenu: (event: MouseEvent, bot: Bot) => void;
};

/** One chat. Give it the bot's id as its key, so each chat starts at its newest message. */
export function Thread(props: Props) {
  const { bot, server, online, draft, pending, sending } = props;
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);
  const size = useRef("");
  const [away, setAway] = useState(false);

  const working = server.running?.bot_id === bot.id;
  const queued = server.queued.includes(bot.id);
  const busy = working || queued;
  const step = working ? server.running?.activity.at(-1) : undefined;
  const lastId = bot.messages.at(-1)?.id;

  function toEnd(behavior: ScrollBehavior) {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior });
  }

  // Follow the chat only while the reader is at the end of it.
  useLayoutEffect(() => {
    if (following.current || pending) toEnd("instant");
  }, [lastId, busy, pending]);

  useEffect(() => {
    const observer = new ResizeObserver(() => following.current && toEnd("instant"));
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  useLayoutEffect(() => {
    if (online) field.current?.focus();
  }, [online]);

  function onScroll() {
    const el = list.current;
    if (!el) return;
    // The browser also scrolls when the window or the chat changes size. That is not the reader leaving.
    const now = `${el.clientWidth} ${el.clientHeight} ${el.scrollHeight}`;
    const resized = now !== size.current;
    size.current = now;
    if (resized && following.current) return toEnd("instant");
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAway(!following.current);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter also confirms a word in Japanese, Chinese and Korean input.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    props.onSend();
  }

  function extras(message: Message): ReactNode {
    if (message.handoff)
      return (
        <div className="ask-card">
          <strong>Your turn on the computer</strong>
          <p>Do this step yourself. Don’t paste passwords or codes into the chat.</p>
          <div className="actions">
            <button type="button" className="btn primary" onClick={props.onTakeOver}>
              Take control
            </button>
            <button type="button" className="btn" disabled={sending} onClick={() => props.onHandoffDone(message)}>
              I’m done
            </button>
          </div>
        </div>
      );
    if (!message.root) return null;
    const { state, command, reason } = message.root;
    return (
      <div className={`ask-card root ${state}`}>
        <strong>{state === "pending" ? "Run this as root?" : state === "approved" ? "Approved" : "Denied"}</strong>
        <pre>{command}</pre>
        {reason && <p>{reason}</p>}
        {state === "pending" && (
          <div className="actions">
            <button type="button" className="btn primary" disabled={sending} onClick={() => props.onRoot(message, true)}>
              Approve
            </button>
            <button type="button" className="btn" disabled={sending} onClick={() => props.onRoot(message, false)}>
              Deny
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <header className="thread-head">
        <Character look={bot.look} size="head" working={working} />
        <div className="thread-id">
          <h2>{bot.name}</h2>
          <p title={bot.prompt}>{bot.prompt}</p>
        </div>
        <button type="button" className="round-btn narrow-only" aria-label="Show the computer" title="Computer" onClick={props.onScreen}>
          <Icon name="screen" />
        </button>
        <button type="button" className="round-btn" aria-label="Edit bot" title="Edit bot" onClick={props.onEdit}>
          <Icon name="edit" />
        </button>
        <button type="button" className="round-btn" aria-label="More" title="More" aria-haspopup="menu" onClick={(event) => props.onMenu(event, bot)}>
          <Icon name="more" />
        </button>
      </header>

      <div className="messages-wrap">
        <div className="messages" ref={list} onScroll={onScroll}>
          {bot.messages.length === 0 && !pending && (
            <div className="hero">
              <Character look={bot.look} size="hero" working={working} />
              <h2>{bot.name}</h2>
              <p>{bot.prompt}</p>
            </div>
          )}
          {bot.messages.map((message, index) => {
            const next = bot.messages[index + 1];
            const newDay = index === 0 || day(bot.messages[index - 1].at) !== day(message.at);
            const endsRun = !next || next.role !== message.role || day(next.at) !== day(message.at);
            const steps = message.activity?.length ?? 0;
            return (
              <Fragment key={message.id}>
                {newDay && <div className="day">{day(message.at)}</div>}
                <div className={`bubble-row ${message.role} ${endsRun ? "last" : ""}`}>
                  {message.role === "assistant" && (endsRun ? <Character look={bot.look} size="bubble" /> : <span className="bubble-gap" />)}
                  <div className={`bubble ${message.role} ${message.failed ? "failed" : ""}`}>
                    {message.role === "user" ? <UserText text={message.text} /> : <Markdown text={message.text} />}
                    {extras(message)}
                    <div className="bubble-foot">
                      {steps > 0 && (
                        <button type="button" className="steps-btn" title="See what it did" onClick={props.onActivity}>
                          {plural(steps, "step")}
                        </button>
                      )}
                      <span>
                        {message.agent ? "Your agent · " : message.scheduled ? "Scheduled · " : ""}
                        {clock(message.at)}
                      </span>
                    </div>
                  </div>
                  <CopyButton label="Copy message" text={message.text} />
                </div>
              </Fragment>
            );
          })}
          {pending && (
            <div className="bubble-row user last">
              <div className="bubble user pending">
                <UserText text={pending} />
                <div className="bubble-foot">Sending…</div>
              </div>
            </div>
          )}
          {busy && (
            <div className="bubble-row assistant last">
              <Character look={bot.look} size="bubble" working={working} />
              <button type="button" className="bubble assistant progress" title="See what it is doing" onClick={props.onActivity}>
                <span className="typing" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span role="status">{working ? (step ? stepName(step) : "Getting started") : "Waiting for its turn"}</span>
              </button>
            </div>
          )}
        </div>
        {away && (
          <button type="button" className="round-btn to-end" aria-label="Go to the newest message" title="Newest" onClick={() => toEnd("smooth")}>
            <Icon name="down" />
          </button>
        )}
      </div>

      <footer className="composer">
        {online === false && <p className="offline">Trying to reconnect. {props.linkNote}</p>}
        <div className="composer-box">
          <textarea
            ref={field}
            value={draft}
            maxLength={10000}
            onChange={(event) => props.onDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`Message ${bot.name}`}
            aria-label={`Message ${bot.name}`}
            rows={1}
          />
          {busy && !draft.trim() ? (
            <button type="button" className="send-btn stop" aria-label="Stop" title="Stop after the current step" onClick={props.onStop}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2.5" />
              </svg>
            </button>
          ) : (
            <button type="button" className="send-btn" aria-label="Send" title="Send (Enter)" disabled={!draft.trim() || sending || !online} onClick={props.onSend}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3.4 11.2 20 4.2c.7-.3 1.4.4 1.1 1.1l-7 16.6c-.3.8-1.5.7-1.7-.1l-2.2-7.2-7.2-2.2c-.8-.2-.9-1.4-.1-1.7Z" />
              </svg>
            </button>
          )}
        </div>
      </footer>
    </>
  );
}
