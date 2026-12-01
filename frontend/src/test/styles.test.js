import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
import { describe, expect, it } from "vitest";

// jsdom does no layout, so this guards the CSS itself: a transform animation that stays in effect
// ("forwards"/"both") makes the panel the containing block for position:fixed modals and clips them.
describe("panel animation", () => {
  it("does not keep a transform animation in effect on panels", () => {
    const css = readFileSync(resolve(here, "../styles/refresh.css"), "utf8");
    const rule = css.match(/\.ct-panel\s*\{[^}]*\}/)[0];
    expect(rule).toMatch(/animation:[^;]*\bbackwards\b/);
    expect(rule).not.toMatch(/animation:[^;]*\b(both|forwards)\b/);
  });
});
