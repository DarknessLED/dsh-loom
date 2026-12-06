// LaTeX, folded into something a reader can parse.
//
// arXiv's HTML prints a formula twice: a rendered glyph and a verbatim LaTeX
// copy. The shelf quotes the paper's own sentences, and those sentences carry
// both copies, so a mechanism paragraph read `\mathcal{X}` and `\boldsymbol{x}`
// where the paper meant "X" and "x". The bytes stay in the record; the page is
// allowed to show the sentence rather than the source code that produced it.

const GREEK = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', Gamma: 'Γ',
  Theta: 'Θ', Lambda: 'Λ', Phi: 'Φ', Psi: 'Ψ',
}

const SYMBOLS = {
  times: '×', cdot: '·', pm: '±', leq: '≤', geq: '≥', neq: '≠', approx: '≈',
  sim: '∼', propto: '∝', infty: '∞', in: '∈', notin: '∉', subset: '⊂',
  subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀', exists: '∃',
  rightarrow: '→', to: '→', leftarrow: '←', Rightarrow: '⇒', iff: '⇔',
  mapsto: '↦', partial: '∂', nabla: '∇', sum: 'Σ', prod: '∏', int: '∫',
  sqrt: '√', ldots: '…', dots: '…', cdots: '…', ldots: '…',
  min: 'min', max: 'max', arg: 'arg', log: 'log', exp: 'exp', log2: 'log₂',
  top: 'ᵀ', star: '⋆', ast: '∗', prime: '′', lvert: '|', rvert: '|',
  lVert: '‖', rVert: '‖', langle: '⟨', rangle: '⟩',
}

const BLACKBOARD = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', E: '𝔼', P: 'ℙ' }
const NO_ARG = new Set([',', ';', '!', ' ', 'quad', 'qquad', 'left', 'right', 'displaystyle', 'limits', 'big', 'Big', 'bigl', 'bigr'])

function unwrap(text) {
  // Innermost-first, so `\frac{\alpha}{2}` becomes `α/2` before the outer pass.
  let out = text
  for (let guard = 0; guard < 12; guard += 1) {
    const next = out.replace(/\\([A-Za-z]+)\s*\{([^{}]*)\}/g, (whole, name, inner) => {
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') return null
      if (name === 'mathbb') return BLACKBOARD[inner.trim()] ?? inner
      if (name === 'mathrm' || name === 'text' || name === 'mathbf' || name === 'boldsymbol' || name === 'mathcal' || name === 'mathit' || name === 'operatorname' || name === 'textit') return inner
      if (name === 'sqrt') return `√(${inner})`
      if (GREEK[name]) return GREEK[name]
      if (SYMBOLS[name]) return `${SYMBOLS[name]}${inner ? `(${inner})` : ''}`
      return inner
    })
    if (next === out) break
    out = next
  }
  // `\frac{a}{b}` has two arguments and the pass above only took one.
  for (let guard = 0; guard < 8; guard += 1) {
    const next = out.replace(/\\(?:d?frac|tfrac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
    if (next === out) break
    out = next
  }
  return out
}

/**
 * A quotation with its LaTeX folded away.
 *
 * Not a translation and not a rewrite: every word survives, only the markup that
 * produced the glyph is dropped, and symbols that have a Unicode form take it.
 */
export function cleanTex(text) {
  let out = String(text ?? '')
  if (!out.includes('\\') && !out.includes('$')) return out
  out = unwrap(out)
  out = out.replace(/\\([A-Za-z]+)/g, (whole, name) => {
    if (GREEK[name]) return GREEK[name]
    if (SYMBOLS[name]) return SYMBOLS[name]
    if (NO_ARG.has(name)) return ''
    return ''
  })
  out = out.replace(/\\([,;! ])/g, ' ')
  out = out.replace(/\$/g, '')
  out = out.replace(/[{}]/g, '')
  out = out.replace(/\s+([,.;:)])/g, '$1')
  out = out.replace(/\(\s+/g, '(')
  out = out.replace(/\s{2,}/g, ' ')
  return out.trim()
}
