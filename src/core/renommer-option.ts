import { estAnalyse } from './dashboard'
import type { ConfigTaches } from './espace-config'
import { suivreReglages, type FiltreCite, type SourceReglages, type SuiteReglages } from './reglages-suivis'
import { colonne, colonneOrigine, estObjet } from './schema'

// Renommer une option (spec §3) : en plus des lignes, les réglages qui la
// citent par son libellé suivent (`suivreReglages`), et les options
// « terminées » de la base des tâches. Le texte libre (formules, SQL, couleurs
// et états d'un dashboard) n'est jamais réécrit : il est signalé.

export type RenommageOption = { base: string; cle: string; ancien: string; nouveau: string }

export type SuiteRenommage = SuiteReglages & {
  /** Ce qui cite l'option en texte libre, à relire à la main. */
  aVerifier: string[]
}

export function suiteRenommage(source: SourceReglages & { taches: ConfigTaches | undefined }, r: RenommageOption): SuiteRenommage {
  const bases = [...source.bases]
  const schemas = new Map(bases.map((b) => [b.id, b.schema]))
  const visee = colonne(schemas.get(r.base)!, r.cle)
  /** La colonne montre-t-elle cette option : la colonne elle-même, ou un rollup qui en affiche les valeurs. */
  const porte = (base: string, cle: string | undefined) => {
    const schema = schemas.get(base)
    const c = cle !== undefined && schema ? colonne(schema, cle) : undefined
    return c !== undefined && visee !== undefined && colonneOrigine((b) => schemas.get(b), base, c) === visee
  }
  const label = (x: unknown) => (x === r.ancien ? r.nouveau : x)
  const suivre = (ordre: readonly string[]) => ordre.map((x) => (x === r.ancien ? r.nouveau : x))
  const suite = suivreReglages(
    { bases, dashboards: source.dashboards, taches: source.taches },
    {
      filtre: <F extends FiltreCite>(base: string, f: F): F => {
        const cite = Array.isArray(f.valeur) ? f.valeur.includes(r.ancien) : f.valeur === r.ancien
        if (!cite || !porte(base, f.colonne)) return f
        return { ...f, valeur: Array.isArray(f.valeur) ? f.valeur.map(label) : r.nouveau }
      },
      ordre: (base, cle, ordre) => (porte(base, cle) && ordre.includes(r.ancien) ? suivre(ordre) : null),
    },
  )

  const aVerifier: string[] = []
  for (const b of bases) {
    for (const c of b.schema.colonnes) if (c.type === 'formula' && citeEnTexte(c.expression, r.ancien)) aVerifier.push(`formule « ${c.nom} » de ${b.schema.nom}`)
  }
  for (const { dashboard: d } of source.dashboards) {
    if (!d) continue
    const libre = [d.requetes, d.parametres, d.couleurs, d.etats, d.rangees.flatMap((x) => x.blocs.filter(estAnalyse))]
    if (cite(libre, r.ancien)) aVerifier.push(`dashboard « ${d.nom} » (requêtes, couleurs ou états)`)
  }

  const t = source.taches
  const change = t?.base === r.base && t.fait === r.cle && t.terminees?.includes(r.ancien)
  return {
    ...suite,
    suivis: [...suite.suivis, ...(change ? ['options « terminées » de la base des tâches'] : [])],
    taches: change ? { ...(suite.taches ?? t), terminees: suivre(t.terminees!) } : suite.taches,
    aVerifier,
  }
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
