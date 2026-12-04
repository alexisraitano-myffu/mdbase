// Recalcul incrémental (spec §12) : après chaque modification, le résultat est
// exactement celui du calcul complet. L'espace de démo, enrichi d'une
// auto-relation, de rollups de rollups, d'un rollup filtré sur une colonne
// calculée, de « Créé le » / « Modifié le » et d'une formule sur maintenant(),
// subit des centaines de modifications tirées au hasard (graine fixe).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AdaptateurMemoire } from './core/adaptateur-memoire'
import { chargerBase, type LigneChargee } from './core/base'
import { Calculateur, calculer, type BaseACalculer, type Calculs } from './core/calcul'
import type { Cellule } from './core/valeurs'

const RACINE = 'exemples/espace-demo'

function lireDossier(dossier: string, fichiers: Record<string, string> = {}) {
  for (const nom of readdirSync(dossier)) {
    const chemin = join(dossier, nom)
    if (statSync(chemin).isDirectory()) lireDossier(chemin, fichiers)
    else fichiers[relative(RACINE, chemin)] = readFileSync(chemin, 'utf8')
  }
  return fichiers
}

const AJOUTS: Record<string, string> = {
  taches: [
    "  - { cle: parent, nom: Parent, type: relation, cible: taches, proprietaire: true, inverse: sous_taches }",
    "  - { cle: sous_taches, nom: Sous-tâches, type: relation, cible: taches, proprietaire: false, inverse: parent }",
    "  - { cle: heures_sous, nom: Heures des sous-tâches, type: rollup, relation: sous_taches, champ: heures, calcul: somme }",
    "  - { cle: projet_titre, nom: Titre du projet, type: rollup, relation: projet, champ: titre, calcul: afficher }",
    "  - { cle: taux_projet, nom: Taux du projet, type: rollup, relation: projet, champ: taux, calcul: max }",
    "  - { cle: cree, nom: Créé le, type: created }",
    "  - { cle: modifie, nom: Modifié le, type: modified }",
    "  - { cle: age, nom: Âge, type: formula, expression: 'ecart_heures(prop(\"modifie\"), maintenant())' }",
  ].join('\n'),
  clients: [
    "  - { cle: retards, nom: Projets en retard, type: rollup, relation: projets, champ: jours_restants, calcul: compter, filtre: { operateur: inferieur, valeur: 0 } }",
    "  - { cle: taux_max, nom: Taux max, type: rollup, relation: projets, champ: taux, calcul: max }",
  ].join('\n'),
}

async function espace() {
  const fichiers = lireDossier(RACINE)
  for (const [base, ajout] of Object.entries(AJOUTS)) fichiers[`${base}/_schema.yaml`] = fichiers[`${base}/_schema.yaml`]!.replace(/^vues:/m, `${ajout}\nvues:`)
  const a = new AdaptateurMemoire(fichiers)
  const bases = new Map<string, BaseACalculer>()
  for (const id of ['clients', 'projets', 'taches']) {
    const r = await chargerBase(a, id)
    if (!r.ok) throw new Error(r.raison)
    bases.set(id, { schema: r.base.schema, lignes: r.base.lignes })
  }
  return bases
}

/** Générateur pseudo-aléatoire à graine (mulberry32) : les échecs se rejouent. */
function hasard(graine: number) {
  let a = graine
  const suivant = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const entier = (n: number) => Math.floor(suivant() * n)
  const parmi = <T,>(t: readonly T[]): T => t[entier(t.length)]!
  return { suivant, entier, parmi }
}

const ok = (valeur: Cellule extends infer C ? (C extends { etat: 'ok'; valeur: infer V } ? V : never) : never): Cellule => ({ etat: 'ok', valeur })

/** Le calcul en objets simples, pour comparer sans tenir compte de l'ordre des clés. */
const plat = (c: Calculs) => Object.fromEntries([...c].map(([b, m]) => [b, Object.fromEntries([...m].filter(([, r]) => Object.keys(r).length > 0))]))

function modifier(bases: Map<string, BaseACalculer>, h: ReturnType<typeof hasard>, compteur: { n: number }): void {
  const base = h.parmi(['clients', 'projets', 'taches'])
  const b = bases.get(base)!
  const lignes = [...b.lignes]
  const idsDe = (id: string) => bases.get(id)!.lignes.map((l) => l.id)
  const geste = h.entier(10)
  if (geste === 0 || lignes.length < 3) {
    // Nouvelle ligne, parfois avec l'id d'un lien cassé qui se répare.
    const id = h.suivant() < 0.3 ? `fantome${h.entier(3)}` : `n${compteur.n++}`
    if (lignes.some((l) => l.id === id)) return
    const cellules: Record<string, Cellule> = { [b.schema.champTitre]: ok(`Nouvelle ${id}`) }
    if (base === 'taches') {
      cellules.projet = ok([h.parmi(idsDe('projets'))])
      cellules.heures = ok(h.entier(9))
      if (h.suivant() < 0.5) cellules.parent = ok([h.parmi(idsDe('taches'))])
    }
    if (base === 'projets') {
      cellules.client = ok([h.parmi(idsDe('clients'))])
      cellules.budget = ok(1000 + h.entier(5000))
      cellules.echeance = ok(`2026-${String(9 + h.entier(3)).padStart(2, '0')}-1${h.entier(9)}`)
    }
    const l: LigneChargee = { id, chemin: `${base}/${id}.md`, cellules, inconnus: [], corps: '', source: '', date: 0, ...(h.suivant() < 0.5 && { cree: '2026-09-20T10:00' }) }
    lignes.splice(h.entier(lignes.length + 1), 0, l)
  } else if (geste === 1) {
    lignes.splice(h.entier(lignes.length), 1)
  } else {
    const i = h.entier(lignes.length)
    const l = lignes[i]!
    const cellules = { ...l.cellules }
    const cle = h.parmi(b.schema.colonnes.filter((c) => !['rollup', 'formula', 'created', 'modified'].includes(c.type) && !(c.type === 'relation' && !c.proprietaire))).cle
    const c = b.schema.colonnes.find((x) => x.cle === cle)!
    if (h.suivant() < 0.2) delete cellules[cle]
    else if (c.type === 'number') cellules[cle] = ok(h.entier(20))
    else if (c.type === 'checkbox') cellules[cle] = ok(h.suivant() < 0.5)
    else if (c.type === 'date') cellules[cle] = ok(`2026-${String(8 + h.entier(4)).padStart(2, '0')}-1${h.entier(9)}`)
    else if (c.type === 'select') cellules[cle] = ok(h.parmi([...(c.options ?? []).map((o) => o.label), 'Inconnue']))
    else if (c.type === 'relation') {
      const cible = idsDe(c.cible)
      const n = h.entier(3)
      cellules[cle] = ok([...Array(n)].map(() => (h.suivant() < 0.1 ? `fantome${h.entier(3)}` : h.parmi(cible))))
    } else cellules[cle] = h.suivant() < 0.1 ? { etat: 'invalide', brut: 42, raison: 'Valeur invalide' } : ok(`Texte ${h.entier(100)}`)
    lignes[i] = { ...l, cellules, ...(h.suivant() < 0.3 && { modifie: `2026-09-2${h.entier(9)}T1${h.entier(9)}:00` }) }
  }
  bases.set(base, { schema: b.schema, lignes })
}

describe('Calculateur', () => {
  it.each([1, 2, 3, 4, 5])('donne le même résultat que le calcul complet après chaque modification (graine %i)', async (graine) => {
    const bases = await espace()
    const h = hasard(graine)
    const calculateur = new Calculateur()
    const compteur = { n: 0 }
    let minute = 0
    for (let pas = 0; pas < 300; pas++) {
      const nb = h.suivant() < 0.15 ? 3 : 1 // parfois plusieurs modifications d'un coup (un lot)
      for (let k = 0; k < nb; k++) modifier(bases, h, compteur)
      if (h.suivant() < 0.1) minute++
      const ctx = { aujourdhui: '2026-09-24', maintenant: `2026-09-24T10:${String(minute % 60).padStart(2, '0')}` }
      const instantane = new Map(bases)
      expect(plat(calculateur.calculer(instantane, ctx)), `pas ${pas}`).toEqual(plat(calculer(instantane, ctx)))
    }
  })

  it('ne refait que la base touchée : les autres gardent leur résultat (même objet)', async () => {
    const bases = await espace()
    const calculateur = new Calculateur()
    const ctx = { aujourdhui: '2026-09-24' }
    const avant = calculateur.calculer(new Map(bases), ctx)
    // Le budget d'un projet change : la formule du projet et les rollups des tâches et des clients bougent, rien d'autre.
    const projets = bases.get('projets')!
    const lignes = projets.lignes.map((l, i) => (i === 0 ? { ...l, cellules: { ...l.cellules, statut: ok('Terminé') } } : l))
    bases.set('projets', { ...projets, lignes })
    const apres = calculateur.calculer(new Map(bases), ctx)
    expect(apres.get('projets')).not.toBe(avant.get('projets'))
    for (const [id, r] of apres.get('projets')!) if (id !== lignes[0]!.id) expect(r).toBe(avant.get('projets')!.get(id))
    expect(plat(apres)).toEqual(plat(calculer(new Map(bases), ctx)))
  })

  it('refait tout au changement de jour', async () => {
    const bases = await espace()
    const calculateur = new Calculateur()
    calculateur.calculer(new Map(bases), { aujourdhui: '2026-09-24' })
    const lendemain = calculateur.calculer(new Map(bases), { aujourdhui: '2026-10-30' })
    expect(plat(lendemain)).toEqual(plat(calculer(new Map(bases), { aujourdhui: '2026-10-30' })))
  })

  it('passe par le calcul complet quand une base a un id en double', async () => {
    const bases = await espace()
    const calculateur = new Calculateur()
    const ctx = { aujourdhui: '2026-09-24' }
    calculateur.calculer(new Map(bases), ctx)
    const taches = bases.get('taches')!
    bases.set('taches', { ...taches, lignes: [...taches.lignes, { ...taches.lignes[0]!, chemin: 'taches/copie.md', cellules: { ...taches.lignes[0]!.cellules, heures: ok(99) } }] })
    expect(plat(calculateur.calculer(new Map(bases), ctx))).toEqual(plat(calculer(new Map(bases), ctx)))
    bases.set('taches', taches)
    expect(plat(calculateur.calculer(new Map(bases), ctx))).toEqual(plat(calculer(new Map(bases), ctx)))
  })
})
