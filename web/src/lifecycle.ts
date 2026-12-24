/** What must happen when the tab is hidden or closed. */
import type { Service } from "./service";

interface Page {
  document: EventTarget & { readonly visibilityState: DocumentVisibilityState };
  window: EventTarget;
}

/**
 * The keyboard does not type during the travel test, and nothing stops the test after the tab is closed. The browser
 * does not promise to deliver a last packet, so the service also ends the test on every connection.
 */
export function watchPage(service: Service, { document, window }: Page): void {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") service.pageHidden();
  });
  window.addEventListener("pagehide", () => service.pageClosing());
  window.addEventListener("beforeunload", (e) => {
    if (service.isCalibrating) e.preventDefault(); // the browser asks whether to leave
  });
}

/** Ask the browser once, after the first connection, not to delete the copies when the disk is full. */
export function keepData(service: Service, storage: Pick<StorageManager, "persist"> | undefined): void {
  const stop = service.listen((e) => {
    if (e.type !== "connected") return;
    stop();
    void storage?.persist().catch(() => {});
  });
}
