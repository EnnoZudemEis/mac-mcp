// JXA: Music.app. Called as: osascript -l JavaScript music.js '{"action":..., "args":{...}}'
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Music");

  function state() {
    if (!app.running()) return { running: false };
    const st = app.playerState();
    const out = { running: true, state: st, volume: app.soundVolume() };
    if (st !== "stopped") {
      try {
        const t = app.currentTrack;
        out.track = { name: t.name(), artist: t.artist(), album: t.album(), duration: t.duration() };
        out.position = app.playerPosition();
      } catch (e) {}
    }
    return out;
  }

  const H = {
    now_playing: state,
    play(a) {
      if (a.query) {
        const hits = app.libraryPlaylists[0].tracks.whose({
          _or: [{ name: { _contains: a.query } }, { artist: { _contains: a.query } }, { album: { _contains: a.query } }],
        })();
        if (!hits.length) throw new Error("Nichts in der Mediathek gefunden für: " + a.query);
        hits[0].play();
      } else {
        app.play();
      }
      return state();
    },
    pause() { if (app.running()) app.pause(); return state(); },
    next() { app.nextTrack(); return state(); },
    previous() { app.previousTrack(); return state(); },
    volume(a) { app.soundVolume = Math.max(0, Math.min(100, a.level)); return state(); },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
