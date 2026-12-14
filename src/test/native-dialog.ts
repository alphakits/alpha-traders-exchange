/** jsdom lacks native dialog methods. This only supplies their observable
 * open/close events and initial/return focus; browser QA owns inertness and
 * keyboard focus containment. Install only when the native API is absent. */
export function installNativeDialogTestShim() {
  const previousFocus = new WeakMap<HTMLDialogElement, HTMLElement | null>();
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      if (this.open) return;
      previousFocus.set(this, document.activeElement instanceof HTMLElement ? document.activeElement : null);
      this.setAttribute("open", "");
      this.querySelector<HTMLElement>("[autofocus], button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]")?.focus();
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (returnValue?: string) {
      if (!this.open) return;
      this.removeAttribute("open");
      if (returnValue !== undefined) this.returnValue = returnValue;
      if (this.contains(document.activeElement)) previousFocus.get(this)?.focus();
      // Real dialog close events are queued, not synchronously dispatched.
      window.setTimeout(() => this.dispatchEvent(new Event("close")), 0);
    };
  }
}
