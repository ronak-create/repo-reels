import { describe, expect, it } from "vitest";
import { parseReviewId } from "../src/discord/decisions.js";

describe("parseReviewId", () => {
  it("reads review buttons and the reject / remake forms, ignores other components", () => {
    expect(parseReviewId("review:approve:jqlang-jq")).toEqual({ action: "approve", slug: "jqlang-jq" });
    expect(parseReviewId("review:remake:momoyeyu-landable")).toEqual({ action: "remake", slug: "momoyeyu-landable" });
    expect(parseReviewId("review:reject-reason:junegunn-fzf")).toEqual({ action: "reject-reason", slug: "junegunn-fzf" });
    expect(parseReviewId("review:remake-note:junegunn-fzf")).toEqual({ action: "remake-note", slug: "junegunn-fzf" });
    expect(parseReviewId("review:retry:jqlang-jq")).toEqual({ action: "retry", slug: "jqlang-jq" });
    expect(parseReviewId("review:publish:jqlang-jq")).toBeNull();
    expect(parseReviewId("something-else")).toBeNull();
  });
});
