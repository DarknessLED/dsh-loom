// The ledger stores a claim's sentence capped at a few hundred characters, which is why the quote
// on the page sometimes stops mid-clause ("...and there is an"). The full sentence is still in the
// snapshot the claim was taken from — the evidence blob is content-addressed and immutable — so the
// page can show the sentence around the quoted span instead of the capped copy.
//
// This does not change any claim: the quote and the hash stay as they were. It only widens the
// window the reader sees, and the page says when it was widened.

import fs from 'node:fs'
import path from 'node:path'

export function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function blobPath(home, hash) {
  return path.join(home, 'research', 'ledger', 'blobs', String(hash) + '.txt')
}

export function readBlob(home, hash) {
  try {
    return fs.readFileSync(blobPath(home, hash), 'utf8')
  } catch {
    return null
  }
}

// Two sentences around the quote, capped. Returns null when the quote cannot be located, so the
// caller keeps the stored sentence instead of inventing one.
export function sentenceAround(body, quote, { limit = 420 } = {}) {
  const text = stripTags(body)
  const needle = String(quote || '').replace(/\s+/g, ' ').trim()
  if (!needle) return null
  const at = text.indexOf(needle)
  if (at === -1) return null
  let start = at
  // Walk back over at most two sentence ends.
  for (let stop = 0; stop < 2; stop += 1) {
    const before = text.lastIndexOf('. ', start - 1)
    if (before === -1) {
      start = 0
      break
    }
    start = before + 2
  }
  let end = at + needle.length
  for (let stop = 0; stop < 2; stop += 1) {
    const next = text.indexOf('. ', end)
    if (next === -1) {
      end = text.length
      break
    }
    end = next + 1
  }
  let out = text.slice(start, end).trim()
  if (out.length > limit) {
    out = out.slice(0, limit)
    const cut = out.lastIndexOf(' ')
    out = (cut > limit * 0.6 ? out.slice(0, cut) : out) + '…'
  }
  if (start > 0) out = '…' + out
  return out
}

export function isCut(text) {
  const value = String(text || '').trim()
  if (!value) return true
  if (value.length >= 300) return true
  return !/[.!?…"”'’)]$/.test(value)
}

export function expandMember(member, { home, evidenceHashes } = {}) {
  if (!home || !evidenceHashes) return member
  const stored = String(member.sentence || member.text || '')
  if (!isCut(stored)) return member
  for (const id of member.evidenceIds || []) {
    const hash = evidenceHashes.get(id)
    if (!hash) continue
    const body = readBlob(home, hash)
    if (!body) continue
    const widened = sentenceAround(body, member.quote, { limit: 420 })
    if (widened && widened.length > stored.length) return { ...member, sentence: widened, widened: true }
  }
  return member
}
