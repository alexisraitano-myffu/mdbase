import { parseDocument } from 'yaml'
import { describe, expect, it } from 'vitest'
import { lireFrontmatterSimple, lireLigne } from './ligne'
import { schemaProjets } from './fixtures/schema-projets'

// Lecture rapide du frontmatter : quand elle lit, elle lit exactement comme
// `yaml` ; dans le doute, elle laisse `yaml` faire (elle rend `null`).

function hasard(graine: number) {
  let a = graine
  const suivant = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const parmi = <T,>(t: readonly T[]): T => t[Math.floor(suivant() * t.length)]!
  return { suivant, parmi }
}

const CLES = ['id', 'titre', 'statut', 'budget', 'client', '_cree', '_modifie', 'a', 'B_2', 'null', 'true', 'Yes', '__proto__', 'x-y', '1a', 'é']
const VALEURS = [
  '', 'Navi', 'En cours', 'À faire', 'Terminé', '2026-10-15', '2026-10-09T14:32', '12', '-3', '0', '-0', '007', '1.5', '1.50', '.5', '1e3', '+1', '0x1F', '0o17',
  '.inf', '-.Inf', '.nan', 'NaN', 'Infinity', 'true', 'True', 'TRUE', 'false', 'yes', 'no', 'on', 'off', 'null', 'Null', '~', 'k2x9m4pq', 'a b  c', 'a#b', 'a #b',
  'a:b', 'a: b', 'fin:', 'http://exemple.fr/a?b=c#d', "'cité'", "'l''apostrophe'", "'mal fermé", '"double"', '"avec \\" échappement"', '"\\n"', '- x', '-x',
  '---', '...', '?x', ':x', '[a, b]', '[]', '[ a ]', '[a,,b]', '["a", b]', "['a, b']", '[a, [b]]', '{a: 1}', '&ancre x', '*ancre', '!tag x', '|', '>-', '%x',
  '@x', '`x', 'émoji 🎉', 'tab\tdedans', '  espaces  ', 'x # commentaire', '12345678901234567890', '1_000', '3.', '2026-13-45', 'Oui, non',
]

function frontmatter(h: ReturnType<typeof hasard>): string {
  const n = 1 + Math.floor(h.suivant() * 6)
  const lignes: string[] = []
  for (let i = 0; i < n; i++) {
    const cle = h.parmi(CLES)
    const forme = h.suivant()
    if (forme < 0.7) lignes.push(`${cle}:${h.suivant() < 0.95 ? ' ' : h.parmi(['', '  ', '\t'])}${h.parmi(VALEURS)}`)
    else if (forme < 0.85) {
      lignes.push(`${cle}:`)
      const indentation = h.parmi(['', '  ', '    '])
      const m = Math.floor(h.suivant() * 3)
      for (let k = 0; k < m; k++) lignes.push(`${h.suivant() < 0.9 ? indentation : ' '}- ${h.parmi(VALEURS)}`)
    } else if (forme < 0.95) lignes.push(`${cle}: [${Array.from({ length: Math.floor(h.suivant() * 4) }, () => h.parmi(VALEURS)).join(h.parmi([', ', ',', ' , ']))}]`)
    else lignes.push(h.parmi(['# commentaire', '', '  indentée: 1', 'sans deux-points', ': vide']))
  }
  return `${lignes.join('\n')}\n`
}

describe('lireFrontmatterSimple', () => {
  it('lit le frontmatter écrit par l’app', () => {
    expect(lireFrontmatterSimple('id: k2x9m4pq\ntitre: Navi\nbudget: 8000\nfait: true\nclient: [c1, c2]\n_cree: 2026-10-09T14:32\n')).toEqual({
      id: 'k2x9m4pq',
      titre: 'Navi',
      budget: 8000,
      fait: true,
      client: ['c1', 'c2'],
      _cree: '2026-10-09T14:32',
    })
    expect(lireFrontmatterSimple('tags:\n  - a\n  - b\nvide:\n')).toEqual({ tags: ['a', 'b'], vide: null })
  })

  it('laisse `yaml` lire ce qui n’est pas simple', () => {
    for (const t of ['a: 1 # note\n', 'a: "x\\ty"\n', 'a: 0x1F\n', 'a: |\n  texte\n', 'a: &x 1\nb: *x\n', 'a: 1\na: 2\n', 'a:\n  b: 1\n', '__proto__: x\n'])
      expect(lireFrontmatterSimple(t), t).toBeNull()
  })

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('donne toujours le résultat de `yaml` quand elle lit (graine %i)', (graine) => {
    const h = hasard(graine)
    let lus = 0
    for (let i = 0; i < 4000; i++) {
      const t = frontmatter(h)
      const rapide = lireFrontmatterSimple(t)
      if (rapide === null) continue
      lus++
      const doc = parseDocument(t)
      expect(doc.errors.map((e) => e.message), t).toEqual([])
      expect(rapide, t).toEqual(doc.toJS())
      expect(Object.getPrototypeOf(rapide)).toBe(Object.prototype)
    }
    expect(lus).toBeGreaterThan(200) // le chemin rapide sert vraiment, malgré les valeurs piégées
  })

  it('une ligne lue par le chemin rapide est la même que par `yaml`', () => {
    const texte = '---\nid: p1\ntitre: Navi\nstatut: En cours\nbudget: 8000\nclient: [c1]\nchamp_inconnu: garde\n---\nCorps\n'
    const rapide = lireLigne('projets/navi--p1.md', texte, schemaProjets())
    const lent = lireLigne('projets/navi--p1.md', texte.replace('titre: Navi', 'titre: Navi # (commentaire : force yaml)'), schemaProjets())
    expect(rapide.ok && lent.ok).toBe(true)
    if (rapide.ok && lent.ok) expect({ ...rapide.ligne, source: '' }).toEqual({ ...lent.ligne, source: '' })
  })
})
