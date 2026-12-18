#!/usr/bin/env python3
"""Englische Übersetzungen in app/MacMCP/Localizable.xcstrings eintragen und fehlende melden.

Ablauf (siehe docs/architecture.md, Abschnitt Übersetzung):
  1. Texte aus dem Compiler ziehen und den Katalog abgleichen (scripts/l10n-sync.sh)
  2. python3 scripts/l10n.py scripts/l10n-en.py   → trägt Übersetzungen ein, listet Fehlendes
"""
import json, sys, runpy

CATALOG = "app/MacMCP/Localizable.xcstrings"
en = runpy.run_path(sys.argv[1])["EN"]
cat = json.load(open(CATALOG))
missing = []
for key, entry in cat["strings"].items():
    if key in en:
        entry["localizations"] = {"en": {"stringUnit": {"state": "translated", "value": en[key]}}}
        entry.pop("extractionState", None) if entry.get("extractionState") == "manual" else None
    elif key.strip() and any(c.isalpha() for c in key) and key not in en:
        missing.append(key)
json.dump(cat, open(CATALOG, "w"), ensure_ascii=False, indent=2, sort_keys=True)
open(CATALOG, "a").write("\n")
unused = sorted(set(en) - set(cat["strings"]))
print(f"{len(cat['strings'])} Texte, {len(missing)} ohne Übersetzung, {len(unused)} Übersetzungen ohne Text")
for k in missing: print("  fehlt:", k)
for k in unused: print("  unbenutzt:", k)
