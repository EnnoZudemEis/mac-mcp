// JXA: Kurzbefehle über „Shortcuts Events“ (startet die Kurzbefehle-App nicht sichtbar).
// Aufruf: osascript -l JavaScript shortcuts.js '{"action":"info","args":{"id":"…"}}'
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const se = Application("Shortcuts Events");
  const H = {
    info(a) {
      const hits = se.shortcuts.whose({ id: a.id })();
      if (!hits.length) throw new Error("Kurzbefehl nicht gefunden: " + a.id);
      const s = hits[0];
      const val = (f) => { try { return f(); } catch (e) { return null; } };
      const folder = val(() => s.folder.name());
      return {
        subtitle: val(() => s.subtitle()) || undefined,
        action_count: val(() => s.actionCount()),
        accepts_input: val(() => s.acceptsInput()),
        color: val(() => s.color()) || undefined,
        folder: folder || undefined,
      };
    },
  };
  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
