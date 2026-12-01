/**
 * Unit tests' stand-in for the field list's frame: the same card renderer (frame/view.ts), drawn
 * into a `.card` inside the list's (test-mode, open) shadow root, so tests can read and click it.
 * The extension never draws entries in the page; only tests use this.
 */
import type { ListUse } from "../src/frame/protocol.ts";
import { renderView } from "../src/frame/view.ts";
import { isUserEvent } from "../src/ui/guard.ts";
import type { MountSurface } from "../src/ui/suggestCard.ts";

export const uses: ListUse[] = [];

export const mountInline: MountSurface = (root, events) => {
  const card = root.ownerDocument.createElement("div");
  card.className = "card";
  card.hidden = true;
  root.append(card);
  return {
    element: card,
    show(model) {
      renderView(card, model, events.act, isUserEvent);
      card.hidden = false;
    },
    hide() {
      card.hidden = true;
    },
    seen() {
      return true; // jsdom has no IntersectionObserver v2: the style and hit checks (shownToCandidate) still apply
    },
    used(u) {
      uses.push(u);
    },
    stop() {
      card.remove();
    },
  };
};

/** jsdom has no layout: the topmost element anywhere is the list's host, unless a test says otherwise. */
export function seenByDefault(doc: Document) {
  (doc as Document & { elementsFromPoint: (x: number, y: number) => Element[] }).elementsFromPoint = () => {
    const host = doc.getElementById("application-filler-suggest");
    return host ? [host] : [];
  };
}
