import { describe, expect, it } from 'vitest'
import { arbreComplet, echeanceDe, estFaite, lignesTaches, resoudreBaseTaches, trierTaches, type BaseTaches } from './base-taches'
import { DepotEspace } from './depot-espace'
import { lireEspace, modifierEspace } from './espace-config'
import { FICHIERS_RELATIONS } from './fixtures/espace-relations'
import { AdaptateurCompteur, aleatoire, minuteur } from './fixtures/outils'
import type { LigneChargee } from './base'
import { colonneKanban, colonnesKanban, groupablesTaches, grouperTaches, libelleGroupe, lireVueTaches, periodeDe } from './vue-taches'

const BASE = 'taches:\n  base: taches # les miennes\n  fait: fait\n  echeance: echeance\n'

async function ouvrir(config: string) {
  const a = new AdaptateurCompteur({ ...FICHIERS_RELATIONS, '_espace.yaml': config })
  const espace = await DepotEspace.ouvrir(a, { aleatoire, planifier: minuteur().planifier, aujourdhui: () => '2026-09-24' })
  const t = (): BaseTaches => {
    const r = resoudreBaseTaches(espace.etat(), espace.etat().taches)
    if (!r?.ok) throw new Error('non résolue')
    return r.taches
  }
  return { a, espace, t }
}

const titre = (l: LigneChargee) => (l.cellules.titre as { valeur: string }).valeur

function groupes(espace: DepotEspace, t: BaseTaches, faite: (l: LigneChargee) => boolean = (l) => estFaite(t, l)) {
  return grouperTaches(t, arbreComplet(t, lignesTaches(espace.etat(), t)), {
    aujourdhui: '2026-09-24',
    echeance: (l) => echeanceDe(t, l),
    faite,
    titre: (c) => (id) => (c?.type === 'relation' ? (espace.etat().titres.get(c.cible)?.get(id) ?? null) : null),
    origine: () => undefined,
  })?.map((g) => [g.libelle, g.noeuds.map((n) => titre(n.ligne))])
}

describe('présentation des tâches : lecture et écriture', () => {
  it('lit ce qui est bien formé, ignore le reste', () => {
    expect(lireVueTaches(undefined)).toBeUndefined()
    expect(lireVueTaches({ type: 'timeline', filtres: 'non', tris: [{ sens: 'asc' }], champs: [3] })).toBeUndefined()
    expect(lireVueTaches({ type: 'kanban', filtres: [{ colonne: 'statut', operateur: 'magie' }, { colonne: 'fait', operateur: 'vide' }], tris: [{ colonne: 'heures', sens: 'desc' }], sans_textes: true })).toEqual({
      type: 'kanban',
      filtres: [{ colonne: 'fait', operateur: 'vide' }],
      tris: [{ colonne: 'heures', sens: 'desc' }],
      sans_textes: true,
    })
  })

  it('n’écrit que les clés modifiées, garde le reste, et retire `vue` avec sa dernière clé', () => {
    const inconnue = `${BASE}  vue:\n    a_venir: 1\n`
    const un = modifierEspace(inconnue, { type: 'vue_taches', modifs: { type: 'kanban', filtres: [{ colonne: 'statut', operateur: 'parmi', valeur: ['À faire'] }] } })
    expect(un).toContain('# les miennes')
    expect(un).toContain('a_venir: 1')
    expect(un).toContain('- { colonne: statut, operateur: parmi, valeur: [ À faire ] }')
    expect(lireEspace(un).taches?.vue?.type).toBe('kanban')
    const deux = modifierEspace(BASE, { type: 'vue_taches', modifs: { groupe: 'projet' } })
    expect(modifierEspace(deux, { type: 'vue_taches', modifs: { groupe: undefined } })).not.toContain('vue')
  })

  it('sans base des tâches, refuse ; changer une colonne de la base garde la présentation', () => {
    expect(() => modifierEspace('version: 1\n', { type: 'vue_taches', modifs: { type: 'kanban' } })).toThrow('Aucune base des tâches')
    const texte = modifierEspace(BASE, { type: 'vue_taches', modifs: { tris: [{ colonne: 'heures', sens: 'asc' }] } })
    const taches = lireEspace(texte).taches!
    expect(lireEspace(modifierEspace(texte, { type: 'regler_taches', taches: { ...taches, fait: 'statut' } })).taches).toEqual({ ...taches, fait: 'statut' })
  })
})

describe('présentation des tâches : tri, périodes, groupes', () => {
  it('périodes d’une échéance, bornes comprises', () => {
    const p = (e: string | null) => periodeDe(e, '2026-12-28')
    expect([p(null), p('2026-12-27'), p('2026-12-28'), p('2026-12-29'), p('2027-01-04'), p('2027-01-05')]).toEqual(['sans', 'retard', 'aujourdhui', 'semaine', 'semaine', 'plus_tard'])
  })

  it('les tris réglés remplacent l’échéance ; une colonne disparue y ramène', async () => {
    const tri = async (colonne: string) => {
      const { espace, t } = await ouvrir(`${BASE}  vue: { tris: [{ colonne: ${colonne}, sens: desc }] }\n`)
      return trierTaches(t(), lignesTaches(espace.etat(), t())).map(titre)
    }
    expect(await tri('heures')).toEqual(['B', 'A', 'C'])
    expect(await tri('titre')).toEqual(['C', 'B', 'A'])
    expect(await tri('disparue')).toEqual(['B', 'A', 'C'])
  })

  it('par échéance : les faites à part, sauf celles qu’on vient de cocher', async () => {
    const { espace, t } = await ouvrir(`${BASE}  vue: { groupe: echeance }\n`)
    expect(groupes(espace, t())).toEqual([['En retard', ['B']], ['Sans échéance', ['C']], ['Faites', ['A']]])
    expect(groupes(espace, t(), () => false)).toEqual([['En retard', ['B']], ['7 prochains jours', ['A']], ['Sans échéance', ['C']]])
  })

  it('par colonne : options dans leur ordre, relation par titre, case fait en clair ; sans réglage, rien', async () => {
    const par = async (cle: string) => {
      const { espace, t } = await ouvrir(`${BASE}  vue: { groupe: ${cle} }\n`)
      return groupes(espace, t())
    }
    expect(await par('statut')).toEqual([['À faire', ['A']], ['Terminé', ['B']], ['Sans statut', ['C']]])
    expect((await par('projet'))?.[0]).toEqual(['Navi', ['B', 'A']])
    expect(await par('fait')).toEqual([['À faire', ['B', 'C']], ['Fait', ['A']]])
    expect(await par('disparue')).toBeUndefined()
  })

  it('kanban : la colonne de « fait » par défaut, celle réglée si elle convient ; jamais les sous-tâches', async () => {
    const { espace, t } = await ouvrir(BASE)
    expect(colonneKanban(t()).cle).toBe('fait')
    await espace.modifierVueTaches({ colonnes: 'statut' })
    expect(colonneKanban(t()).cle).toBe('statut')
    await espace.modifierVueTaches({ colonnes: 'heures' })
    expect(colonneKanban(t()).cle).toBe('fait')
    expect(libelleGroupe(t(), colonneKanban(t()), { cle: 'oui', libelle: 'Coché' })).toBe('Fait')
    await espace.activerSousTaches()
    expect(colonnesKanban(t()).map((c) => c.cle)).toEqual(['projet', 'statut', 'fait'])
    expect(groupablesTaches(t()).map((c) => c.cle)).toEqual(['echeance', 'projet', 'statut', 'fait'])
  })
})

describe('présentation des tâches : suit le schéma', () => {
  const CONFIG = 'taches:\n  base: taches\n  fait: statut\n  terminees: [Terminé]\n  vue:\n    ordre_colonnes: [Terminé, À faire]\n    filtres: [{ colonne: statut, operateur: different_de, valeur: Terminé }]\n'

  it('renommer une option suit dans les filtres, l’ordre du kanban et les options terminées', async () => {
    const { a, espace } = await ouvrir(CONFIG)
    await espace.renommerOption('taches', 'statut', 'Terminé', 'Livré')
    expect(await a.lire('_espace.yaml')).not.toContain('Terminé')
    expect(espace.etat().taches).toMatchObject({ terminees: ['Livré'], vue: { ordre_colonnes: ['Livré', 'À faire'], filtres: [{ valeur: 'Livré' }] } })
  })

  it('renommer une option d’une autre colonne que « fait » suit aussi', async () => {
    const { espace } = await ouvrir(CONFIG.replace('fait: statut\n  terminees: [Terminé]', 'fait: fait').replace('vue:\n', 'vue:\n    colonnes: statut\n'))
    await espace.renommerOption('taches', 'statut', 'Terminé', 'Livré')
    expect(espace.etat().taches?.vue).toMatchObject({ ordre_colonnes: ['Livré', 'À faire'], filtres: [{ valeur: 'Livré' }] })
  })

  it('changer le type d’une colonne traduit le filtre', async () => {
    const { espace } = await ouvrir(CONFIG.replace('fait: statut\n  terminees: [Terminé]', 'fait: fait'))
    await espace.changerType('taches', 'statut', 'multiselect')
    expect(espace.etat().taches?.vue?.filtres).toEqual([{ colonne: 'statut', operateur: 'pas_parmi', valeur: ['Terminé'] }])
  })
})
