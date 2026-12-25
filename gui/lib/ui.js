// Small visual helpers for the Secrets Psychoscript views on OpenCode 2.6 (card 12.5). The legacy theme (src/gui.css)
// mapped onto host semantic tokens: title 13/530, body 13/440, meta 11/440, screen 15/530. User or vault text is
// passed as a `{1}` argument, never as the format string.
"use strict"

const ui = require("@opencode/ui")

const FONT = Object.freeze({
  title: Object.freeze({ size: 13, weight: 530, lineHeight: 18 }),
  body: Object.freeze({ size: 13, weight: 440, lineHeight: 18 }),
  meta: Object.freeze({ size: 11, weight: 440, lineHeight: 14 }),
  screen: Object.freeze({ size: 15, weight: 530, lineHeight: 20 }),
})

const TONE = Object.freeze({
  text: "text-base",
  strong: "text-strong",
  muted: "text-weak",
  faint: "text-weaker",
  success: "status-success",
  warning: "status-warning",
  danger: "status-danger",
  info: "status-info",
})

/** Text in one of the legacy font roles. */
function label(content, role, key, props) {
  return ui.text("{1}", Object.assign({ key: key, color: TONE.text }, FONT[role || "body"], props || {}), String(content == null ? "" : content))
}
// On 2.6 `text-base` draws grey, so headings and names use `text-strong` (as the Kanban port does); metadata uses
// `text-weak`, which stays readable in both themes (`text-weaker` is for placeholders and disabled text only).
function body(content, key, props) { return label(content, "body", key, props) }
function meta(content, key, props) { return label(content, "meta", key, Object.assign({ color: TONE.muted }, props || {})) }
function title(content, key, props) { return label(content, "title", key, Object.assign({ color: TONE.strong }, props || {})) }
function screen(content, key, props) { return label(content, "screen", key, Object.assign({ color: TONE.strong }, props || {})) }

function button(key, text, props) {
  const spec = Object.assign({ key: key, text: text, variant: "ghost", size: "small" }, props || {})
  return ui.button(spec)
}
function iconButton(key, icon, help, props) {
  return ui.iconButton(Object.assign({ key: key, icon: icon, label: help, help: help, variant: "ghost-muted", size: "small" }, props || {}))
}
// Fields fill their column: the host's native field width (280pt) left half the panel empty.
function field(key, labelText, editor, props) {
  return ui.field(Object.assign({ key: key, label: labelText, editor: editor, w: "full", minW: 0 }, props || {}))
}
/** A label above its control, then an optional hint (Kanban's detail-field shape). */
function titled(key, labelText, control, hint) {
  const items = [meta(labelText, key + ":label"), control]
  if (hint) items.push(meta(hint, key + ":hint", { color: TONE.faint, wrap: true }))
  return ui.col({ key: key, gap: 4, w: "full", minW: 0 }, items)
}
/** A 6 px status dot. */
function dot(color, key) {
  return ui.box({ key: key, w: 6, h: 6, radius: 3, fill: color, shrink: false })
}
/**
 * One clickable list row: hover fill, keyboard focus and Enter, as Kanban's list rows. `children` is the content;
 * a trailing chevron says the row opens something.
 */
function listRow(key, accessible, onPress, children) {
  return ui.frame({
    key: key, direction: "row", align: "center", gap: 10, px: 10, py: 8, radius: 6, hover: "surface-hover",
    focusable: true, role: "button", label: accessible, keys: ["Enter"],
    onKey: function (event) { if (event && event.keyName === "Enter") onPress() },
    onPress: onPress,
  }, children.concat([ui.icon("chevron-right", { key: key + ":chevron", size: 14, color: "icon-weak" })]))
}
/** A centred empty or locked state: icon, title and one line of text. */
function emptyState(key, icon, heading, text, children) {
  return ui.col({ key: key, align: "center", gap: 8, px: 12, py: 32 }, [
    icon ? ui.icon(icon, { key: key + ":icon", size: 20, color: "icon-weak" }) : null,
    title(heading, key + ":title", { textAlign: "center" }),
    text ? body(text, key + ":text", { color: TONE.muted, textAlign: "center", wrap: true }) : null,
  ].filter(Boolean).concat(children || []))
}
function alert(key, text) {
  return ui.row({ key: key, gap: 6, align: "start", role: "alert" }, [
    ui.icon("circle-exclamation", { key: key + ":icon", color: TONE.danger, size: 16 }),
    body(text, key + ":text", { color: TONE.danger, grow: 1, minW: 0, wrap: true }),
  ])
}
function section(key, heading, children) {
  return ui.col({ key: key, gap: 8, pt: 4, w: "full", minW: 0 }, [title(heading, key + ":heading")].concat(children || []))
}
/** A read-only key/value row like the host settings-row shape: muted key left, value right. */
function row(key, name, value) {
  return ui.row({ key: key, gap: 16, py: 8 }, [
    body(name, key + ":k", { w: 150, shrink: false, color: TONE.muted, truncate: true, noWrap: true }),
    body(value, key + ":v", { grow: 1, minW: 0, wrap: true, selectable: true, color: TONE.strong }),
  ])
}
function rule(key) { return ui.divider({ key: key }) }
// A content card: the surface fill and 0.5 px hairline of Kanban's cards, full width.
const card = (key, children) => ui.col({ key: key, gap: 0, w: "full", fill: "surface-2", border: "border-weak", borderWidth: 0.5, radius: 8, px: 12, py: 4 }, children || [])

function when(day) {
  const pad = (n) => (n < 10 ? "0" + n : String(n))
  return day.getFullYear() + "-" + pad(day.getMonth() + 1) + "-" + pad(day.getDate()) + " " + pad(day.getHours()) + ":" + pad(day.getMinutes())
}
function formatWhen(ms) { return when(new Date(ms)) }
function formatClock(ms) {
  const day = new Date(ms)
  const pad = (n) => (n < 10 ? "0" + n : String(n))
  return pad(day.getHours()) + ":" + pad(day.getMinutes()) + ":" + pad(day.getSeconds())
}

module.exports = { ui: ui, FONT: FONT, TONE: TONE, label: label, body: body, meta: meta, title: title, screen: screen,
  button: button, iconButton: iconButton, field: field, titled: titled, alert: alert, section: section,
  row: row, rule: rule, card: card, dot: dot, listRow: listRow, emptyState: emptyState,
  formatWhen: formatWhen, formatClock: formatClock }
