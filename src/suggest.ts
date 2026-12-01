/**
 * Suggestion watcher, registered on applicant tracking systems and sites the candidate turned on
 * (see core/sites.ts). Holds no candidate data: each focus on a blank field asks the background
 * for that one field's value.
 */
import { answerLimit, postingText } from "./core/drafts.ts";
import type { EntryList } from "./core/vault.ts";
import { send, type DraftReply } from "./messages.ts";
import { startSuggest } from "./ui/suggestCard.ts";

const KEY = Symbol.for("application-filler.suggest");
const g = globalThis as unknown as Record<symbol, boolean>;
if (!g[KEY]) {
  g[KEY] = true;
  startSuggest(document, {
    ask: (field) => send<EntryList | null>({ type: "af:suggest", field }),
    openSettings: () => void send({ type: "af:openSettings" }).catch(() => undefined),
    fillAll: () => send({ type: "af:fillMyTab" }),
    draft: (f) =>
      send<DraftReply>({
        type: "af:draft",
        input: { question: f.label || f.placeholder, limit: answerLimit(f), posting: postingText(document), pageTitle: document.title, tone: "direct", variant: "default" },
      }),
  });
}
