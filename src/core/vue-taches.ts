import { isMap, type Document, type YAMLMap, type YAMLSeq } from 'yaml'
import type { BaseTaches, NoeudTache } from './base-taches'
import type { LigneChargee } from './base'
import { grouper, groupables, type Groupe } from './groupes'
import { estObjet, type Colonne } from './schema'
import { decaler } from './temps'
import { ecrireFiltre, lireFiltre, type Filtre, type Tri } from './vue'

// Présentation de la base des tâches (spec §9 « Présentation des tâches ») :
// liste ou kanban, filtres, tris, groupement et champs montrés, sous la clé
// `taches.vue` de `_espace.yaml`. Tout est facultatif : sans elle, une liste
// triée par échéance.

export type VueTaches = {
  /** Absent : liste. */
  type?: 'kanban'
  /** Groupement de la liste : une colonne, dont celle de l'échéance (par période). */
  groupe?: string
  /** Colonne qui forme les colonnes du kanban ; absente : celle de « fait ». */
  colonnes?: string
  ordre_colonnes?: string[]
  filtres?: Filtre[]
  tris?: Tri[]
  /** Champs montrés en plus de l'échéance et des liens. */
  champs?: string[]
  /** Cache les cases à cocher des autres bases. */
  sans_textes?: true
}
export type ModificationVueTaches = { [K in keyof VueTaches]?: VueTaches[K] | undefined }

const chaines = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s !== '') : [])

/** Lecture tolérante : ce qui est mal formé est ignoré ; `undefined` si rien n'est réglé. */
export function lireVueTaches(brut: unknown): VueTaches | undefined {
  if (!estObjet(brut)) return undefined
  const filtres = (Array.isArray(brut.filtres) ? brut.filtres : []).flatMap((f): Filtre[] => {
    const lu = lireFiltre(f)
    return typeof lu === 'string' ? [] : [lu]
  })
  const tris = (Array.isArray(brut.tris) ? brut.tris : []).flatMap((t): Tri[] =>
    estObjet(t) && typeof t.colonne === 'string' ? [{ colonne: t.colonne, sens: t.sens === 'desc' ? 'desc' : 'asc' }] : [],
  )
  const ordre = chaines(brut.ordre_colonnes)
  const champs = chaines(brut.champs)
  const vue: VueTaches = {
    ...(brut.type === 'kanban' && { type: 'kanban' }),
    ...(typeof brut.groupe === 'string' && brut.groupe !== '' && { groupe: brut.groupe }),
    ...(typeof brut.colonnes === 'string' && brut.colonnes !== '' && { colonnes: brut.colonnes }),
    ...(ordre.length > 0 && { ordre_colonnes: ordre }),
    ...(filtres.length > 0 && { filtres }),
    ...(tris.length > 0 && { tris }),
    ...(champs.length > 0 && { champs }),
    ...(brut.sans_textes === true && { sans_textes: true }),
  }
  return Object.keys(vue).length > 0 ? vue : undefined
}

/** Réécrit les clés modifiées sous `vue` ; une valeur vide retire la clé, et `vue` avec sa dernière clé. */
export function ecrireVueTaches(doc: Document, taches: YAMLMap, modifs: ModificationVueTaches): void {
  const existante = taches.get('vue')
  const vue = isMap(existante) ? existante : (doc.createNode({}) as YAMLMap)
  for (const [cle, v] of Object.entries(modifs)) {
    if (v === undefined || (Array.isArray(v) && v.length === 0)) vue.delete(cle)
    else if (cle === 'filtres' || cle === 'tris') {
      const seq = doc.createNode(cle === 'filtres' ? (v as Filtre[]).map(ecrireFiltre) : v) as YAMLSeq
      // Un filtre ou un tri par ligne, comme dans une vue.
      for (const item of seq.items) if (isMap(item)) item.flow = true
      vue.set(cle, seq)
    } else vue.set(cle, doc.createNode(v, { flow: true }))
  }
  if (vue.items.length === 0) taches.delete('vue')
  else taches.set('vue', vue)
}

// ── Échéance ─────────────────────────────────────────────────────

export const PERIODES = ['retard', 'aujourdhui', 'semaine', 'plus_tard', 'sans'] as const
export type Periode = (typeof PERIODES)[number]
export const LIBELLES_PERIODES: Record<Periode, string> = {
  retard: 'En retard',
  aujourdhui: 'Aujourd’hui',
  semaine: '7 prochains jours',
  plus_tard: 'Plus tard',
  sans: 'Sans échéance',
}

/** Période d'une échéance ; « 7 prochains jours » commence demain. */
export function periodeDe(echeance: string | null, aujourdhui: string): Periode {
  if (echeance === null) return 'sans'
  if (echeance < aujourdhui) return 'retard'
  if (echeance === aujourdhui) return 'aujourdhui'
  return echeance <= decaler(aujourdhui, 7) ? 'semaine' : 'plus_tard'
}

// ── Groupes et kanban ────────────────────────────────────────────

const TYPES_KANBAN: readonly Colonne['type'][] = ['select', 'checkbox', 'relation', 'multiselect']
/** L'auto-relation des sous-tâches se lit déjà dans l'arbre : elle ne groupe rien. */
const horsSousTaches = (t: BaseTaches) => (c: Colonne) => !(c.type === 'relation' && c.cible === t.base)

/** Colonnes par lesquelles grouper la liste, l'échéance en tête. */
export function groupablesTaches(t: BaseTaches): Colonne[] {
  return [...(t.echeance ? [t.echeance] : []), ...groupables(t.depot.schema).filter((c) => c.cle !== t.depot.schema.champTitre && horsSousTaches(t)(c))]
}

export function colonnesKanban(t: BaseTaches): Colonne[] {
  return t.depot.schema.colonnes.filter((c) => TYPES_KANBAN.includes(c.type) && horsSousTaches(t)(c))
}

/** Colonne qui forme le kanban : celle réglée si elle convient, sinon celle de « fait ». */
export function colonneKanban(t: BaseTaches): Colonne {
  return colonnesKanban(t).find((c) => c.cle === t.vue.colonnes) ?? t.fait
}

/** Champs réglés qui existent, dans l'ordre du schéma. */
export function champsTaches(t: BaseTaches): Colonne[] {
  return t.depot.schema.colonnes.filter((c) => t.vue.champs?.includes(c.cle))
}

/** La case « fait » se lit « À faire » et « Fait », pas « Non coché » et « Coché ». */
export function libelleGroupe(t: BaseTaches, colonne: Colonne, g: Pick<Groupe, 'cle' | 'libelle'>): string {
  if (colonne.cle !== t.fait.cle || colonne.type !== 'checkbox') return g.libelle
  return g.cle === 'oui' ? 'Fait' : 'À faire'
}

export type GroupeTaches = { cle: string; libelle: string; couleur?: string; noeuds: NoeudTache[] }

/**
 * Répartit les tâches de premier niveau ; leurs sous-tâches les suivent.
 * `null` sans groupement réglé. Par échéance, les tâches faites vont à part,
 * en dernier : une date passée n'y est plus un retard.
 */
export function grouperTaches(
  t: BaseTaches,
  noeuds: readonly NoeudTache[],
  o: { aujourdhui: string; echeance: (l: LigneChargee) => string | null; faite: (l: LigneChargee) => boolean; titre: (c: Colonne | undefined) => (id: string) => string | null; origine: (c: Colonne) => Colonne | undefined },
): GroupeTaches[] | null {
  const colonne = groupablesTaches(t).find((c) => c.cle === t.vue.groupe)
  if (!colonne) return null
  if (colonne.cle === t.echeance?.cle) {
    const par = new Map<Periode | 'faites', NoeudTache[]>()
    for (const n of noeuds) {
      const cle = o.faite(n.ligne) ? 'faites' : periodeDe(o.echeance(n.ligne), o.aujourdhui)
      par.set(cle, [...(par.get(cle) ?? []), n])
    }
    return ([...PERIODES, 'faites'] as const).flatMap((cle) => {
      const siens = par.get(cle)
      return siens ? [{ cle, libelle: cle === 'faites' ? 'Faites' : LIBELLES_PERIODES[cle], noeuds: siens }] : []
    })
  }
  const parId = new Map(noeuds.map((n) => [n.ligne.id, n]))
  const origine = o.origine(colonne)
  return grouper(noeuds.map((n) => ({ ligne: n.ligne, sortira: false })), colonne, o.titre(origine ?? colonne), false, origine).map((g) => ({
    cle: g.cle,
    libelle: libelleGroupe(t, colonne, g),
    ...(g.couleur && { couleur: g.couleur }),
    noeuds: g.lignes.map((l) => parId.get(l.ligne.id)!),
  }))
}

