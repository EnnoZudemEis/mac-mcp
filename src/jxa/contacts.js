// JXA: Contacts. Called as: osascript -l JavaScript contacts.js '{"action":..., "args":{...}}'
function run(argv) {
  const { action, args } = JSON.parse(argv[0]);
  const app = Application("Contacts");

  function findPerson(id) {
    const p = app.people.byId(id);
    try { p.name(); } catch (e) { throw new Error("Kontakt nicht gefunden: " + id); }
    return p;
  }
  function labeled(coll) {
    const vals = coll.value();
    const labels = coll.label();
    return vals.map(function (v, i) { return { label: clean(labels[i]), value: v }; });
  }
  function clean(label) {
    return String(label || "").replace(/^_\$!<(.*)>!\$_$/, "$1").toLowerCase();
  }
  function brief(p) {
    return { id: p.id(), name: p.name(), organization: p.organization() || "",
      emails: p.emails.value(), phones: p.phones.value() };
  }
  function full(p) {
    let addresses = [];
    try { addresses = p.addresses.formattedAddress(); } catch (e) {}
    return {
      id: p.id(), name: p.name(), first_name: p.firstName() || "", last_name: p.lastName() || "",
      organization: p.organization() || "", job_title: p.jobTitle() || "",
      emails: labeled(p.emails), phones: labeled(p.phones), addresses: addresses,
      birthday: p.birthDate(), note: p.note() || "",
    };
  }

  const H = {
    search(a) {
      const q = a.query;
      const limit = a.limit || 20;
      let hits = app.people.whose({ _or: [{ name: { _contains: q } }, { organization: { _contains: q } }] })();
      if (!hits.length && /[@0-9]/.test(q)) {
        // Email/phone search: batch-read all values once, match in JS.
        const ids = app.people.id();
        const emails = app.people.emails.value();
        const phones = app.people.phones.value();
        const needle = q.toLowerCase().replace(/[\s\-\/()]/g, "");
        hits = [];
        for (let i = 0; i < ids.length && hits.length < limit; i++) {
          const pool = emails[i].concat(phones[i]).map(function (v) { return String(v).toLowerCase().replace(/[\s\-\/()]/g, ""); });
          if (pool.some(function (v) { return v.indexOf(needle) >= 0; })) hits.push(app.people.byId(ids[i]));
        }
      }
      return hits.slice(0, limit).map(brief);
    },

    get(a) { return full(findPerson(a.id)); },

    create(a) {
      const props = {};
      if (a.first_name) props.firstName = a.first_name;
      if (a.last_name) props.lastName = a.last_name;
      if (a.organization) props.organization = a.organization;
      if (a.job_title) props.jobTitle = a.job_title;
      if (a.note) props.note = a.note;
      const p = app.Person(props);
      app.people.push(p);
      (a.emails || []).forEach(function (e) { p.emails.push(app.Email({ label: e.label || "work", value: e.value })); });
      (a.phones || []).forEach(function (e) { p.phones.push(app.Phone({ label: e.label || "mobile", value: e.value })); });
      app.save();
      return full(p);
    },

    update(a) {
      const p = findPerson(a.id);
      if (a.first_name !== undefined) p.firstName = a.first_name;
      if (a.last_name !== undefined) p.lastName = a.last_name;
      if (a.organization !== undefined) p.organization = a.organization;
      if (a.job_title !== undefined) p.jobTitle = a.job_title;
      if (a.note !== undefined) p.note = a.note;
      (a.add_emails || []).forEach(function (e) { p.emails.push(app.Email({ label: e.label || "work", value: e.value })); });
      (a.add_phones || []).forEach(function (e) { p.phones.push(app.Phone({ label: e.label || "mobile", value: e.value })); });
      app.save();
      return full(p);
    },
  };

  if (!H[action]) throw new Error("Unbekannte Aktion: " + action);
  const READ = { search: 1, get: 1 };
  if (READ[action] && args && args._launch === false && !app.running()) {
    throw new Error("Kontakte ist nicht geöffnet. Bitte Kontakte starten (oder in Mac MCP „Apps bei Bedarf starten“ einschalten).");
  }
  return JSON.stringify(H[action](args || {}));
}
