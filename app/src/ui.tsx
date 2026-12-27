import { Component, ReactNode, useEffect, useRef, useState } from "react";
import { errorMessage } from "./format";

const PATHS = {
  sun: "M12 7.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4ZM12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7",
  moon: "M20.2 15.1A8.6 8.6 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z",
  plus: "M12 5v14M5 12h14",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM16 16l4 4",
  close: "M6 6l12 12M18 6 6 18",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4",
  tools: "M14.5 6.5a4 4 0 0 1 5-1.2l-2.6 2.6 1.2 1.9 2.5-1.4a4 4 0 0 1-5.6 4.4l-6.8 6.7a2 2 0 0 1-2.8-2.8l6.7-6.8a4 4 0 0 1 2.4-3.4Z",
  copy: "M9 9h10v11H9zM15 9V4H5v11h4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  down: "M12 5v14M6 13l6 6 6-6",
  screen: "M3.5 5h17v11h-17zM9 20h6M12 16v4",
  expand: "M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5",
  shrink: "M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5",
  pin: "M9 4h6l-1 6 3 3H7l3-3-1-6ZM12 13v7",
  edit: "M5 19l1-4L16 5l3 3L9 18l-4 1Z",
  trash: "M5 7h14M10 4h4M7 7l1 13h8l1-13",
  erase: "M4 6h16M4 12h9M4 18h5M16 15l5 5M21 15l-5 5",
  refresh: "M19 12a7 7 0 1 1-2-5M19 4v4h-4",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A native dialog: it keeps focus inside, closes on Escape and gives focus back afterwards. */
export function Modal({
  title,
  className = "",
  onClose,
  closeOnBackdrop = false,
  children,
}: {
  title: string;
  className?: string;
  onClose: () => void;
  closeOnBackdrop?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    if (!dialog.current?.open) dialog.current?.showModal();
    // React's autoFocus runs before the dialog opens, which then picks its own first button.
    dialog.current?.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`modal ${className}`}
      aria-label={title}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onMouseDown={(event) => {
        if (!closeOnBackdrop || event.target !== event.currentTarget) return;
        // The dialog's own scrollbar has the same target as the backdrop.
        const box = event.currentTarget.getBoundingClientRect();
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
        if (!inside) onClose();
      }}
    >
      <div className="modal-body">
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="round-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** A bug in one screen must not leave an empty window. */
export class Safety extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };

  static getDerivedStateFromError(err: unknown) {
    return { error: errorMessage(err) };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="hero" role="alert">
        <h2>The app ran into a problem</h2>
        <p>Your bots are fine: they run on the server. ({this.state.error})</p>
        <button type="button" className="btn primary" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

export type Question = { title: string; text: string; yes: string; danger?: boolean; run: () => Promise<unknown> };

/** Ask before anything that can't be undone. It stays open, with the reason, if the action fails. */
export function Confirm({ question, onClose }: { question: Question; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await question.run();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={question.title} className="confirm" onClose={onClose}>
      <p className="hint">{question.text}</p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="modal-actions">
        <button type="button" className="btn" data-focus onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={question.danger ? "btn danger" : "btn primary"} disabled={busy} onClick={confirm}>
          {busy ? "Working…" : question.yes}
        </button>
      </div>
    </Modal>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="error-note" role="alert">
      {children}
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string | (() => string); label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(typeof text === "string" ? text : text());
    } catch {
      return; // the window is not focused
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button type="button" className="copy-btn" aria-label={copied ? "Copied" : label} title={copied ? "Copied" : label} onClick={copy}>
      <Icon name={copied ? "check" : "copy"} />
    </button>
  );
}

export function Tabs<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string; count?: number }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="tabs">
      {options.map(({ id, label, count }) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
          {label}
          {Boolean(count) && <span className="count">{count}</span>}
        </button>
      ))}
    </div>
  );
}
