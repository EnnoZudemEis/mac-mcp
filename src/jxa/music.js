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

  function findPlaylist(name) {
    const hits = app.userPlaylists.whose({ name: name })();
    if (hits.length) return hits[0];
    const like = app.userPlaylists.whose({ name: { _contains: name } })();
    if (like.length === 1) return like[0];
    if (like.length > 1) throw new Error("Playlist nicht eindeutig: " + like.map(function (p) { return p.name(); }).join(", "));
    throw new Error("Playlist nicht gefunden: " + name);
  }

  /** Mediathek gesammelt lesen und im Skript filtern (Music versteht whose mit _or nicht). */
  function searchLibrary(query, limit) {
    const lib = app.libraryPlaylists[0].tracks;
    const q = String(query).toLowerCase();
    const names = lib.name(), artists = lib.artist(), albums = lib.album();
    const idx = [];
    for (let i = 0; i < names.length; i++) {
      if ((names[i] || "").toLowerCase().indexOf(q) >= 0 || (artists[i] || "").toLowerCase().indexOf(q) >= 0 || (albums[i] || "").toLowerCase().indexOf(q) >= 0) idx.push(i);
    }
    const durs = lib.duration(), ids = lib.persistentID();
    return {
      total: idx.length,
      tracks: idx.slice(0, limit).map(function (i) {
        return { id: ids[i], name: names[i], artist: artists[i], album: albums[i], duration_seconds: Math.round(durs[i] || 0) };
      }),
    };
  }

  /** Titel einer Track-Sammlung, Eigenschaften gesammelt gelesen. */
  function tracksOf(spec, limit) {
    let names;
    try { names = spec.name(); } catch (e) { return { total: 0, tracks: [] }; }
    const total = names.length;
    const n = Math.min(total, limit);
    const artists = spec.artist(), albums = spec.album(), durs = spec.duration(), ids = spec.persistentID();
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({ id: ids[i], name: names[i], artist: artists[i], album: albums[i], duration_seconds: Math.round(durs[i] || 0) });
    }
    return { total: total, tracks: out };
  }

  const READ = { now_playing: true, search: true, playlists: true };
  if (READ[action] && args && args._launch === false && !app.running()) {
    if (action === "now_playing") return JSON.stringify({ running: false });
    throw new Error("Musik ist nicht geöffnet und darf laut Einstellung nicht automatisch gestartet werden.");
  }

  const H = {
    now_playing: state,
    play(a) {
      if (a.playlist) {
        findPlaylist(a.playlist).play();
      } else if (a.track_id) {
        const hits = app.libraryPlaylists[0].tracks.whose({ persistentID: a.track_id })();
        if (!hits.length) throw new Error("Titel nicht gefunden: " + a.track_id);
        hits[0].play();
      } else if (a.query) {
        const found = searchLibrary(a.query, 1);
        if (!found.tracks.length) throw new Error("Nichts in der Mediathek gefunden für: " + a.query);
        app.libraryPlaylists[0].tracks.whose({ persistentID: found.tracks[0].id })()[0].play();
      } else {
        app.play();
      }
      return state();
    },
    pause() { if (app.running()) app.pause(); return state(); },

    /** Mediathek durchsuchen (Titel, Künstler, Album). Eigenschaften gesammelt lesen, das ist viel schneller. */
    search(a) {
      return searchLibrary(a.query, a.limit || 25);
    },

    playlists(a) {
      if (a.name) {
        const pl = findPlaylist(a.name);
        return { playlist: pl.name(), smart: pl.smart(), tracks: tracksOf(pl.tracks, a.limit || 100) };
      }
      // Eigenschaften gesammelt lesen; Titel pro Playlist zu zählen wäre bei intelligenten Playlists sehr langsam.
      const pls = app.userPlaylists;
      const names = pls.name(), smart = pls.smart(), kinds = pls.specialKind(), durs = pls.duration();
      const out = [];
      for (let i = 0; i < names.length; i++) {
        if (kinds[i] !== "none") continue;
        out.push({ name: names[i], smart: smart[i], duration_minutes: Math.round((durs[i] || 0) / 60) });
      }
      return out;
    },

    add_to_playlist(a) {
      const pl = findPlaylist(a.playlist);
      if (pl.smart()) throw new Error("„" + pl.name() + "“ ist eine intelligente Playlist und kann nicht von Hand ergänzt werden.");
      const added = [];
      (a.track_ids || []).forEach(function (id) {
        const hits = app.libraryPlaylists[0].tracks.whose({ persistentID: id })();
        if (!hits.length) throw new Error("Titel nicht gefunden: " + id + " (ID aus music_search_library)");
        app.duplicate(hits[0], { to: pl });
        added.push(hits[0].name() + " – " + hits[0].artist());
      });
      return { playlist: pl.name(), added: added, tracks_now: pl.tracks.length };
    },
    next() { app.nextTrack(); return state(); },
    previous() { app.previousTrack(); return state(); },
    volume(a) { app.soundVolume = Math.max(0, Math.min(100, a.level)); return state(); },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  return JSON.stringify(H[action](args || {}));
}
