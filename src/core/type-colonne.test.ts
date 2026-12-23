import { describe, expect, it } from 'vitest'
import { DepotEspace } from './depot-espace'
import { correspond } from './filtres'
import { FICHIERS_RELATIONS, SCHEMA_TACHES } from './fixtures/espace-relations'
import { AdaptateurCompteur, aleatoire, minuteur } from './fixtures/outils'

// Changer le type d'une colonne (spec §3) : aucune valeur perdue, et chaque
// filtre retient les mêmes lignes qu'avant.

const SCHEMA = SCHEMA_TACHES.concat('  - { cle: resp, nom: Responsable, type: text }\n  - { cle: tags, nom: Tags, type: multiselect, options: [Web, App] }\n')
const ligne = (n: number, champs: string) => `---\nid: t000000${n}\ntitre: ${'ABC'[n - 1]}\n${champs}---\nCorps ${n}\n`
const LIGNES = {
  'taches/a--t0000001.md': ligne(1, 'statut: À faire\nresp: Paul\ntags: [Web]\n'),
  'taches/b--t0000002.md': ligne(2, 'statut: Terminé\nresp: 2024 # équipe\nperso: gardé\n'),
  'taches/c--t0000003.md': ligne(3, 'resp: "Paul, Marie"\n'),
}

async function ouvrir(extra: Record<string, string> = {}) {
  const a = new AdaptateurCompteur({ ...FICHIERS_RELATIONS, 'taches/_schema.yaml': SCHEMA, ...LIGNES, ...extra })
  const m = minuteur()
  const espace = await DepotEspace.ouvrir(a, { aleatoire, planifier: m.planifier, aujourdhui: () => '2026-12-23' })
  const depot = () => espace.etat().bases.get('taches')!.depot!
  const cellule = (id: string, cle: string) => depot().lignes().find((l) => l.id === id)!.cellules[cle]
  const retenues = (vue: string) => {
    const v = espace.etat().bases.get('taches')!.vues.find((x) => x.id === vue)!
    return depot().lignes().filter((l) => v.filtres.every((f) => correspond(l, depot().schema, f, { aujourdhui: '2026-12-23' }))).map((l) => l.id)
  }
  return { a, espace, depot, cellule, retenues, ecrire: async () => (m.avancer(), espace.vider()) }
}
const vue = (filtre: string) => `nom: V\ntype: tableau\nfiltres:\n  - ${filtre}\n`

describe('changerType', () => {
  it('choix unique vers multiple : options et fichiers inchangés, valeurs en liste', async () => {
    const { a, espace, cellule } = await ouvrir()
    const avant = await a.lire('taches/a--t0000001.md')
    expect(await espace.changerType('taches', 'statut', 'multiselect')).toBe(0)
    expect(await a.lire('taches/a--t0000001.md')).toBe(avant)
    expect(cellule('t0000001', 'statut')).toEqual({ etat: 'ok', valeur: ['À faire'] })
    expect(await a.lire('taches/_schema.yaml')).toMatch(/cle: statut, nom: Statut, type: multiselect, options: \[ ?À faire, Terminé ?\]/)
  })

  it('texte vers choix : une option par valeur, un nombre lu comme texte est réécrit, le reste du fichier reste', async () => {
    const { a, espace, depot, cellule } = await ouvrir()
    expect(await espace.changerType('taches', 'resp', 'select')).toBe(1)
    expect(depot().schema.colonnes.find((c) => c.cle === 'resp')).toMatchObject({ type: 'select', options: [{ label: '2024' }, { label: 'Paul' }, { label: 'Paul, Marie' }] })
    expect(cellule('t0000002', 'resp')).toEqual({ etat: 'ok', valeur: '2024' })
    const texte = await a.lire('taches/b--t0000002.md')
    expect(texte).toContain('resp: "2024"')
    expect(texte).toContain('perso: gardé\n')
    expect(texte).toContain('Corps 2')
  })

  it('texte vers choix multiple, avec un séparateur', async () => {
    const { a, espace, cellule } = await ouvrir()
    await espace.changerType('taches', 'resp', 'multiselect', ',')
    expect(cellule('t0000003', 'resp')).toEqual({ etat: 'ok', valeur: ['Paul', 'Marie'] })
    expect(cellule('t0000001', 'resp')).toEqual({ etat: 'ok', valeur: ['Paul'] })
    const relu = await DepotEspace.ouvrir(a, { aleatoire, planifier: minuteur().planifier, aujourdhui: () => '2026-12-23' })
    expect(relu.etat().bases.get('taches')!.depot!.lignes().map((l) => l.cellules.resp)).toEqual(['t0000001', 't0000002', 't0000003'].map((id) => cellule(id, 'resp')))
  })

  it('choix multiple vers unique : refusé, sans rien écrire, si une ligne a plusieurs valeurs', async () => {
    const deux = { 'taches/b--t0000002.md': ligne(2, 'tags: [Web, App]\n') }
    const r = await ouvrir(deux)
    await expect(r.espace.changerType('taches', 'tags', 'select')).rejects.toThrow(/1 ligne a plusieurs valeurs.*t0000002 \(Web, App\)/)
    expect(await r.a.lire('taches/_schema.yaml')).toBe(SCHEMA)
    const { a, espace } = await ouvrir()
    await espace.changerType('taches', 'tags', 'select')
    expect(await a.lire('taches/a--t0000001.md')).toContain('tags: Web\n')
  })

  it('une valeur déjà invalide reste dans son fichier', async () => {
    const { a, espace, cellule } = await ouvrir({ 'taches/a--t0000001.md': ligne(1, 'statut: Bloqué\n') })
    await espace.changerType('taches', 'statut', 'multiselect')
    expect(await a.lire('taches/a--t0000001.md')).toContain('statut: Bloqué\n')
    expect(cellule('t0000001', 'statut')?.etat).toBe('invalide')
  })

  it.each([
    ['statut', 'multiselect', '{ colonne: statut, operateur: egal, valeur: Terminé }'],
    ['statut', 'multiselect', '{ colonne: statut, operateur: different_de, valeur: Terminé }'],
    ['statut', 'multiselect', '{ colonne: statut, operateur: pas_parmi, valeur: [Terminé] }'],
    ['statut', 'multiselect', '{ colonne: statut, operateur: vide }'],
    ['resp', 'select', '{ colonne: resp, operateur: contient, valeur: paul }'],
    ['resp', 'select', '{ colonne: resp, operateur: ne_contient_pas, valeur: paul }'],
    ['resp', 'multiselect', '{ colonne: resp, operateur: egal, valeur: paul }'],
    ['resp', 'multiselect', '{ colonne: resp, operateur: egal, valeur: Zoé }'],
    ['resp', 'select', '{ colonne: resp, operateur: different_de, valeur: Paul }'],
    ['tags', 'select', '{ colonne: tags, operateur: contient, valeur: Web }'],
    ['tags', 'select', '{ colonne: tags, operateur: ne_contient_pas, valeur: Web }'],
  ] as const)('%s vers %s : le filtre %s retient les mêmes lignes', async (cle, vers, filtre) => {
    const { a, espace, retenues } = await ouvrir({ 'taches/_vues/v.yaml': vue(filtre) })
    const avant = retenues('v')
    await espace.changerType('taches', cle, vers)
    expect(retenues('v')).toEqual(avant)
    const relu = await DepotEspace.ouvrir(a, { aleatoire, planifier: minuteur().planifier, aujourdhui: () => '2026-12-23' })
    expect(relu.etat().bases.get('taches')!.vues).toEqual(espace.etat().bases.get('taches')!.vues)
  })

  it('un rollup filtré sur la colonne compte toujours pareil ; une pastille non réglée ne filtre rien', async () => {
    const { espace } = await ouvrir({
      'taches/a--t0000001.md': ligne(1, 'projet: p0000001\nstatut: À faire\n'),
      'taches/b--t0000002.md': ligne(2, 'projet: p0000001\nstatut: Terminé\n'),
      'taches/_vues/v.yaml': 'nom: V\ntype: tableau\nfiltres_rapides:\n  - { colonne: statut, operateur: egal }\n',
    })
    const ouvertes = () => espace.etat().calculs.get('projets')!.get('p0000001')!.ouvertes
    expect(ouvertes()).toEqual({ etat: 'ok', valeur: 1 })
    await espace.changerType('taches', 'statut', 'multiselect')
    expect(ouvertes()).toEqual({ etat: 'ok', valeur: 1 })
    expect(espace.etat().bases.get('taches')!.vues[0]!.filtresRapides).toEqual([{ colonne: 'statut' }])
  })

  it('refus : formule, base des tâches, plan de charge, titre, texte libre, type sans passage', async () => {
    const { espace } = await ouvrir()
    await expect(espace.changerType('taches', 'titre', 'select')).rejects.toThrow(/titre reste un texte/)
    await expect(espace.changerType('taches', 'heures', 'select')).rejects.toThrow(/impossible/)
    await expect(espace.changerType('taches', 'statut', 'select')).rejects.toThrow(/déjà de ce type/)
    await espace.ajouterFormule('taches', 'Clos', 'si(prop("statut") == "Terminé", 1, 0)')
    await espace.reglerTaches({ base: 'taches', fait: 'statut' })
    await expect(espace.changerType('taches', 'statut', 'multiselect')).rejects.toThrow(/formule « Clos ».*tâches sont faites/)
    const charge = await ouvrir({ 'taches/_vues/c.yaml': 'nom: Charge\ntype: charge\nbesoins: { base: taches, projet: projet, role: statut, jours: heures, avant: echeance }\n' })
    await expect(charge.espace.changerType('taches', 'statut', 'multiselect')).rejects.toThrow(/plan de charge « Charge »/)
    const libre = await ouvrir({ 'taches/a--t0000001.md': ligne(1, 'resp: |\n  un\n  deux\n') })
    await expect(libre.espace.changerType('taches', 'resp', 'select')).rejects.toThrow(/plusieurs lignes/)
  })

  it('Ctrl+Z d’une valeur saisie avant le changement la remet dans la forme du nouveau type', async () => {
    const { a, espace, depot, cellule, ecrire } = await ouvrir()
    depot().modifier('taches/a--t0000001.md', 'statut', 'Terminé')
    await ecrire()
    await espace.changerType('taches', 'statut', 'multiselect')
    await espace.annuler()
    await ecrire()
    expect(cellule('t0000001', 'statut')).toEqual({ etat: 'ok', valeur: ['À faire'] })
    expect(await a.lire('taches/a--t0000001.md')).toContain('À faire')
  })
})
