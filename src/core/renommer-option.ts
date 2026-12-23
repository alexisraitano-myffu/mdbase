import type { ConfigTaches } from './espace-config'
import { estAnalyse, estPropre, type Dashboard, type OperationDashboard } from './dashboard'
import type { MiseEnPage, ModificationMiseEnPage, NiveauContenus } from './mise-en-page'
import { colonne, colonneOrigine, estObjet, type Schema } from './schema'
import type { ModificationVue, Niveau, Vue } from './vue'

// Renommer une option (spec §3) : en plus des lignes, ce qui la cite par son
// libellé doit suivre, sinon un filtre ne retiendrait plus rien sans le dire.
// Suivent les réglages structurés : filtres des vues, des mises en page, des
// rollups et des dashboards, ordre des colonnes d'un kanban, options
// « terminées » de la base des tâches. Le texte libre (formules, SQL, couleurs
// et états d'un dashboard) n'est jamais réécrit : il est signalé.

export type RenommageOption = { base: string; cle: string; ancien: string; nouveau: string }

export type SourceRenommage = {
  bases: Iterable<{ id: string; schema: Schema; vues: readonly Vue[]; pages: readonly MiseEnPage[] }>
  dashboards: readonly { id: string; dashboard: Dashboard | null }[]
  taches: ConfigTaches | undefined
}

export type SuiteRenommage = {
  vues: { base: string; id: string; modifs: ModificationVue }[]
  pages: { base: string; id: string; modifs: ModificationMiseEnPage }[]
  rollups: { base: string; cle: string; filtre: Record<string, unknown> }[]
  dashboards: { id: string; operations: OperationDashboard[] }[]
  taches: ConfigTaches | null
  /** Ce qui suit, en clair, pour l'aperçu. */
  suivis: string[]
  /** Ce qui cite l'option en texte libre, à relire à la main. */
  aVerifier: string[]
}

export function suiteRenommage(source: SourceRenommage, r: RenommageOption): SuiteRenommage {
  const bases = [...source.bases]
  const schemas = new Map(bases.map((b) => [b.id, b.schema]))
  const visee = colonne(schemas.get(r.base)!, r.cle)
  const suite: SuiteRenommage = { vues: [], pages: [], rollups: [], dashboards: [], taches: null, suivis: [], aVerifier: [] }

  /** La colonne montre-t-elle cette option : la colonne elle-même, ou un rollup qui en affiche les valeurs. */
  const porte = (base: string, cle: string | undefined) => {
    const schema = schemas.get(base)
    const c = cle !== undefined && schema ? colonne(schema, cle) : undefined
    return c !== undefined && visee !== undefined && colonneOrigine((b) => schemas.get(b), base, c) === visee
  }
  const cibleDe = (base: string, relation: string) => {
    const schema = schemas.get(base)
    const c = schema && colonne(schema, relation)
    return c?.type === 'relation' ? c.cible : undefined
  }
  const label = (x: unknown) => (x === r.ancien ? r.nouveau : x)
  /** Filtres (ou pastilles) dont la valeur suit ; `null` si aucun ne cite l'option. */
  const filtres = <F extends { colonne?: string; valeur?: unknown }>(liste: readonly F[] | undefined, baseDe: (f: F) => string | undefined): F[] | null => {
    let change = false
    const suivants = (liste ?? []).map((f) => {
      const base = baseDe(f)
      if (base === undefined || !porte(base, f.colonne)) return f
      const cite = Array.isArray(f.valeur) ? f.valeur.includes(r.ancien) : f.valeur === r.ancien
      if (!cite) return f
      change = true
      return { ...f, valeur: Array.isArray(f.valeur) ? f.valeur.map(label) : r.nouveau }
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
    const ordre = porte(base, v.groupe) && v.ordreGroupes?.includes(r.ancien) ? v.ordreGroupes.map((x) => (x === r.ancien ? r.nouveau : x)) : null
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
      if (c.type === 'formula' && citeEnTexte(c.expression, r.ancien)) suite.aVerifier.push(`formule « ${c.nom} » de ${b.schema.nom}`)
      if (c.type !== 'rollup' || !estObjet(c.filtre)) continue
      const cible = cibleDe(b.id, c.relation)
      // Sans colonne, le filtre d'un rollup porte sur la colonne remontée.
      const sur = typeof c.filtre.colonne === 'string' ? c.filtre.colonne : c.champ
      const f = filtres([{ colonne: sur, valeur: c.filtre.valeur }], () => cible)
      if (!f) continue
      suite.rollups.push({ base: b.id, cle: c.cle, filtre: { ...c.filtre, valeur: f[0]!.valeur } })
      suite.suivis.push(`rollup « ${c.nom} » de ${b.schema.nom}`)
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
    const libre = [d.requetes, d.parametres, d.couleurs, d.etats, d.rangees.flatMap((x) => x.blocs.filter(estAnalyse))]
    if (cite(libre, r.ancien)) suite.aVerifier.push(`dashboard « ${d.nom} » (requêtes, couleurs ou états)`)
  }

  const t = source.taches
  if (t?.base === r.base && t.fait === r.cle && t.terminees?.includes(r.ancien)) {
    suite.taches = { ...t, terminees: t.terminees.map((x) => (x === r.ancien ? r.nouveau : x)) }
    suite.suivis.push('options « terminées » de la base des tâches')
  }
  return suite
}

/** Le libellé entre guillemets dans une formule ou une requête SQL (où une apostrophe se double). */
function citeEnTexte(texte: string, label: string): boolean {
  return texte.includes(`"${label}"`) || texte.includes(`'${label.replaceAll("'", "''")}'`)
}

function cite(x: unknown, label: string): boolean {
  if (typeof x === 'string') return x === label || citeEnTexte(x, label)
  if (Array.isArray(x)) return x.some((y) => cite(y, label))
  return estObjet(x) && Object.entries(x).some(([k, v]) => k === label || cite(v, label))
}
