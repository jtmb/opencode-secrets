import type { Context } from "@opencode/plugin/gui"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { passphraseState, retryLabel } from "../view-state"

type Props = {
  ui: Context["ui"]
  create: boolean
  retrySeconds: number
  submit(input: { passphrase: string; confirmation: string; acknowledged: boolean }): Promise<boolean>
}

export function LockView(props: Props) {
  const ui = props.ui
  const [value, setValue] = createSignal("")
  const [confirm, setConfirm] = createSignal("")
  const [ack, setAck] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  let live = true
  onCleanup(() => { live = false; setValue(""); setConfirm("") })
  const creation = createMemo(() => passphraseState(value(), confirm(), ack(), busy()))
  const ready = () => props.retrySeconds <= 0 && !busy() &&
    (props.create ? creation().ready : !!value().length && value().length <= 1024)

  async function submit() {
    if (!live || !ready()) return
    setBusy(true)
    setFailed(false)
    const input = { passphrase: value(), confirmation: confirm(), acknowledged: ack() }
    setValue("")
    setConfirm("")
    let success = false
    try { success = await props.submit(input) }
    finally {
      input.passphrase = ""
      input.confirmation = ""
      if (live) { setBusy(false); setFailed(!success) }
    }
  }

  return (
    <form class="opencode-secrets-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <Show when={props.create}>
        <p>Choose a master passphrase to encrypt the vault. There is no passphrase recovery.</p>
      </Show>
      <div class="opencode-secrets-field">
        <span>Master passphrase</span>
        <ui.TextInput label="Master passphrase" type="password" value={value()} onInput={setValue}
          disabled={busy()} onSubmit={() => void submit()} autofocus />
        <Show when={props.create}><small aria-live="polite">{creation().hint}</small></Show>
      </div>
      <Show when={props.create}>
        <div class="opencode-secrets-field">
          <span>Confirm passphrase</span>
          <ui.TextInput label="Confirm passphrase" type="password" value={confirm()} onInput={setConfirm}
            disabled={busy()} onSubmit={() => void submit()} />
          <small aria-live="polite">{creation().match}</small>
        </div>
        <ui.Switch label="I understand there is no passphrase recovery" checked={ack()} onChange={setAck} disabled={busy()} />
      </Show>
      <Show when={failed()}>
        <p role="alert" class="opencode-secrets-error">{props.create ? "Unable to create vault." : "Unable to unlock vault."}</p>
      </Show>
      <div class="opencode-secrets-actions" aria-live="polite">
        <ui.Button type="submit" variant="contrast" busy={busy()} disabled={!ready()}>
          {props.retrySeconds > 0 ? retryLabel(props.retrySeconds) : props.create ? creation().label : busy() ? "Unlocking…" : "Unlock"}
        </ui.Button>
      </div>
    </form>
  )
}
