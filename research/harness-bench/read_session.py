"""Summarise a dsh session log: token usage, tool calls, harness behaviour."""
import io, json, subprocess, sys, zstandard


def dctx_read(raw):
    return zstandard.ZstdDecompressor().stream_reader(io.BytesIO(raw), read_across_frames=True)

def load(path):
    raw = open(path, "rb").read()
    # the log is a concatenation of zstd frames (one per append); decompress()
    # stops after the first frame, so always stream every frame.
    with dctx_read(raw) as r:
        data = r.read()
    return [json.loads(l) for l in data.decode("utf-8", "replace").splitlines() if l.strip()]

if __name__ == "__main__":
    ev = load(sys.argv[1])
    print("events:", len(ev))
    kinds = {}
    for e in ev:
        kinds[e.get("type", "?")] = kinds.get(e.get("type", "?"), 0) + 1
    print("types:", json.dumps(kinds, ensure_ascii=False))
    print("--- first 3 ---")
    for e in ev[:3]:
        print(json.dumps(e, ensure_ascii=False)[:400])
