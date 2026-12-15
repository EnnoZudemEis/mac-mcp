import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseHelperError } from "../src/lib/helper.js";
import { buildOsascriptArgs, mapOsascriptError } from "../src/lib/jxa.js";
import { allowedRoots, resolveAllowed } from "../src/lib/paths.js";

describe("buildOsascriptArgs", () => {
  it("passes arguments as a single JSON argv entry, not inside the script", () => {
    const evil = { name: `"); Application("Finder").delete(); ("` };
    const argv = buildOsascriptArgs("notes", "create", evil);
    expect(argv.slice(0, 2)).toEqual(["-l", "JavaScript"]);
    expect(argv[2]).toMatch(/jxa\/notes\.js$/);
    expect(JSON.parse(argv[3])).toEqual({ action: "create", args: evil });
    expect(argv).toHaveLength(4);
  });

  it("rejects module names that could escape the jxa folder", () => {
    expect(() => buildOsascriptArgs("../etc", "x", {})).toThrow();
  });
});

describe("mapOsascriptError", () => {
  it("explains missing automation permission", () => {
    const e = mapOsascriptError("mail.js: execution error: Error: Not authorized to send Apple events to Mail. (-1743)");
    expect(e.code).toBe(-1743);
    expect(e.message).toContain("Automation-Berechtigung");
  });

  it("strips repeated Error: prefixes", () => {
    const e = mapOsascriptError("contacts.js: execution error: Error: Error: Kontakte ist nicht geöffnet. (-2700)");
    expect(e.message).toBe("Kontakte ist nicht geöffnet.");
  });

  it("keeps the script's own message", () => {
    const e = mapOsascriptError("notes.js: execution error: Error: Notiz nicht gefunden: abc (-2700)");
    expect(e.message).toBe("Notiz nicht gefunden: abc");
  });
});

describe("parseHelperError", () => {
  it("reads the JSON error", () => {
    expect(parseHelperError('{"error":"Kein Zugriff"}', "x")).toBe("Kein Zugriff");
  });
  it("falls back to raw text", () => {
    expect(parseHelperError("", "fallback")).toBe("fallback");
  });
});

describe("resolveAllowed", () => {
  let root: string;
  let outside: string;
  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-root-")));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "macmcp-out-")));
    fs.writeFileSync(path.join(root, "a.txt"), "x");
    fs.writeFileSync(path.join(outside, "secret.txt"), "x");
    fs.symlinkSync(outside, path.join(root, "link"));
  });
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("allows files inside the root, including not-yet-existing ones", () => {
    expect(resolveAllowed(path.join(root, "a.txt"), [root])).toBe(path.join(root, "a.txt"));
    expect(resolveAllowed(path.join(root, "neu", "b.txt"), [root])).toBe(path.join(root, "neu", "b.txt"));
  });

  it("blocks ../ escapes", () => {
    expect(() => resolveAllowed(path.join(root, "..", path.basename(outside), "secret.txt"), [root])).toThrow(/verweigert/);
  });

  it("blocks symlinks pointing outside", () => {
    expect(() => resolveAllowed(path.join(root, "link", "secret.txt"), [root])).toThrow(/verweigert/);
  });

  it("blocks prefix tricks (root-evil is not inside root)", () => {
    expect(() => resolveAllowed(root + "-evil/x", [root])).toThrow(/verweigert/);
  });

  it("blocks the deny list even inside home", () => {
    expect(() => resolveAllowed("~/.ssh/id_ed25519", [fs.realpathSync(os.homedir())])).toThrow(/geschützt/);
  });

  it("reads roots from MAC_MCP_ROOTS", () => {
    expect(allowedRoots({ MAC_MCP_ROOTS: `${root}:${outside}` })).toEqual([root, outside]);
  });
});
