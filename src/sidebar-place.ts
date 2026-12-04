/** The app's own Automations button in the sidebar. Not a stable API: without it, no entry is added. */
export const SIDEBAR_ANCHOR = '[data-action="vertical-tabs-automations"]'

/**
 * Puts the entry below the Automations button. Other plugins may add entries the same way, so entries sort by
 * `data-sidebar-entry`, and one that already sits beside the button is never moved. Two plugins therefore cannot
 * keep moving each other, and repeated calls change nothing.
 */
export function placeSidebarEntry(root: ParentNode, entry: HTMLElement): boolean {
  const anchor = root.querySelector<HTMLElement>(SIDEBAR_ANCHOR)
  if (!anchor) {
    if (entry.parentNode) entry.remove()
    return false
  }
  if (entry.parentNode !== anchor.parentNode) {
    const order = Number(entry.dataset.sidebarEntry)
    let after: Element = anchor
    for (let next = after.nextElementSibling; next?.hasAttribute("data-sidebar-entry"); next = next.nextElementSibling) {
      if (Number(next.getAttribute("data-sidebar-entry")) > order) break
      after = next
    }
    after.after(entry)
  }
  // Follow the app's own row style, so an app update restyles the entry too.
  if (entry.className !== anchor.className) entry.className = anchor.className
  return true
}
