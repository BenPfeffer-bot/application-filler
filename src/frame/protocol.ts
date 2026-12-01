/**
 * How the field list's frame and the content script talk. The content script loads the frame with
 * a random nonce in its URL's fragment and, once the frame has loaded, posts it a MessageChannel
 * port with that nonce, to the extension's origin only. The frame takes only a port carrying its
 * own nonce and never writes to its parent. Everything after goes over that port, which the page
 * can't read or write.
 */
import type { CardAction, CardModel } from "./view.ts";

export const FRAME_PORT = "application-filler:frame-port";
/** The frame's page inside the extension package (web_accessible_resources, dynamic URL). */
export const FRAME_PAGE = "frame/list.html";

/** A field-list use worth a line in Activity: the page's field label and the kind of entry, never a value. */
export interface ListUse {
  label: string;
  kind: string;
}

export type ToFrame = { show: CardModel } | { used: ListUse };
/** `seen`: what Chrome reports of the frame (IntersectionObserver v2), sent at every change; the content script gates keys on it too. */
export type FromFrame = { act: CardAction } | { height: number } | { seen: boolean };
