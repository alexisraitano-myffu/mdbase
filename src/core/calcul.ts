import { changeesSurPlace, type LigneChargee } from './base'
import { correspond, type Contexte } from './filtres'
import { compiler, ErreurCalcul, ErreurFormule, evaluer, type Compilee, type ValeurFormule } from './formules/formule'
import { noeud, ordonner, type Schemas } from './graphe'
import { CALCULS, colonne as colonneDe, type Calcul, estObjet, natureDe, type Colonne, type ColonneRelation, type ColonneRollup, type Schema } from './schema'
import { OPERATEURS, type Operateur } from './vue'
import type { Cellule, Valeur } from './valeurs'

// Valeurs des colonnes calculées (spec §5) : recalculées à partir des lignes,
// jamais stockées (invariant 1). Le calcul suit l'ordre topologique du graphe
// de dépendances, ce qui permet les rollups de rollups.

export type BaseACalculer = { schema: Schema; lignes: readonly LigneChargee[] }

/** Par base, par id de ligne : les cellules des colonnes calculées. */
export type Calculs = Map<string, Map<string, Record<string, Cellule>>>

const erreur = (raison: string): Cellule => ({ etat: 'invalide', brut: undefined, raison })

export function calculer(bases: ReadonlyMap<string, BaseACalculer>, ctx: Contexte): Calculs {
  const schemas: Schemas = new Map([...bases].map(([id, b]) => [id, b.schema]))
  const resultats: Calculs = new Map([...bases.keys()].map((id) => [id, new Map()]))

  // Index des lignes par id ; en cas d'id en double, la première l'emporte.
  const parId = new Map<string, Map<string, LigneChargee>>()
  for (const [id, b] of bases) {
    const m = new Map<string, LigneChargee>()
    for (const l of b.lignes) if (!m.has(l.id)) m.set(l.id, l)
    parId.set(id, m)
  }

  const poser = (base: string, id: string, cle: string, c: Cellule | undefined) => {
    if (!c) return
    const m = resultats.get(base)!
    m.set(id, { ...m.get(id), [cle]: c })
  }
  const cellule = (base: string, l: LigneChargee, cle: string): Cellule | undefined =>
    resultats.get(base)?.get(l.id)?.[cle] ?? l.cellules[cle]
  /** La ligne avec ses valeurs calculées jusqu'ici, pour évaluer un filtre de rollup. */
  const enrichie = (base: string, l: LigneChargee): LigneChargee => {
    const calcule = resultats.get(base)?.get(l.id)
    return calcule ? { ...l, cellules: { ...l.cellules, ...calcule } } : l
  }

  const env = { aujourdhui: ctx.aujourdhui, maintenant: ctx.maintenant ?? `${ctx.aujourdhui}T00:00` }
  const { ordre, enBoucle } = ordonner(schemas)
  for (const [n, message] of enBoucle) {
    const i = n.indexOf('.')
    const base = n.slice(0, i)
    for (const l of bases.get(base)!.lignes) poser(base, l.id, n.slice(i + 1), erreur(message))
  }

  for (const { base, colonne } of ordre) {
    const lignes = bases.get(base)!.lignes
    if (enBoucle.has(noeud(base, colonne.cle))) continue
    if (colonne.type === 'created' || colonne.type === 'modified') {
      for (const l of lignes) {
        // « Créé le » sans `_cree` reste vide : une date de fichier n'est pas une date de création.
        if (colonne.type === 'created') {
          if (l.cree) poser(base, l.id, colonne.cle, { etat: 'ok', valeur: l.cree })
        } else poser(base, l.id, colonne.cle, { etat: 'ok', valeur: l.modifie ?? l.cree ?? dateLocale(l.date) })
      }
    } else if (colonne.type === 'relation') {
      calculerInverse(base, colonne, lignes, bases, poser)
    } else if (colonne.type === 'rollup') {
      const r = preparerRollup(schemas, base, colonne)
      for (const l of lignes) {
        if (typeof r === 'string') {
          poser(base, l.id, colonne.cle, erreur(r))
          continue
        }
        const ids = cellule(base, l, r.relation.cle)
        const liees = (ids?.etat === 'ok' && Array.isArray(ids.valeur) ? ids.valeur : [])
          .map((id) => parId.get(r.cible)!.get(id))
          .filter((x): x is LigneChargee => x !== undefined)
          .filter((x) => !r.filtre || correspond(enrichie(r.cible, x), r.schemaCible, r.filtre, ctx))
        poser(base, l.id, colonne.cle, agreger(colonne.calcul, r.champ, liees.map((x) => cellule(r.cible, x, r.champ.cle))))
      }
    } else if (colonne.type === 'formula') {
      const schema = schemas.get(base)!
      let f: Compilee
      try {
        f = compiler(colonne.expression, (cle) => colonneDe(schema, cle))
      } catch (e) {
        if (!(e instanceof ErreurFormule)) throw e
        for (const l of lignes) poser(base, l.id, colonne.cle, erreur(e.message))
        continue
      }
      for (const l of lignes) {
        try {
          const v = evaluer(f, (c) => lireValeur(c, cellule(base, l, c.cle)), env)
          if (v !== undefined) poser(base, l.id, colonne.cle, { etat: 'ok', valeur: v })
        } catch (e) {
          if (!(e instanceof ErreurCalcul)) throw e
          poser(base, l.id, colonne.cle, erreur(e.message))
        }
      }
    }
  }
  return resultats
}

// ── Recalcul incrémental (spec §12) ─────────────────────────────────
//
// Une modification ne recalcule que les cellules qui en dépendent : les lignes
// changées, puis, colonne par colonne dans l'ordre topologique, les lignes
// reliées à une ligne dont une valeur a changé. Une cellule recalculée à
// l'identique n'entraîne rien de plus. Le résultat est celui de `calculer` sur
// le même état (vérifié par les tests) ; `calculer` reste le calcul complet,
// refait quand le schéma, la liste des bases ou le jour changent, ou quand une
// base a un id en double.

/** Ce qui a changé dans une base entre deux calculs ; `null` : à refaire en entier. */
type Ecart = { avant: Map<string, LigneChargee>; ajoutees: LigneChargee[]; changees: LigneChargee[] }

function ecart(avant: readonly LigneChargee[], apres: readonly LigneChargee[]): Ecart | null {
  const surPlace = changeesSurPlace(avant, apres)
  if (surPlace) return { avant: new Map(surPlace.map((c) => [c.avant.id, c.avant])), ajoutees: [], changees: surPlace.map((c) => c.apres) }
  // Lignes ajoutées, retirées ou déplacées : comparaison par id.
  const parId = new Map<string, LigneChargee>()
  for (const l of avant) {
    if (parId.has(l.id)) return null
    parId.set(l.id, l)
  }
  const vus = new Set<string>()
  const r: Ecart = { avant: new Map(), ajoutees: [], changees: [] }
  for (const l of apres) {
    if (vus.has(l.id)) return null
    vus.add(l.id)
    const a = parId.get(l.id)
    if (!a) r.ajoutees.push(l)
    else if (a !== l) {
      r.avant.set(l.id, a)
      r.changees.push(l)
    }
  }
  for (const [id, a] of parId) if (!vus.has(id)) r.avant.set(id, a)
  return r
}

function memeCellule(a: Cellule | undefined, b: Cellule | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.etat !== b.etat) return false
  if (a.etat === 'invalide') return b.etat === 'invalide' && a.raison === b.raison
  const va = a.valeur
  const vb = (b as { valeur: Valeur }).valeur
  if (Array.isArray(va) && Array.isArray(vb)) return va.length === vb.length && va.every((x, i) => x === vb[i])
  return va === vb
}

const idsDe = (c: Cellule | undefined): readonly string[] => (c?.etat === 'ok' && Array.isArray(c.valeur) ? (c.valeur as string[]) : [])

type Prepare =
  | { type: 'date'; colonne: Colonne & { type: 'created' | 'modified' } }
  | { type: 'inverse'; colonne: ColonneRelation; proprietaire: ColonneRelation | null }
  | { type: 'rollup'; colonne: ColonneRollup; pret: RollupPret | string }
  | { type: 'formule'; colonne: Colonne; f: Compilee | string; maintenant: boolean }

type Etat = {
  bases: ReadonlyMap<string, BaseACalculer>
  ctx: { aujourdhui: string; maintenant: string }
  resultats: Calculs
  parId: Map<string, Map<string, LigneChargee>>
  /** Rang de chaque ligne dans sa base : l'ordre des liens d'une relation non propriétaire. */
  rang: Map<string, Map<string, number>>
  ordre: { base: string; colonne: Colonne; prepare: Prepare }[]
  enBoucle: Map<string, string>
}

/**
 * Garde le dernier calcul de l'espace et ne refait que ce qui a changé.
 * Les lignes non modifiées sont reconnues à leur identité (même objet) :
 * `DepotBase` garde l'objet d'une ligne tant qu'elle ne change pas.
 */
export class Calculateur {
  private etat: Etat | null = null

  calculer(bases: ReadonlyMap<string, BaseACalculer>, ctx: Contexte): Calculs {
    const c = { aujourdhui: ctx.aujourdhui, maintenant: ctx.maintenant ?? `${ctx.aujourdhui}T00:00` }
    const precedent = this.etat
    const ecarts = precedent && this.ecarts(precedent, bases, c)
    if (!precedent || !ecarts) {
      this.etat = this.complet(bases, c)
      return this.etat.resultats
    }
    this.etat = this.incremental(precedent, bases, c, ecarts)
    return this.etat.resultats
  }

  /** Écarts base par base, ou `null` si tout est à refaire. */
  private ecarts(p: Etat, bases: ReadonlyMap<string, BaseACalculer>, ctx: Etat['ctx']): Map<string, Ecart> | null {
    if (ctx.aujourdhui !== p.ctx.aujourdhui || bases.size !== p.bases.size) return null
    const r = new Map<string, Ecart>()
    for (const [id, b] of bases) {
      const avant = p.bases.get(id)
      if (!avant || avant.schema !== b.schema) return null
      const e = ecart(avant.lignes, b.lignes)
      if (!e) return null
      if (e.ajoutees.length > 0 || e.changees.length > 0 || e.avant.size > 0) r.set(id, e)
    }
    return r
  }

  private complet(bases: ReadonlyMap<string, BaseACalculer>, ctx: Etat['ctx']): Etat {
    const resultats = calculer(bases, ctx)
    const parId = new Map<string, Map<string, LigneChargee>>()
    const rang = new Map<string, Map<string, number>>()
    for (const [id, b] of bases) {
      parId.set(id, new Map(b.lignes.map((l) => [l.id, l])))
      rang.set(id, new Map(b.lignes.map((l, i) => [l.id, i])))
    }
    const schemas: Schemas = new Map([...bases].map(([id, b]) => [id, b.schema]))
    const { ordre, enBoucle } = ordonner(schemas)
    return { bases, ctx, resultats, parId, rang, enBoucle, ordre: ordre.map((o) => ({ ...o, prepare: preparer(schemas, o.base, o.colonne) })) }
  }

  private incremental(p: Etat, bases: ReadonlyMap<string, BaseACalculer>, ctx: Etat['ctx'], ecarts: Map<string, Ecart>): Etat {
    // Une base qui avait un id en double se refait en entier : « la première lue l'emporte » dépend de l'ordre.
    // (Un id en double qui apparaît est vu par `ecart`, qui renvoie alors `null`.)
    for (const id of ecarts.keys()) if (p.parId.get(id)!.size !== p.bases.get(id)!.lignes.length) return this.complet(bases, ctx)

    // Index propres au calculateur : mis à jour sur place, l'état précédent n'en a plus besoin.
    const parId = p.parId
    const rang = p.rang
    const resultats: Calculs = new Map(p.resultats)
    /** Lignes dont une valeur stockée a changé (ou qui sont nouvelles), par base. */
    const stockees = new Map<string, Set<string>>()
    /** Lignes dont une valeur, stockée ou calculée, a changé jusqu'ici. */
    const sales = new Map<string, Set<string>>()
    const ajoutees = new Map<string, Set<string>>()
    const copiees = new Map<string, Set<string>>()

    const interne = (base: string) => {
      let m = resultats.get(base)!
      if (m === p.resultats.get(base)) {
        m = new Map(m)
        resultats.set(base, m)
      }
      return m
    }
    for (const [base, e] of ecarts) {
      const index = parId.get(base)!
      const s = new Set<string>()
      for (const l of e.changees) {
        index.set(l.id, l)
        s.add(l.id)
      }
      for (const l of e.ajoutees) {
        index.set(l.id, l)
        s.add(l.id)
      }
      const m = interne(base)
      for (const [id] of e.avant) {
        if (s.has(id)) continue
        // Ligne retirée : plus de résultats, mais ses liens comptent encore pour les lignes reliées.
        index.delete(id)
        m.delete(id)
        s.add(id)
      }
      parId.set(base, index)
      if (e.ajoutees.length > 0 || e.avant.size > e.changees.length) rang.set(base, new Map(bases.get(base)!.lignes.map((l, i) => [l.id, i])))
      stockees.set(base, s)
      sales.set(base, new Set(s))
      if (e.ajoutees.length > 0) ajoutees.set(base, new Set(e.ajoutees.map((l) => l.id)))
    }

    const poser = (base: string, id: string, cle: string, c: Cellule | undefined) => {
      const m = interne(base)
      const avant = m.get(id)
      if (memeCellule(avant?.[cle], c)) return
      let deja = copiees.get(base)
      if (!deja) copiees.set(base, (deja = new Set()))
      let rec: Record<string, Cellule>
      if (avant && !deja.has(id)) {
        rec = { ...avant }
        m.set(id, rec)
      } else if (avant) rec = avant
      else {
        rec = {}
        m.set(id, rec)
      }
      deja.add(id)
      if (c) rec[cle] = c
      else delete rec[cle]
      let s = sales.get(base)
      if (!s) sales.set(base, (s = new Set()))
      s.add(id)
    }
    const cellule = (base: string, l: LigneChargee, cle: string): Cellule | undefined => resultats.get(base)?.get(l.id)?.[cle] ?? l.cellules[cle]
    const enrichie = (base: string, l: LigneChargee): LigneChargee => {
      const calcule = resultats.get(base)?.get(l.id)
      return calcule ? { ...l, cellules: { ...l.cellules, ...calcule } } : l
    }
    /** Valeur stockée d'une ligne avant et après la modification. */
    const liensStockes = (base: string, id: string, cle: string): string[] => {
      const e = ecarts.get(base)
      const avant = e?.avant.get(id)
      const apres = parId.get(base)!.get(id)
      return [...idsDe(avant?.cellules[cle]), ...idsDe(apres?.cellules[cle])]
    }

    // Colonnes en boucle : la même erreur pour les nouvelles lignes.
    for (const [n, message] of p.enBoucle) {
      const i = n.indexOf('.')
      const base = n.slice(0, i)
      for (const id of ajoutees.get(base) ?? []) poser(base, id, n.slice(i + 1), erreur(message))
    }

    const maintenantChange = ctx.maintenant !== p.ctx.maintenant
    for (const { base, colonne, prepare } of p.ordre) {
      if (p.enBoucle.has(noeud(base, colonne.cle))) continue
      const index = parId.get(base)!
      const aFaire = new Set<string>(sales.get(base) ?? [])
      if (prepare.type === 'formule' && prepare.maintenant && maintenantChange) for (const id of index.keys()) aFaire.add(id)

      if (prepare.type === 'inverse' && prepare.proprietaire) {
        const cible = (colonne as ColonneRelation).cible
        const k = prepare.proprietaire.cle
        // Les lignes visées, avant ou après, par une ligne de la cible dont les liens ont changé.
        for (const t of stockees.get(cible) ?? []) for (const id of liensStockes(cible, t, k)) aFaire.add(id)
        const candidats = stockees.get(cible) ?? new Set<string>()
        this.calculerInverses(base, colonne as ColonneRelation, k, aFaire, candidats, ajoutees.get(base), bases.get(cible)!.lignes, index, parId.get(cible)!, rang.get(cible)!, resultats, poser)
        continue
      }
      if (prepare.type === 'rollup' && typeof prepare.pret !== 'string') {
        const r = prepare.pret
        const relation = r.relation
        const salesCible = sales.get(r.cible)
        if (salesCible && salesCible.size > 0) {
          if (relation.proprietaire) {
            // Lignes qui pointaient vers une ligne changée de la cible : la colonne miroir d'avant le dit.
            const avantCible = p.resultats.get(r.cible)
            for (const x of salesCible) for (const id of idsDe(avantCible?.get(x)?.[relation.inverse])) aFaire.add(id)
            // Une ligne nouvelle de la cible peut réparer un lien cassé : on cherche qui la vise.
            const nouvelles = ajoutees.get(r.cible)
            if (nouvelles) for (const l of bases.get(base)!.lignes) if (idsDe(l.cellules[relation.cle]).some((id) => nouvelles.has(id))) aFaire.add(l.id)
            // Sans miroir fiable, toute la base.
            const miroir = colonneDe(r.schemaCible, relation.inverse)
            if (miroir?.type !== 'relation' || miroir.proprietaire) for (const id of index.keys()) aFaire.add(id)
          } else {
            for (const x of salesCible) for (const id of liensStockes(r.cible, x, relation.inverse)) aFaire.add(id)
            for (const x of salesCible) for (const id of idsDe(parId.get(r.cible)!.get(x)?.cellules[relation.inverse])) aFaire.add(id)
          }
        }
      }
      for (const id of aFaire) {
        const l = index.get(id)
        if (l) poser(base, id, colonne.cle, calculerCellule(prepare, base, l, parId, cellule, enrichie, ctx))
      }
    }
    return { bases, ctx, resultats, parId, rang, ordre: p.ordre, enBoucle: p.enBoucle }
  }

  /**
   * Côté non propriétaire, pour les lignes `aFaire` de `base` : les lignes de
   * la cible qui les visent, dans l'ordre de la cible (comme `calculer`).
   */
  private calculerInverses(
    base: string,
    colonne: ColonneRelation,
    k: string,
    aFaire: Set<string>,
    candidatsCible: Set<string>,
    nouvelles: Set<string> | undefined,
    lignesCible: readonly LigneChargee[],
    index: Map<string, LigneChargee>,
    indexCible: Map<string, LigneChargee>,
    rangs: Map<string, number>,
    resultats: Calculs,
    poser: (base: string, id: string, cle: string, c: Cellule | undefined) => void,
  ) {
    // Une ligne nouvelle de cette base peut être visée par un lien jusque-là cassé.
    const visees = new Map<string, Set<string>>()
    if (nouvelles && nouvelles.size > 0) {
      for (const t of lignesCible)
        for (const id of idsDe(t.cellules[k]))
          if (nouvelles.has(id)) {
            let s = visees.get(id)
            if (!s) visees.set(id, (s = new Set()))
            s.add(t.id)
          }
    }
    for (const id of aFaire) {
      if (!index.has(id)) continue
      const candidats = new Set<string>(idsDe(resultats.get(base)?.get(id)?.[colonne.cle]))
      for (const t of visees.get(id) ?? []) candidats.add(t)
      for (const t of candidatsCible) candidats.add(t)
      const liste: { t: string; rang: number; n: number }[] = []
      for (const t of candidats) {
        const lt = indexCible.get(t)
        if (!lt) continue
        let n = 0
        for (const x of idsDe(lt.cellules[k])) if (x === id) n++
        if (n > 0) liste.push({ t, rang: rangs.get(t) ?? 0, n })
      }
      liste.sort((a, b) => a.rang - b.rang)
      const ids = liste.flatMap((x) => Array<string>(x.n).fill(x.t))
      poser(base, id, colonne.cle, ids.length > 0 ? { etat: 'ok', valeur: ids } : undefined)
    }
  }
}

/** Ce que demande le calcul d'une colonne, préparé une fois par schéma. */
function preparer(schemas: Schemas, base: string, colonne: Colonne): Prepare {
  if (colonne.type === 'created' || colonne.type === 'modified') return { type: 'date', colonne: colonne as Colonne & { type: 'created' | 'modified' } }
  if (colonne.type === 'relation') {
    const cible = schemas.get(colonne.cible)
    const p = cible && colonneDe(cible, colonne.inverse)
    const ok = p?.type === 'relation' && p.proprietaire && p.cible === base
    return { type: 'inverse', colonne, proprietaire: ok ? p : null }
  }
  if (colonne.type === 'rollup') return { type: 'rollup', colonne, pret: preparerRollup(schemas, base, colonne) }
  if (colonne.type === 'formula') {
    const schema = schemas.get(base)!
    let f: Compilee | string
    try {
      f = compiler(colonne.expression, (cle) => colonneDe(schema, cle))
    } catch (e) {
      if (!(e instanceof ErreurFormule)) throw e
      f = e.message
    }
    return { type: 'formule', colonne, f, maintenant: /\bmaintenant\s*\(/.test(colonne.expression) }
  }
  return { type: 'formule', colonne, f: 'Colonne non calculée', maintenant: false }
}

/** Une cellule calculée d'une ligne, avec les mêmes règles que `calculer`. */
function calculerCellule(
  p: Prepare,
  base: string,
  l: LigneChargee,
  parId: Map<string, Map<string, LigneChargee>>,
  cellule: (base: string, l: LigneChargee, cle: string) => Cellule | undefined,
  enrichie: (base: string, l: LigneChargee) => LigneChargee,
  ctx: Etat['ctx'],
): Cellule | undefined {
  switch (p.type) {
    case 'date':
      if (p.colonne.type === 'created') return l.cree ? { etat: 'ok', valeur: l.cree } : undefined
      return { etat: 'ok', valeur: l.modifie ?? l.cree ?? dateLocale(l.date) }
    case 'inverse':
      return erreur('Relation miroir introuvable')
    case 'rollup': {
      const r = p.pret
      if (typeof r === 'string') return erreur(r)
      const liees = idsDe(cellule(base, l, r.relation.cle))
        .map((id) => parId.get(r.cible)!.get(id))
        .filter((x): x is LigneChargee => x !== undefined)
        .filter((x) => !r.filtre || correspond(enrichie(r.cible, x), r.schemaCible, r.filtre, ctx))
      return agreger(p.colonne.calcul, r.champ, liees.map((x) => cellule(r.cible, x, r.champ.cle)))
    }
    case 'formule': {
      if (typeof p.f === 'string') return erreur(p.f)
      try {
        const v = evaluer(p.f, (c) => lireValeur(c, cellule(base, l, c.cle)), ctx)
        return v === undefined ? undefined : { etat: 'ok', valeur: v }
      } catch (e) {
        if (!(e instanceof ErreurCalcul)) throw e
        return erreur(e.message)
      }
    }
  }
}

/** Date d'un fichier sur le disque en `AAAA-MM-JJTHH:mm` local : le repli des lignes sans `_cree` ni `_modifie` (spec §3). */
export function dateLocale(ms: number): string {
  const d = new Date(ms)
  const deux = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}T${deux(d.getHours())}:${deux(d.getMinutes())}`
}

/** Valeur d'une colonne lue par une formule : case vide = faux, texte vide = vide, erreur propagée. */
function lireValeur(c: Colonne, cellule: Cellule | undefined): ValeurFormule {
  if (!cellule) return c.type === 'checkbox' ? false : undefined
  if (cellule.etat === 'invalide') throw new ErreurCalcul(`« ${c.nom} » : ${cellule.raison}`)
  const v = cellule.valeur
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return typeof v === 'string' && v !== '' ? v : undefined
}

/** Côté non propriétaire d'une relation : les lignes de la cible qui pointent vers chaque ligne. */
function calculerInverse(
  base: string,
  colonne: ColonneRelation,
  lignes: readonly LigneChargee[],
  bases: ReadonlyMap<string, BaseACalculer>,
  poser: (base: string, id: string, cle: string, c: Cellule | undefined) => void,
) {
  const cible = bases.get(colonne.cible)
  const proprietaire = cible && colonneDe(cible.schema, colonne.inverse)
  if (!cible || proprietaire?.type !== 'relation' || !proprietaire.proprietaire || proprietaire.cible !== base) {
    for (const l of lignes) poser(base, l.id, colonne.cle, erreur('Relation miroir introuvable'))
    return
  }
  const pointeurs = new Map<string, string[]>()
  for (const t of cible.lignes) {
    const c = t.cellules[proprietaire.cle]
    if (c?.etat !== 'ok' || !Array.isArray(c.valeur)) continue
    for (const id of c.valeur) pointeurs.set(id, [...(pointeurs.get(id) ?? []), t.id])
  }
  for (const l of lignes) {
    const ids = pointeurs.get(l.id)
    if (ids) poser(base, l.id, colonne.cle, { etat: 'ok', valeur: ids })
  }
}

type RollupPret = {
  relation: ColonneRelation
  cible: string
  schemaCible: Schema
  champ: Colonne
  filtre: { colonne: string; operateur: Operateur; valeur?: unknown } | null
}

function preparerRollup(schemas: Schemas, base: string, c: ColonneRollup): RollupPret | string {
  const relation = colonneDe(schemas.get(base)!, c.relation)
  if (relation?.type !== 'relation') return `Relation « ${c.relation} » supprimée`
  const schemaCible = schemas.get(relation.cible)
  if (!schemaCible) return `Base « ${relation.cible} » introuvable`
  const champ = colonneDe(schemaCible, c.champ)
  if (!champ) return `Colonne « ${c.champ} » supprimée dans ${schemaCible.nom}`
  if (!(CALCULS as readonly string[]).includes(c.calcul)) return `Calcul « ${c.calcul} » inconnu`
  let filtre: RollupPret['filtre'] = null
  if (estObjet(c.filtre)) {
    const op = String(c.filtre.operateur)
    if (!(OPERATEURS as readonly string[]).includes(op)) return `Filtre du rollup : opérateur « ${op} » inconnu`
    filtre = {
      colonne: typeof c.filtre.colonne === 'string' ? c.filtre.colonne : c.champ,
      operateur: op as Operateur,
      ...(c.filtre.valeur !== undefined && { valeur: c.filtre.valeur }),
    }
  }
  return { relation, cible: relation.cible, schemaCible, champ, filtre }
}

/** Calcul d'un rollup sur les cellules du champ remonté, une par ligne liée. */
export function agreger(calcul: string, champ: Colonne, cellules: (Cellule | undefined)[]): Cellule | undefined {
  const ok = (valeur: Valeur): Cellule => ({ etat: 'ok', valeur })
  const case_ = natureDe(champ) === 'case'
  const valeurs = cellules.flatMap((c) => (c?.etat === 'ok' ? (Array.isArray(c.valeur) ? c.valeur : [c.valeur]) : []))
  const nonVides = valeurs.filter((v) => v !== '' && !(case_ && v === false))
  const vides = cellules.filter((c) => c === undefined || (c.etat === 'ok' && (c.valeur === '' || (Array.isArray(c.valeur) && c.valeur.length === 0) || (case_ && c.valeur === false)))).length
  const nombres = valeurs.filter((v): v is number => typeof v === 'number')
  const dates = valeurs.filter((v): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)).sort()
  const pourcent = (n: number) => (cellules.length === 0 ? undefined : ok(Math.round((n / cellules.length) * 10000) / 100))

  switch (calcul) {
    case 'afficher':
    case 'afficher_uniques': {
      const textes = nonVides.map((v) => (typeof v === 'boolean' ? (v ? '☑' : '☐') : String(v)))
      if (textes.length === 0) return undefined
      return ok(calcul === 'afficher' ? textes : [...new Set(textes)])
    }
    case 'compter':
      return ok(cellules.length)
    case 'compter_valeurs':
      return ok(nonVides.length)
    case 'compter_uniques':
      return ok(new Set(nonVides.map(String)).size)
    case 'compter_vides':
      return ok(vides)
    case 'compter_non_vides':
      return ok(cellules.length - vides)
    case 'pourcent_coches':
      return pourcent(valeurs.filter((v) => v === true).length)
    case 'pourcent_non_coches':
      return pourcent(cellules.length - valeurs.filter((v) => v === true).length)
    case 'somme':
      return nombres.length === 0 ? undefined : ok(nombres.reduce((a, b) => a + b, 0))
    case 'moyenne':
      return nombres.length === 0 ? undefined : ok(nombres.reduce((a, b) => a + b, 0) / nombres.length)
    case 'mediane': {
      if (nombres.length === 0) return undefined
      const t = [...nombres].sort((a, b) => a - b)
      const m = Math.floor(t.length / 2)
      return ok(t.length % 2 ? t[m]! : (t[m - 1]! + t[m]!) / 2)
    }
    case 'min':
      return nombres.length === 0 ? undefined : ok(Math.min(...nombres))
    case 'max':
      return nombres.length === 0 ? undefined : ok(Math.max(...nombres))
    case 'amplitude':
      return nombres.length === 0 ? undefined : ok(Math.max(...nombres) - Math.min(...nombres))
    case 'date_plus_tot':
      return dates.length === 0 ? undefined : ok(dates[0]!)
    case 'date_plus_tard':
      return dates.length === 0 ? undefined : ok(dates.at(-1)!)
    default:
      return erreur(`Calcul « ${calcul} » inconnu`)
  }
}

/**
 * Calculs qui ont un sens pour une colonne, selon sa nature : pour un rollup
 * (colonne remontée) comme pour le pied d'une colonne de tableau.
 */
export function calculsPour(c: Colonne): Calcul[] {
  const comptes: Calcul[] = ['afficher', 'afficher_uniques', 'compter', 'compter_valeurs', 'compter_uniques', 'compter_vides', 'compter_non_vides']
  switch (natureDe(c)) {
    case 'nombre':
      return [...comptes, 'somme', 'moyenne', 'mediane', 'min', 'max', 'amplitude']
    case 'case':
      return [...comptes, 'pourcent_coches', 'pourcent_non_coches']
    case 'date':
      return [...comptes, 'date_plus_tot', 'date_plus_tard']
    default:
      return comptes
  }
}
