import { describe, expect, it } from "vitest";
import { approvedFrames, siteOf } from "../src/core/frames.ts";

describe("approvedFrames", () => {
  it("keeps the top frame, same-site frames and ATS frames; drops third-party widgets", () => {
    const ids = approvedFrames("https://careers.acme.com/jobs/42", [
      { frameId: 0, url: "https://careers.acme.com/jobs/42" },
      { frameId: 1, url: "https://apply.acme.com/form" },
      { frameId: 2, url: "https://boards.greenhouse.io/embed/job_app?for=acme" },
      { frameId: 3, url: "https://ads.doubleclick.net/frame" },
      { frameId: 4, url: "https://widget.intercom.io/chat" },
      { frameId: 5, url: "about:blank" },
    ]);
    expect(ids).toEqual([0, 1, 2]);
  });

  it("computes sites for multi-part TLDs and IP hosts", () => {
    expect(siteOf("jobs.example.co.uk")).toBe("example.co.uk");
    expect(siteOf("a.b.example.com")).toBe("example.com");
    expect(siteOf("127.0.0.1")).toBe("127.0.0.1");
  });
});
