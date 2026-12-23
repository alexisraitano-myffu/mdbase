import { describe, expect, it } from 'vitest'
import { DepotEspace } from './depot-espace'
import { FICHIERS_RELATIONS, SCHEMA_TACHES } from './fixtures/espace-relations'
import { AdaptateurCompteur, aleatoire, minuteur } from './fixtures/outils'

// Renommer une option (spec §3) : les lignes et tout réglage qui la cite suivent.

const SCHEMA = SCHEMA_TACHES.replace('options: [À faire, Terminé] }', 'options: [{ label: À faire }, { label: Terminé, couleur: vert }] } # suivi').concat('  - { cle: etiquettes, nom: Étiquettes, type: multiselect, options: [Web, Terminé] }\n')

async function ouvrir(extra: Record<string, string> = {}) {
  const a = new AdaptateurCompteur({ ...FICHIERS_RELATIONS, 'taches/_schema.yaml': SCHEMA, ...extra })
  const m = minuteur()
  const espace = await DepotEspace.ouvrir(a, { aleatoire, planifier: m.planifier, aujourdhui: () => '2026-12-23' })
  return { a, espace, ecrire: async () => (m.avancer(), espace.vider()) }
}

describe('renommerOption', () => {
  it('réécrit les seules lignes qui l’ont, garde sa place, sa couleur et le reste du fichier', async () => {
    const b = '---\nid: t0000002\ntitre: B\nstatut: Terminé # fait en mai\nperso: gardé\netiquettes: [Web, Terminé]\n---\nLe corps, Terminé.\n'
    const { a, espace } = await ouvrir({ 'taches/b--t0000002.md': b })
    const avant = await a.lire('taches/a--t0000001.md')
    expect(await espace.renommerOption('taches', 'statut', 'Terminé', 'Livré : ok')).toBe(1)
    const texte = await a.lire('taches/b--t0000002.md')
    expect(texte).toContain('statut: "Livré : ok"')
    expect(texte).toContain('perso: gardé\n')
    // L'autre colonne a une option du même nom : elle ne bouge pas.
    expect(texte).toMatch(/etiquettes:.*Terminé|etiquettes:\n.*Web\n.*Terminé/)
    expect(texte).toContain('Le corps, Terminé.')
    expect(await a.lire('taches/a--t0000001.md')).toBe(avant)
    const schema = await a.lire('taches/_schema.yaml')
    expect(schema).toContain('# suivi')
    const c = espace.etat().bases.get('taches')!.depot!.schema.colonnes
    expect(c.find((x) => x.cle === 'statut')).toMatchObject({ options: [{ label: 'À faire' }, { label: 'Livré : ok', couleur: 'vert' }] })
    expect(c.find((x) => x.cle === 'etiquettes')).toMatchObject({ options: [{ label: 'Web' }, { label: 'Terminé' }] })
  })

  it('choix multiple : l’option change dans la liste, à sa place', async () => {
    const { a, espace } = await ouvrir({ 'taches/b--t0000002.md': '---\nid: t0000002\ntitre: B\netiquettes: [Web, Terminé]\n---\n' })
    expect(await espace.renommerOption('taches', 'etiquettes', 'Web', 'Site')).toBe(1)
    expect(espace.etat().bases.get('taches')!.depot!.lignes().find((l) => l.id === 't0000002')!.cellules.etiquettes).toEqual({ etat: 'ok', valeur: ['Site', 'Terminé'] })
    expect(await a.lire('taches/b--t0000002.md')).toContain('Site')
  })

  it('une modification pas encore écrite est gardée', async () => {
    const { a, espace, ecrire } = await ouvrir()
    espace.etat().bases.get('taches')!.depot!.modifier('taches/a--t0000001.md', 'statut', 'Terminé')
    expect(await espace.renommerOption('taches', 'statut', 'Terminé', 'Livré')).toBe(2)
    await ecrire()
    expect(await a.lire('taches/a--t0000001.md')).toContain('statut: Livré\n')
  })

  it('suivent : vues, niveaux dépliés, contenus liés, rollups, dashboards et base des tâches', async () => {
    const { a, espace } = await ouvrir({
      'taches/_vues/suivi.yaml':
        'nom: Suivi\ntype: kanban\ngroupe: statut\nordre_groupes: [Terminé, À faire]\nfiltres:\n  - { colonne: statut, operateur: parmi, valeur: [Terminé, À faire] }\n  - { colonne: etiquettes, operateur: parmi, valeur: [Terminé] }\nfiltres_ou:\n  - [{ colonne: statut, operateur: egal, valeur: Terminé }]\nfiltres_rapides:\n  - { colonne: statut, operateur: parmi, valeur: [Terminé] }\ncle_inconnue: gardée\n',
      'projets/_vues/plan.yaml': 'nom: Plan\ntype: timeline\ndeplier:\n  - relation: taches\n    filtres:\n      - { colonne: statut, operateur: different_de, valeur: Terminé }\n',
      'projets/_pages/fiche.yaml':
        'nom: Fiche\ndefaut: true\ncontenus:\n  relation: taches\n  filtres:\n    - { colonne: statut, operateur: different_de, valeur: Terminé }\n',
      '_dashboards/tour.yaml':
        "nom: Tour\nfiltres:\n  - { base: taches, colonne: statut, operateur: egal, valeur: Terminé }\nfiltres_rapides:\n  - { base: taches, colonne: statut, operateur: parmi, valeur: [Terminé] }\nrequetes:\n  n: select count(*) from taches where statut = 'Terminé'\nrangees:\n  - blocs:\n      - base: taches\n        vue: { nom: Faites, type: tableau, filtres: [{ colonne: statut, operateur: egal, valeur: Terminé }] }\n",
      '_espace.yaml': 'taches: { base: taches, fait: statut, terminees: [Terminé] }\n',
    })
    const calcul = () => espace.etat().calculs.get('projets')!.get('p0000001')!.ouvertes
    const ouvertes = calcul()
    await espace.renommerOption('taches', 'statut', 'Terminé', 'Livré')

    const vue = await a.lire('taches/_vues/suivi.yaml')
    // Seul reste le « Terminé » de l'autre colonne.
    expect(vue.match(/Terminé/g)).toHaveLength(1)
    expect(vue.match(/Livré/g)).toHaveLength(4)
    expect(vue).toContain('cle_inconnue: gardée')
    for (const f of ['projets/_vues/plan.yaml', 'projets/_pages/fiche.yaml', 'projets/_schema.yaml', '_espace.yaml']) {
      const texte = await a.lire(f)
      expect(texte, f).toContain('Livré')
      expect(texte, f).not.toContain('Terminé')
    }
    const dashboard = await a.lire('_dashboards/tour.yaml')
    expect(dashboard.match(/Livré/g)).toHaveLength(3)
    // Le SQL n'est jamais réécrit : il est annoncé dans l'aperçu.
    expect(dashboard).toContain("statut = 'Terminé'")
    expect(calcul()).toEqual(ouvertes)

    // L'état en mémoire dit la même chose qu'une relecture complète du disque.
    const relu = await DepotEspace.ouvrir(a, { aleatoire, planifier: minuteur().planifier, aujourdhui: () => '2026-12-23' })
    for (const b of ['taches', 'projets']) {
      expect(espace.etat().bases.get(b)!.vues).toEqual(relu.etat().bases.get(b)!.vues)
      expect(espace.etat().bases.get(b)!.pages).toEqual(relu.etat().bases.get(b)!.pages)
      expect(espace.etat().bases.get(b)!.depot!.schema).toEqual(relu.etat().bases.get(b)!.depot!.schema)
    }
    expect(espace.etat().dashboards).toEqual(relu.etat().dashboards)
    expect(espace.etat().taches).toEqual(relu.etat().taches)
  })

  it('refuse un libellé vide, déjà pris ou absent, sans rien écrire', async () => {
    const { a, espace } = await ouvrir()
    const avant = await a.lire('taches/_schema.yaml')
    await expect(espace.renommerOption('taches', 'statut', 'Terminé', ' ')).rejects.toThrow(/libellé/)
    await expect(espace.renommerOption('taches', 'statut', 'Terminé', 'À faire')).rejects.toThrow(/existe déjà/)
    await expect(espace.renommerOption('taches', 'statut', 'Bloqué', 'X')).rejects.toThrow(/introuvable/)
    expect(await a.lire('taches/_schema.yaml')).toBe(avant)
  })
})
