# The reader's language

The page is Chinese; the quotations are not, and cannot be. A claim's sentence is
copied from a paper's bytes — translating it would break the one property the
whole shelf rests on (that the page's words are the ledger's words). So each
entry gets two texts:

- **What the paper says** — the statement, verbatim, as the addressable record.
- **一句话** — a Chinese gloss of it, stored *beside* the entry, labelled as a
  gloss, and never substituted into the statement.

The gloss is written by a person reading the entries, not generated at render
time, so it is cached in `research/out/insights/gloss.json`:

```json
{ "ins-5db5912cdda4": "提示注入的攻击面随 agent 的工具面一起变大，防御评估必须同时覆盖输入端与工具链。" }
```

This file is optional. A page whose entry has no gloss prints the English
statement alone — it does not invent one, and it does not machine-translate at
request time (which would produce a different sentence every refresh).
