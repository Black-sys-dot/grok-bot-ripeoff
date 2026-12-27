import { FormEvent, useState } from "react";
import { Character, LOOKS } from "./characters";
import { errorMessage } from "./format";
import { ErrorNote, Modal } from "./ui";

export type Draft = { id?: string; name: string; prompt: string; look: number };

export function BotEditor({ initial, onSave, onClose }: { initial: Draft; onSave: (draft: Draft) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave({ ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={draft.id ? "Edit bot" : "New bot"} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="look-picker">
          {LOOKS.map((src, index) => (
            <button key={src} type="button" className="look" aria-label={`Character ${index + 1}`} aria-pressed={draft.look === index} onClick={() => setDraft({ ...draft, look: index })}>
              <Character look={index} size="pick" />
            </button>
          ))}
        </div>
        <label className="field">
          Name
          <input value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Research" data-focus />
        </label>
        <label className="field">
          What it does
          <textarea
            value={draft.prompt}
            maxLength={4000}
            onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
            placeholder="You look up sources, save useful pages, and keep notes short."
            rows={6}
          />
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !draft.name.trim() || !draft.prompt.trim()}>
            {draft.id ? "Save" : "Create bot"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
