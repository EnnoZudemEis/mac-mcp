import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFocus, readFocus } from "../src/lib/focus.js";

const assertion = (id: string) => ({ data: [{ storeAssertionRecords: [{ assertionDetails: { assertionDetailsModeIdentifier: id } }] }] });

describe("Fokus", () => {
  it("liest aktiven Fokus mit Namen", () => {
    const modes = { data: [{ modeConfigurations: { "com.apple.focus.work": { mode: { name: "Arbeit" } } } }] };
    expect(parseFocus(assertion("com.apple.focus.work"), modes)).toEqual({ active: true, mode: "Arbeit", mode_id: "com.apple.focus.work" });
  });

  it("nennt „Nicht stören“ auch ohne Namensdatei", () => {
    expect(parseFocus(assertion("com.apple.donotdisturb.mode.default"), null).mode).toBe("Nicht stören");
  });

  it("meldet keinen Fokus bei leerer Liste und übersteht fremde Formate", () => {
    expect(parseFocus({ data: [{ storeAssertionRecords: [] }] }, null).active).toBe(false);
    expect(parseFocus({}, {}).active).toBe(false);
    expect(parseFocus({ data: [{ storeAssertionRecords: [{}] }] }, null)).toEqual({ active: true, note: "Fokus aktiv, Art unbekannt." });
  });

  it("liest die Dateien aus einem Ordner", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-focus-"));
    try {
      expect((await readFocus(dir)).note).toMatch(/Keine Fokus-Daten/);
      fs.writeFileSync(path.join(dir, "Assertions.json"), JSON.stringify(assertion("com.apple.focus.sleep")));
      expect(await readFocus(dir)).toMatchObject({ active: true, mode: "sleep" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
