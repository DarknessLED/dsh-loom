#!/usr/bin/env python
r"""Point T3 Code at the models this account can actually serve.

Why this exists: T3 Code detects the local agents on its own (its caches show
`codex` 0.172.0 ready against the magpie gateway and `claudeAgent` 2.1.332
authenticated against the same gateway), but their *default models* are the
vendors' newest — `Claude Opus 5.5` and the `smart-split` routing group. On the
current subscriptions Opus 5.5 answers 403 `MODEL_NOT_IN_PLAN` / `tier_request_
kind_not_entitled`, so a Claude thread in T3 dies on its first turn. The one
Claude model that does serve is `Claude Haiku 5.5`, so that is what we pin.

What it writes (`C:\Users\Darkness\.t3\userdata\`):

    client-settings.json   providerModelPreferences  {instanceId: model label}
    settings.json          providerInstances         {instanceId: {driver, enabled}}

Both files are backed up first (`<name>.bak-<timestamp>`), both are re-read and
validated after writing, and `--dry-run` (the default) prints the diff without
touching anything.

Schema confidence, stated honestly: `providerModelPreferences` is keyed by
instance id and its values are display labels (`Claude Opus 5.5`, not a slug) —
that is inferred from the cache's `models[]` entries, which carry `name` but no
`id` for the Claude driver. If a future T3 build keys it differently the worst
case is the preference being ignored, which leaves the previous default in
place. The one line that is certain: instance ids and drivers come straight from
the caches (`instanceId: "claudeAgent"`, `driver: "claudeAgent"`, `"codex"`).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import time

T3 = os.path.join(os.path.expanduser("~"), ".t3")
USERDATA = os.path.join(T3, "userdata")
SETTINGS = os.path.join(USERDATA, "settings.json")
CLIENT = os.path.join(USERDATA, "client-settings.json")


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def save(path, data, backup=True):
    if backup:
        stamp = time.strftime("%Y%m%d-%H%M%S")
        shutil.copy2(path, f"{path}.bak-{stamp}")
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def cached_models(driver):
    path = os.path.join(T3, "caches", f"{driver}.json")
    if not os.path.exists(path):
        return []
    return [m.get("name") for m in (load(path).get("models") or []) if m.get("name")]


def plan():
    """Return (settings_patch, prefs_patch, notes). Never guesses a model blindly."""
    notes, prefs = [], {}
    settings = load(SETTINGS)
    instances = settings.get("providerInstances") or {}
    for driver in ("codex", "claudeAgent"):
        if driver not in instances:
            notes.append(f"add providerInstances.{driver}")
        elif not instances[driver].get("enabled"):
            notes.append(f"enable providerInstances.{driver}")

    claude_models = cached_models("claudeAgent")
    if "Claude Haiku 5.5" in claude_models:
        prefs["claudeAgent"] = "Claude Haiku 5.5"
        notes.append("claudeAgent model -> Claude Haiku 5.5 (only Claude that serves)")
    else:
        notes.append("WARN: Claude Haiku 5.5 not in the Claude cache; leaving prefs alone")

    client = load(CLIENT)
    current = client.get("providerModelPreferences") or {}
    dirty = {k: v for k, v in prefs.items() if current.get(k) != v}
    if not dirty:
        notes.append("preferences already correct")
    return settings, client, dirty, notes


def apply(do_write):
    settings, client, prefs, notes = plan()
    print("plan:")
    for note in notes:
        print("  -", note)
    print(f"  preferences to write: {json.dumps(prefs, ensure_ascii=False)}")
    if not do_write:
        print("\n(dry run — pass --apply to write; both files get a timestamped backup)")
        return 0

    instances = dict(settings.get("providerInstances") or {})
    for driver in ("codex", "claudeAgent"):
        entry = dict(instances.get(driver) or {})
        entry["driver"] = driver
        entry["enabled"] = True
        instances[driver] = entry
    settings["providerInstances"] = instances
    save(SETTINGS, settings)

    merged = dict(client.get("providerModelPreferences") or {})
    merged.update(prefs)
    client["providerModelPreferences"] = merged
    save(CLIENT, client)

    # Re-read: a settings file that does not round-trip is worse than no change.
    back_settings = load(SETTINGS)
    back_client = load(CLIENT)
    ok = (sorted(back_settings["providerInstances"]) == sorted(instances)
          and (back_client.get("providerModelPreferences") or {}).get("claudeAgent")
          == prefs.get("claudeAgent", (back_client.get("providerModelPreferences") or {}).get("claudeAgent")))
    print(f"\nwrote {SETTINGS}")
    print(f"wrote {CLIENT}")
    print("round-trip:", "ok" if ok else "MISMATCH")
    print("restart T3 Code for the provider list and model defaults to reload.")
    return 0 if ok else 1


def main():
    ap = argparse.ArgumentParser(description="pin T3 Code providers to servable models")
    ap.add_argument("--apply", action="store_true", help="write the files (default: dry run)")
    args = ap.parse_args()
    return apply(args.apply)


if __name__ == "__main__":
    raise SystemExit(main())
