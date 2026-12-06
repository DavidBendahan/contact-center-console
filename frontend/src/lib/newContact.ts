export const NEW_CONTACT_EVENT = 'contact:new'

/** Opens the New contact dialog from anywhere (button, N key, Ctrl+K). */
export function openNewContact(): void {
  window.dispatchEvent(new Event(NEW_CONTACT_EVENT))
}
