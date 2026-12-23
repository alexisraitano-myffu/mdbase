import { estAnalyse, estPropre, type Dashboard, type OperationDashboard } from './dashboard'
import type { ConfigTaches } from './espace-config'
import type { MiseEnPage, ModificationMiseEnPage, NiveauContenus } from './mise-en-page'
import { colonne, estObjet, type Schema } from './schema'
import type { ModificationVue, Niveau, Operateur, Vue } from './vue'

// Réglages qui citent une colonne et ses valeurs, partout dans l'espace :
// filtres des vues (pastilles, groupes OU, niveaux dépliés), des contenus liés,
// des rollups et des dashboards, ordre des colonnes d'un kanban. Renommer une
// option ou changer le type d'une colonne les fait suivre d'un même parcours,
// sinon un filtre ne retiendrait plus rien sans le dire.

export type SourceReglages = {
  bases: Iterable<{ id: string; schema: Schema; vues: readonly Vue[]; pages: readonly MiseEnPage[] }>
  dashboards: readonly { id: string; dashboard: Dashboard | null }[]
  taches?: ConfigTaches | undefined
}

export type SuiteReglages = {
  vues: { base: string; id: string; modifs: ModificationVue }[]
  pages: { base: string; id: string; modifs: ModificationMiseEnPage }[]
  rollups: { base: string; cle: string; filtre: Record<string, unknown> }[]
  dashboards: { id: string; operations: OperationDashboard[] }[]
  /** Base des tâches à réécrire (filtres de sa présentation, ordre de son kanban) ; `null` si rien n'y change. */
  taches: ConfigTaches | null
  /** Ce qui suit, en clair, pour l'aperçu. */
  suivis: string[]
}

/** Filtre ou pastille, quel que soit l'endroit où il est écrit. */
export type FiltreCite = { colonne?: string; operateur?: Operateur; valeur?: unknown }

export type ReglesSuite = {
  /** Le filtre à écrire à la place ; le même objet s'il ne change pas. */
  filtre: <F extends FiltreCite>(base: string, f: F) => F
  /** Ordre des colonnes d'un kanban groupé par `cle` ; `null` s'il ne change pas. */
  ordre?: (base: string, cle: string, ordre: readonly string[]) => string[] | null
}

export function suivreReglages(source: SourceReglages, regles: ReglesSuite): SuiteReglages {
  const bases = [...source.bases]
  const schemas = new Map(bases.map((b) => [b.id, b.schema]))
  const suite: SuiteReglages = { vues: [], pages: [], rollups: [], dashboards: [], taches: null, suivis: [] }

  const cibleDe = (base: string, relation: string) => {
    const schema = schemas.get(base)
    const c = schema && colonne(schema, relation)
    return c?.type === 'relation' ? c.cible : undefined
  }
  /** Filtres changés ; `null` si aucun ne l'est. */
  const filtres = <F extends FiltreCite>(liste: readonly F[] | undefined, baseDe: (f: F) => string | undefined): F[] | null => {
    let change = false
    const suivants = (liste ?? []).map((f) => {
      const base = baseDe(f)
      const suivant = base === undefined ? f : regles.filtre(base, f)
      if (suivant !== f) change = true
      return suivant
    })
    return change ? suivants : null
  }

  const niveaux = (base: string, liste: readonly Niveau[] | undefined): Niveau[] | null => {
    let change = false
    const suivants = (liste ?? []).map((n) => {
      const cible = cibleDe(base, n.relation)
      if (cible === undefined) return n
      const f = filtres(n.filtres, () => cible)
      const d = niveaux(cible, n.deplier)
      if (!f && !d) return n
      change = true
      return { ...n, ...(f && { filtres: f }), ...(d && { deplier: d }) }
    })
    return change ? suivants : null
  }

  const vue = (base: string, v: Vue): ModificationVue | null => {
    const dansBase = () => base
    const f = filtres(v.filtres, dansBase)
    const groupes = (v.filtresOu ?? []).map((g) => filtres(g, dansBase))
    const rapides = filtres(v.filtresRapides, dansBase)
    const deplier = niveaux(base, v.deplier)
    const ordre = v.groupe !== undefined && v.ordreGroupes ? regles.ordre?.(base, v.groupe, v.ordreGroupes) : null
    const modifs: ModificationVue = {
      ...(f && { filtres: f }),
      ...(groupes.some(Boolean) && { filtresOu: v.filtresOu!.map((g, i) => groupes[i] ?? g) }),
      ...(rapides && { filtresRapides: rapides }),
      ...(deplier && { deplier }),
      ...(ordre && { ordreGroupes: ordre }),
    }
    return Object.keys(modifs).length > 0 ? modifs : null
  }

  const contenus = (base: string, n: NiveauContenus | undefined): NiveauContenus | null => {
    const cible = n && cibleDe(base, n.relation)
    if (!n || cible === undefined) return null
    const f = filtres(n.filtres, () => cible)
    const puis = contenus(cible, n.puis)
    return f || puis ? { ...n, ...(f && { filtres: f }), ...(puis && { puis }) } : null
  }

  for (const b of bases) {
    for (const v of b.vues) {
      const modifs = vue(b.id, v)
      if (!modifs) continue
      suite.vues.push({ base: b.id, id: v.id, modifs })
      suite.suivis.push(`vue « ${v.nom} » de ${b.schema.nom}`)
    }
    for (const p of b.pages) {
      const c = contenus(b.id, p.contenus)
      const onglets = p.onglets.map((o) => {
        const liees = o.type === 'taches' ? contenus(b.id, o.liees) : null
        return liees ? { ...o, liees } : o
      })
      const change = onglets.some((o, i) => o !== p.onglets[i])
      if (!c && !change) continue
      suite.pages.push({ base: b.id, id: p.id, modifs: { ...(c && { contenus: c }), ...(change && { onglets }) } })
      suite.suivis.push(`mise en page « ${p.nom} » de ${b.schema.nom}`)
    }
    for (const c of b.schema.colonnes) {
      if (c.type !== 'rollup' || !estObjet(c.filtre)) continue
      const cible = cibleDe(b.id, c.relation)
      // Sans colonne, le filtre d'un rollup porte sur la colonne remontée.
      const sur = typeof c.filtre.colonne === 'string' ? c.filtre.colonne : c.champ
      const f = filtres([{ colonne: sur, operateur: c.filtre.operateur as Operateur, valeur: c.filtre.valeur }], () => cible)?.[0]
      if (!f) continue
      suite.rollups.push({ base: b.id, cle: c.cle, filtre: { ...c.filtre, operateur: f.operateur, valeur: f.valeur } })
      suite.suivis.push(`rollup « ${c.nom} » de ${b.schema.nom}`)
    }
  }

  const t = source.taches
  if (t?.vue) {
    const f = filtres(t.vue.filtres, () => t.base)
    const ordre = t.vue.ordre_colonnes ? regles.ordre?.(t.base, t.vue.colonnes ?? t.fait, t.vue.ordre_colonnes) : null
    if (f || ordre) {
      suite.taches = { ...t, vue: { ...t.vue, ...(f && { filtres: f }), ...(ordre && { ordre_colonnes: ordre }) } }
      suite.suivis.push('présentation de « Toutes les tâches »')
    }
  }

  for (const { id, dashboard: d } of source.dashboards) {
    if (!d) continue
    const operations: OperationDashboard[] = []
    const f = filtres(d.filtres, (x) => x.base)
    if (f) operations.push({ type: 'filtres', filtres: f })
    const pastilles = filtres(d.filtresRapides, (x) => x.base)
    if (pastilles) operations.push({ type: 'filtres_rapides', pastilles })
    d.rangees.forEach((rangee, i) =>
      rangee.blocs.forEach((bloc, j) => {
        const modifs = !estAnalyse(bloc) && estPropre(bloc) ? vue(bloc.base, bloc.vue) : null
        if (modifs) operations.push({ type: 'modifier_vue', place: { rangee: i, bloc: j }, modifs })
      }),
    )
    if (operations.length > 0) {
      suite.dashboards.push({ id, operations })
      suite.suivis.push(`dashboard « ${d.nom} »`)
    }
  }
  return suite
}
