import { describe, expect, it } from "vitest";
import { inferShape, normalizeShape, sameCommunity, shapeLabel, shapeOf } from "../src";

describe("product shapes", () => {
  it("normalizes keys, labels, other: names and near-misses", () => {
    expect(normalizeShape("file_conversion")).toBe("file_conversion");
    expect(normalizeShape("Recurring service")).toBe("recurring_service");
    expect(normalizeShape("Templates, assets or packs sold on a marketplace")).toBe("digital_goods");
    expect(normalizeShape("other: matching service")).toBe("other:matching_service");
    expect(normalizeShape("a browser extension")).toBe("app_addon");
    expect(normalizeShape("something new")).toBe("other:something_new");
    expect(shapeLabel("other:matching_service")).toBe("Other: matching service");
  });

  // The real opportunities scouted before shapes existed (data/oe.sqlite, 2026-10-04).
  it("guesses the shape of older opportunities from their title and one-liner", () => {
    const cases: Array<[string, string | null]> = [
      ["Rebuttal kit for AI-scanner rental-car damage bills. Upload the damage bill and the scan photos.", "generated_document"],
      ["Affinity data-merge export with filenames from a data field. Sell a local Affinity 3.3 script that turns a document into PDFs.", "app_addon"],
      ["Publisher (.pub) rescue with a niche wedge (church bulletins / teacher templates → editable Google Slides/PPTX/DOCX)", "file_conversion"],
      ["LaTeX manuscript to the recipient's Word template, with a conversion audit", "file_conversion"],
      ["Existing lace-chart screenshot to checked row instructions. Import a purchased lace-chart image.", "file_conversion"],
      ["Connect IQ new-device gap fixer. Rebuild orphaned watch faces and sell them through the Connect IQ Store.", "digital_goods"],
      ["Price-drop alerts for rare LEGO parts", "recurring_service"],
      ["A native Mac app that imports a BaseCamp library and sends GPX to Garmin devices", "file_conversion"],
      ["A better recipe manager", null],
    ];
    for (const [text, shape] of cases) expect(inferShape(text), text).toBe(shape);
  });

  it("prefers the recorded shape and says when it is a guess", () => {
    expect(shapeOf({ title: "Lace chart importer", oneLiner: "x", candidate: { product_shape: "web_tool" } })).toEqual({ shape: "web_tool", guessed: false });
    expect(shapeOf({ title: "Lace chart importer", oneLiner: "x", candidate: {} })).toEqual({ shape: "file_conversion", guessed: true });
    expect(shapeOf({ title: "Recipe manager", oneLiner: "x" })).toEqual({ shape: null, guessed: false });
  });
});

describe("communities", () => {
  it("treats labels as the same community when one's names are all in the other's", () => {
    expect(sameCommunity("Affinity", "Affinity 3 users on the Affinity forum")).toBe(true);
    expect(sameCommunity("r/sewing", "Sewing community")).toBe(true);
    expect(sameCommunity("Garmin Connect IQ developers", "Garmin BaseCamp users")).toBe(false);
    expect(sameCommunity("Etsy sellers", "eBay sellers")).toBe(false);
    expect(sameCommunity("users", "community")).toBe(false);
  });
});
