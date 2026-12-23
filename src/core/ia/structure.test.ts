import { describe, expect, it } from 'vitest'
import { DepotEspace } from '../depot-espace'
import { FICHIERS_RELATIONS } from '../fixtures/espace-relations'
import { AdaptateurCompteur, aleatoire, minuteur } from '../fixtures/outils'
import { proposer, type Proposition } from './assistant'
import type { AppelOutil, ModeleIA, ReponseIA } from './modele'
import type { EtatEspace } from '../depot-espace'
import { appliquerPlan, resumerPlan, type Plan } from './plan'
import { trouverLigne } from './references'
import { decrireEspace } from './outils'
import { Brouillon, validerStructure } from './structure'

// Outils de structure de l'assistant : validés dans l'ordre sur un brouillon,
// rien d'écrit avant l'application ; une colonne créée peut être remplie aussitôt.

const AUJOURDHUI = '2026-09-25'

async function ouvrir() {
  const a = new AdaptateurCompteur({ ...FICHIERS_RELATIONS })
  const m = minuteur()
  const espace = await DepotEspace.ouvrir(a, { aleatoire, planifier: m.planifier, aujourdhui: () => AUJOURDHUI })
  const ecrire = async () => {
    m.avancer()
    await espace.vider()
  }
  return { a, espace, ecrire }
}

let n = 0
const appel = (nom: string, args: unknown): AppelOutil => ({ id: `s${++n}`, nom, arguments: JSON.stringify(args) })
/** Modèle qui répond une fois ces appels ; une deuxième requête (relance) échoue. */
const modele = (...appels: AppelOutil[]): ModeleIA => {
  const reponses: ReponseIA[] = [{ texte: '', appels }]
  return async () => reponses.shift() ?? { texte: '', appels: [] }
}
/** Modèle qui s'obstine : la relance renvoie les mêmes appels, le refus remonte. */
const obstine = (...appels: AppelOutil[]): ModeleIA => async () => ({ texte: '', appels })

async function plan(espace: DepotEspace, ...appels: AppelOutil[]): Promise<Plan> {
  const p: Proposition = await proposer(modele(...appels), espace, 'demande', { aujourdhui: AUJOURDHUI, baseOuverte: 'taches' })
  if (p.type !== 'plan') throw new Error(`plan attendu, reçu : ${p.type === 'reponse' ? p.texte : ''}`)
  return p.plan
}

describe('assistant : structure', () => {
  it('créer une colonne à options puis la remplir dans les mêmes appels ; rien n’est écrit avant l’application', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Priorité', type: 'select', options: ['Haute', 'Basse'] }] }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { Priorité: 'Haute' } }),
    )
    expect(resumerPlan(p)).toContain('Ajouter la colonne « Priorité » (choix [Haute, Basse]) à Tâches')
    expect(await a.lire('taches/_schema.yaml')).not.toContain('Priorité')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/_schema.yaml')).toMatch(/cle: priorite[\s\S]*label: Haute[\s\S]*label: Basse/)
    expect(await a.lire('taches/a--t0000001.md')).toContain('priorite: Haute\n')
  })

  it('une date avec l’heure : option écrite au schéma, valeur gardée à la minute (spec §3)', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Ouvert le', type: 'date', heure: true }] }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { 'Ouvert le': '2026-11-12T10:42' } }),
    )
    expect(resumerPlan(p)).toContain('Ajouter la colonne « Ouvert le » (date avec l’heure) à Tâches')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/_schema.yaml')).toMatch(/cle: ouvert_le\n    nom: Ouvert le\n    type: date\n    heure: true/)
    expect(await a.lire('taches/a--t0000001.md')).toContain('ouvert_le: 2026-11-12T10:42\n')
    await espace.regleHeure('taches', 'ouvert_le', false)
    expect(await a.lire('taches/_schema.yaml')).not.toContain('heure: true')
    expect(await a.lire('taches/a--t0000001.md')).toContain('ouvert_le: 2026-11-12T10:42\n')
  })

  it('nouvelle base avec colonnes, lignes créées dedans, contenu de leur page', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('creer_base', { nom: 'Fournisseurs', colonnes: [{ nom: 'Montant', type: 'number' }, { nom: 'Projet', type: 'relation', cible: 'projets' }] }),
      appel('creer_lignes', { base: 'Fournisseurs', lignes: [{ titre: 'Imprimerie', Montant: 1200, Projet: ['Navi'] }] }),
      appel('ecrire_contenu', { base: 'fournisseurs', ligne: 'Imprimerie', contenu: '## Contact\n\nJean, 06…' }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    const fichier = (await a.lister('fournisseurs')).find((e) => e.nom.startsWith('imprimerie--'))!
    const texte = await a.lire(`fournisseurs/${fichier.nom}`)
    expect(texte).toContain('montant: 1200\n')
    expect(texte).toContain('projet: p0000001\n')
    expect(texte).toContain('## Contact\n\nJean, 06…')
    expect(await a.lire('projets/_schema.yaml')).toContain('cible: fournisseurs')
  })

  it('relier des lignes à une ligne créée par le même plan : désignée par son titre, son id réel à l’application', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('creer_base', { nom: 'Versions', colonnes: [{ nom: 'Sortie', type: 'date' }] }),
      appel('creer_lignes', { base: 'Versions', lignes: [{ titre: '2026.10', Sortie: '2026-10-15' }, { titre: '2026.11' }] }),
      appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Version', type: 'relation', cible: 'Versions' }] }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001', 't0000002'], valeurs: { Version: ['2026.11'] } }),
    )
    expect(resumerPlan(p)).toContain('2026.11')
    await appliquerPlan(espace, p)
    await ecrire()
    const fichier = (await a.lister('versions')).find((e) => e.nom.startsWith('2026-11--'))!
    const id = fichier.nom.slice('2026-11--'.length, -'.md'.length)
    expect(await a.lire('taches/a--t0000001.md')).toContain(`version: ${id}\n`)
    expect(await a.lire('taches/b--t0000002.md')).toContain(`version: ${id}\n`)
  })

  it('auto-relation : sous-tâches créées et remplies dans le même plan ; une ligne ne se lie pas à elle-même', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Tâche parente', type: 'relation', cible: 'taches' }] }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000002'], valeurs: { 'Tâche parente': ['t0000001'] } }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/_schema.yaml')).toContain('nom: Tâche parente (inverse)')
    expect(await a.lire('taches/b--t0000002.md')).toContain('tache_parente: t0000001\n')
    await expect(
      proposer(obstine(appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { tache_parente: ['t0000001'] } })), espace, 'x', { aujourdhui: AUJOURDHUI, baseOuverte: null }),
    ).rejects.toThrow(/ne se lie pas à elle-même/)
  })

  it('une proposition de structure seule laisse un tour au modèle pour envoyer les lignes', async () => {
    const { espace } = await ouvrir()
    const reponses: ReponseIA[] = [
      { texte: 'Je crée la base, puis la ligne.', appels: [appel('creer_base', { nom: 'Risques', colonnes: [{ nom: 'Gravité', type: 'select', options: ['Haute'] }] })] },
      { texte: '', appels: [appel('creer_lignes', { base: 'Risques', lignes: [{ titre: 'Retard', Gravité: 'Haute' }] })] },
    ]
    const p = await proposer(async () => reponses.shift() ?? { texte: '', appels: [] }, espace, 'demande', { aujourdhui: AUJOURDHUI, baseOuverte: null })
    if (p.type !== 'plan') throw new Error('plan attendu')
    expect((p.plan.structure ?? []).map((s) => s.type)).toContain('creer_base')
    expect(p.plan.operations.flatMap((o) => o.lignes.map((l) => l.titre))).toEqual(['Retard'])
    // Le modèle n'a rien d'autre à faire : la structure seule est proposée.
    const seule = await plan(espace, appel('creer_base', { nom: 'Notes' }))
    expect((seule.structure ?? []).map((s) => s.type)).toEqual(['creer_base'])
  })

  it('une ligne se désigne par le premier mot de son titre s’il ne désigne qu’elle (clé Jira)', () => {
    const etat = { titres: new Map([['tickets', new Map([['10066', 'DATA-515 Afficher les droits'], ['10067', 'DATA-5150 Autre'], ['10068', 'OPS-1 Un'], ['10069', 'OPS-1 Deux']])]]) } as unknown as EtatEspace
    expect(trouverLigne(etat, 'tickets', 'DATA-515')).toBe('10066')
    expect(trouverLigne(etat, 'tickets', 'data-515')).toBe('10066')
    expect(() => trouverLigne(etat, 'tickets', 'OPS-1')).toThrow(/ligne inconnue/)
  })

  it('relation puis rollup, et formule écrite avec les noms de colonnes', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_colonnes', {
        base: 'clients',
        colonnes: [
          { nom: 'Tâches suivies', type: 'relation', cible: 'taches' },
          { nom: 'Heures suivies', type: 'rollup', relation: 'taches_suivies', champ: 'heures', calcul: 'somme' },
        ],
      }),
      appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Double', type: 'formula', expression: 'prop("Heures") * 2' }] }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('clients/_schema.yaml')).toMatch(/cle: heures_suivies[\s\S]*relation: taches_suivies/)
    expect(await a.lire('taches/_schema.yaml')).toContain('prop("heures") * 2')
  })

  it('vue kanban groupée et filtrée, puis un dashboard qui l’affiche', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('creer_vue', { base: 'taches', nom: 'Par statut', type: 'kanban', groupe: 'statut', filtres: [{ colonne: 'fait', operateur: 'egal', valeur: false }] }),
      appel('creer_dashboard', { nom: 'Suivi', blocs: [{ base: 'taches', vue: 'Par statut' }] }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    const fichier = (await a.lister('taches/_vues')).find((e) => e.nom.startsWith('par'))!
    const vue = await a.lire(`taches/_vues/${fichier.nom}`)
    expect(vue).toContain('type: kanban')
    expect(vue).toContain('groupe: statut')
    expect(await a.lire('_dashboards/suivi.yaml')).toContain(`vue: ${fichier.nom.replace('.yaml', '')}`)
  })

  it('timeline en arbre : dates, couleur selon une colonne, tâches dépliées sous leur projet avec leurs filtres', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_colonnes', {
        base: 'projets',
        colonnes: [
          { nom: 'Début', type: 'date' },
          { nom: 'Fin', type: 'date' },
          { nom: 'Phase', type: 'select', options: ['Cadrage', 'Production'] },
        ],
      }),
      appel('creer_vue', {
        base: 'projets',
        nom: 'Feuille de route',
        type: 'timeline',
        champ_debut: 'Début',
        champ_fin: 'Fin',
        couleur_par: 'Phase',
        echelle: 'trimestre',
        deplier: [{ relation: 'Tâches', champ_debut: 'echeance', couleur: 'orange', filtres: [{ colonne: 'fait', operateur: 'egal', valeur: false }], sur_la_ligne: true }],
        bandes: [{ base: 'taches', champ_debut: 'echeance' }],
      }),
    )
    // Proposée mais pas appliquée : la vue n'existe pas encore dans l'espace.
    expect(espace.etat().bases.get('projets')!.vues.map((v) => v.nom)).not.toContain('Feuille de route')
    await appliquerPlan(espace, p)
    await ecrire()
    expect((await a.lister('projets/_vues')).map((e) => e.nom)).toEqual(['feuille-de-route.yaml'])
    const fichier = (await a.lister('projets/_vues')).find((e) => e.nom.startsWith('feuille'))!
    const vue = await a.lire(`projets/_vues/${fichier.nom}`)
    const idVue = fichier.nom.replace('.yaml', '')
    expect(vue).toContain('champ_debut: debut\nchamp_fin: fin\ncouleur_par: phase\nechelle: trimestre\n')
    expect(vue).toContain(
      [
        'deplier:',
        '  - relation: taches',
        '    champ_debut: echeance',
        '    couleur: orange',
        '    filtres:',
        '      - { colonne: fait, operateur: egal, valeur: false }',
        '    sur_la_ligne: true',
        'bandes:',
        '  - base: taches',
        '    champ_debut: echeance',
      ].join('\n'),
    )
    // La base notée à la validation d'un niveau ne s'écrit pas dans le fichier (seule une bande en porte une).
    expect(vue).not.toMatch(/^ +base:/m)

    const refus = async (...appels: AppelOutil[]) =>
      proposer(obstine(...appels), espace, 'x', { aujourdhui: AUJOURDHUI, baseOuverte: null }).then(
        () => '',
        (e: Error) => e.message,
      )
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, couleur: 'fuchsia' }))).toContain('couleur inconnue')
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, couleur_par: 'titre' }))).toContain('pas une colonne à choix')
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, deplier: [{ relation: 'heures' }] }))).toContain('pas une relation')
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, deplier: [{ relation: 'taches', champ_fin: 'statut' }] }))).toContain('pas une colonne date')
    expect(await refus(appel('creer_vue', { base: 'projets', nom: 'K', type: 'kanban', groupe: 'Phase', deplier: [{ relation: 'taches' }] }))).toContain('seulement pour une vue timeline')
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, bandes: [{ base: 'taches', champ_debut: 'titre' }] }))).toContain('pas une colonne date')
    expect(await refus(appel('modifier_vue', { base: 'projets', vue: idVue, bandes: [{ base: 'inconnue' }] }))).not.toBe('')
    expect(await refus(appel('creer_vue', { base: 'projets', nom: 'K', type: 'kanban', groupe: 'Phase', bandes: [{ base: 'taches' }] }))).toContain('seulement pour une vue timeline')
  })

  it('supprimer des lignes par filtre retire aussi les liens vers elles, et s’annule d’un Ctrl+Z', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('supprimer_lignes', { base: 'projets', filtres: [{ colonne: 'titre', operateur: 'egal', valeur: 'Navi' }] }))
    expect(resumerPlan(p)).toBe('Supprimer 1 ligne de Projets : Navi ; 2 liens vers elles retirés')
    await espace.enUneEtape(() => appliquerPlan(espace, p))
    await ecrire()
    expect((await a.lister('projets')).map((e) => e.nom)).not.toContain('navi--p0000001.md')
    expect(await a.lire('taches/a--t0000001.md')).not.toContain('projet:')
    await espace.annuler()
    await ecrire()
    expect((await a.lister('projets')).map((e) => e.nom)).toContain('navi--p0000001.md')
    expect(await a.lire('taches/a--t0000001.md')).toContain('projet: p0000001\n')
  })

  it('ajouter des options à un select existant (avec ou sans couleur), puis y écrire la nouvelle valeur dans le même plan', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('ajouter_options', { base: 'taches', colonne: 'Statut', options: [{ label: 'En cours', couleur: 'bleu' }, 'Bloqué', { label: 'terminé', couleur: 'vert' }] }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { statut: 'En cours' } }),
    )
    expect(resumerPlan(p)).toContain('Options de « Statut » (Tâches) : ajouter « En cours » (bleu), « Bloqué » ; colorer « Terminé » en vert')
    await appliquerPlan(espace, p)
    await ecrire()
    const options = espace.etat().bases.get('taches')!.depot!.schema.colonnes.find((c) => c.cle === 'statut')
    expect(options).toMatchObject({ options: [{ label: 'À faire' }, { label: 'Terminé', couleur: 'vert' }, { label: 'En cours', couleur: 'bleu' }, { label: 'Bloqué' }] })
    expect(await a.lire('taches/a--t0000001.md')).toContain('statut: En cours\n')
  })

  it('une valeur hors des options est refusée, avec l’outil qui l’ajoute ; une couleur inconnue aussi', async () => {
    const { espace } = await ouvrir()
    const contexte = { aujourdhui: AUJOURDHUI, baseOuverte: 'taches' }
    await expect(proposer(obstine(appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { statut: 'Bloqué' } })), espace, 'x', contexte)).rejects.toThrow(/ajouter_options d'abord/)
    await expect(proposer(obstine(appel('ajouter_options', { base: 'taches', colonne: 'statut', options: [{ label: 'X', couleur: 'fuchsia' }] })), espace, 'x', contexte)).rejects.toThrow(/couleur inconnue pour « X »/)
  })

  it('retirer une option : les lignes prennent le remplacement, ou perdent la valeur (signalé en rouge)', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('retirer_option', { base: 'taches', colonne: 'Statut', option: 'terminé', remplacer_par: 'À faire' }))
    expect(resumerPlan(p)).toContain("Retirer l'option « Terminé » de « Statut » (Tâches) : 1 ligne passent à « À faire »")
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/b--t0000002.md')).toContain('statut: À faire\n')
    expect(await a.lire('taches/_schema.yaml')).not.toContain('Terminé')
    const vider = await plan(espace, appel('retirer_option', { base: 'taches', colonne: 'statut', option: 'À faire' }))
    expect(vider.structure?.[0]).toMatchObject({ type: 'retirer_option', lignes: 2 })
    await appliquerPlan(espace, vider)
    await ecrire()
    expect(await a.lire('taches/a--t0000001.md')).not.toContain('statut')
    const contexte = { aujourdhui: AUJOURDHUI, baseOuverte: 'taches' }
    await expect(proposer(obstine(appel('retirer_option', { base: 'taches', colonne: 'titre', option: 'X' })), espace, 'x', contexte)).rejects.toThrow(/pas une colonne à choix/)
  })

  it('renommer une option : lignes réécrites, réglages suivis et texte libre annoncés', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await espace.ajouterFormule('taches', 'Clos', 'si(prop("statut") == "Terminé", 1, 0)')
    const p = await plan(espace, appel('renommer_option', { base: 'taches', colonne: 'Statut', option: 'terminé', nom: 'Livré' }))
    expect(resumerPlan(p)).toBe(
      "Renommer l'option « Terminé » de « Statut » (Tâches) en « Livré » : 1 ligne réécrite ; suivent aussi : rollup « Tâches ouvertes » de Projets ; à corriger à la main, l’ancien libellé y est écrit : formule « Clos » de Tâches",
    )
    expect(await a.lire('taches/b--t0000002.md')).toContain('statut: Terminé\n')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/b--t0000002.md')).toContain('statut: Livré\n')
    expect(await a.lire('projets/_schema.yaml')).toContain('valeur: Livré')
  })

  it('renommer une option : les appels d’avant et d’après dans le même plan tombent sur le nouveau libellé', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { statut: 'Terminé' } }),
      appel('renommer_option', { base: 'taches', colonne: 'statut', option: 'Terminé', nom: 'Livré' }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000003'], valeurs: { statut: 'Livré' } }),
      appel('modifier_lignes', { base: 'taches', filtres: [{ colonne: 'statut', operateur: 'egal', valeur: 'Livré' }], valeurs: { heures: 9 } }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    for (const f of ['a--t0000001', 'b--t0000002', 'c--t0000003']) expect(await a.lire(`taches/${f}.md`)).toContain('statut: Livré\n')
    expect(await a.lire('taches/b--t0000002.md')).toContain('heures: 9\n')
  })

  it('renommer une option : la casse seule passe, un libellé déjà pris renvoie vers la fusion', async () => {
    const { espace } = await ouvrir()
    const contexte = { aujourdhui: AUJOURDHUI, baseOuverte: 'taches' }
    const refuse = (args: object) => expect(proposer(obstine(appel('renommer_option', { base: 'taches', colonne: 'statut', ...args })), espace, 'x', contexte)).rejects
    expect((await plan(espace, appel('renommer_option', { base: 'taches', colonne: 'statut', option: 'Terminé', nom: 'terminé' }))).structure).toHaveLength(1)
    await refuse({ option: 'Terminé', nom: 'a faire' }).toThrow(/« À faire » existe déjà.*retirer_option/)
    await refuse({ option: 'Bloqué', nom: 'X' }).toThrow(/option introuvable.*À faire, Terminé/)
    await refuse({ option: 'Terminé', nom: 'Terminé' }).toThrow(/s'appelle déjà/)
    await refuse({ colonne: 'titre', option: 'A', nom: 'B' }).toThrow(/pas une colonne à choix/)
  })

  it('changer le type d’une colonne : aperçu, puis les valeurs des appels voisins prennent la bonne forme', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000003'], valeurs: { statut: 'Terminé' } }),
      appel('changer_type_colonne', { base: 'taches', colonne: 'Statut', type: 'multiselect' }),
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { statut: ['À faire', 'Terminé'] } }),
    )
    expect(resumerPlan(p)).toContain('Passer la colonne « Statut » (Tâches) de choix à choix multiple : 2 lignes gardent leur valeur ; filtres adaptés : rollup « Tâches ouvertes » de Projets')
    await appliquerPlan(espace, p)
    await ecrire()
    const lignes = espace.etat().bases.get('taches')!.depot!.lignes()
    expect(lignes.map((l) => l.cellules.statut)).toEqual([['À faire', 'Terminé'], ['Terminé'], ['Terminé']].map((valeur) => ({ etat: 'ok', valeur })))
    expect(await a.lire('taches/_schema.yaml')).toContain('type: multiselect')
  })

  it('texte devenu choix : une valeur écrite par un appel d’avant devient une option', async () => {
    const { espace, ecrire } = await ouvrir()
    await espace.ajouterColonne('taches', 'Responsable', 'text')
    const p = await plan(
      espace,
      appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { responsable: 'Paul' } }),
      appel('changer_type_colonne', { base: 'taches', colonne: 'responsable', type: 'select' }),
    )
    await appliquerPlan(espace, p)
    await ecrire()
    expect(espace.etat().bases.get('taches')!.depot!.lignes()[0]!.cellules.responsable).toEqual({ etat: 'ok', valeur: 'Paul' })
  })

  it('ranger une base dans un groupe, créé s’il manque, puis la sortir', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('placer_base', { base: 'Tâches', groupe: 'Suivi' }), appel('placer_base', { base: 'projets', groupe: 'suivi' }))
    expect(resumerPlan(p)).toContain('Ranger la base « Tâches » dans le groupe « Suivi » (nouveau)')
    expect(resumerPlan(p)).toContain('Ranger la base « Projets » dans le groupe « Suivi »')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(espace.etat().groupes).toEqual([{ nom: 'Suivi', bases: ['taches', 'projets'] }])
    await appliquerPlan(espace, await plan(espace, appel('placer_base', { base: 'taches', groupe: null })))
    expect(espace.etat().groupes[0]!.bases).toEqual(['projets'])
    expect(await a.lire('_espace.yaml')).toContain('Suivi')
  })

  it('colonnes de dates de création et de modification, en lecture seule', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Créé le', type: 'created' }, { nom: 'Modifié le', type: 'modified' }] }))
    expect(resumerPlan(p)).toContain('Ajouter la colonne « Créé le » (date de création) à Tâches')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/_schema.yaml')).toMatch(/type: created[\s\S]*type: modified/)
    const contexte = { aujourdhui: AUJOURDHUI, baseOuverte: 'taches' }
    await expect(proposer(obstine(appel('modifier_lignes', { base: 'taches', lignes: ['t0000001'], valeurs: { cree_le: '2026-01-01' } })), espace, 'x', contexte)).rejects.toThrow()
  })

  it('une colonne créée avec des options colorées garde leurs couleurs', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Risque', type: 'select', options: [{ label: 'Haut', couleur: 'rouge' }, 'Bas'] }] }))
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/_schema.yaml')).toMatch(/Haut[\s\S]*couleur: rouge/)
  })

  it('renommer puis supprimer une colonne ; la suppression est signalée comme définitive', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('renommer_colonne', { base: 'taches', colonne: 'heures', nom: 'Temps' }), appel('supprimer_colonne', { base: 'taches', colonne: 'echeance' }))
    expect(resumerPlan(p)).toContain('Supprimer la colonne « Échéance » de Tâches, et sa valeur dans 2 lignes (définitif)')
    await appliquerPlan(espace, p)
    await ecrire()
    const schema = await a.lire('taches/_schema.yaml')
    expect(schema).toContain('nom: Temps')
    expect(schema).not.toContain('echeance')
    expect(await a.lire('taches/a--t0000001.md')).not.toContain('echeance')
  })

  it('supprimer une base : aperçu avec les relations converties, puis elle n’existe plus pour les appels suivants', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(espace, appel('supprimer_base', { base: 'Projets' }))
    expect(resumerPlan(p)).toBe('Supprimer la base « Projets » et 3 lignes (définitif) ; relations devenues texte : Clients › Projets, Tâches › Projet')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('taches/a--t0000001.md')).toContain('projet: Navi\n')
    const refus = await proposer(obstine(appel('supprimer_base', { base: 'projets' }), appel('creer_lignes', { base: 'projets', lignes: [{ titre: 'X' }] })), espace, 'x', {
      aujourdhui: AUJOURDHUI,
      baseOuverte: null,
    }).then(
      () => '',
      (e: Error) => e.message,
    )
    expect(refus).toContain('base inconnue')
  })

  it('refus explicites renvoyés au modèle', async () => {
    const { espace } = await ouvrir()
    const refus = async (...appels: AppelOutil[]) =>
      proposer(obstine(...appels), espace, 'x', { aujourdhui: AUJOURDHUI, baseOuverte: null }).then(
        () => '',
        (e: Error) => e.message,
      )
    expect(await refus(appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'X', type: 'couleur' }] }))).toContain('type de colonne inconnu')
    expect(await refus(appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Statut', type: 'text' }] }))).toContain('existe déjà')
    expect(await refus(appel('supprimer_colonne', { base: 'taches', colonne: 'titre' }))).toContain('colonne titre')
    expect(await refus(appel('creer_vue', { base: 'clients', nom: 'Agenda', type: 'calendrier' }))).toContain('colonne date')
    expect(await refus(appel('supprimer_vue', { base: 'taches', vue: 'tableau' }))).toContain('au moins une vue')
    expect(await refus(appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'F', type: 'formula', expression: 'prop("inconnue") +' }] }))).toContain('formule refusée')
  })
})

describe('assistant : dashboards', () => {
  /** Mise en page lue sur le disque : « base/vue » par bloc, une liste par rangée. */
  const disposition = async (a: AdaptateurCompteur) => {
    const relu = await DepotEspace.ouvrir(a, { aleatoire, planifier: minuteur().planifier, aujourdhui: () => AUJOURDHUI })
    const d = relu.etat().dashboards[0]!.dashboard!
    return { nom: d.nom, rangees: d.rangees.map((r) => r.blocs.map((b) => ('base' in b ? `${b.base}/${typeof b.vue === 'string' ? b.vue : `propre:${b.vue.nom}`}` : `analyse:${b.type}`) + (b.largeur ? ` ${b.largeur}%` : ''))) }
  }

  it('rangées de plusieurs blocs, vue propre, largeur et hauteur ; la description de l’espace montre la mise en page', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('creer_vue', { base: 'taches', nom: 'Par statut', type: 'kanban', groupe: 'statut' }),
      appel('creer_dashboard', {
        nom: 'Suivi',
        rangees: [
          {
            blocs: [
              { base: 'taches', vue: 'Par statut', largeur: 60 },
              { base: 'taches', vue_propre: { nom: 'À faire', type: 'tableau', filtres: [{ colonne: 'fait', operateur: 'egal', valeur: false }] } },
            ],
            hauteur: 500,
          },
          { blocs: [{ base: 'clients' }] },
        ],
      }),
    )
    expect(resumerPlan(p)).toContain('Créer le dashboard « Suivi » avec 3 blocs sur 2 rangées')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await disposition(a)).toEqual({ nom: 'Suivi', rangees: [['taches/par-statut 60%', 'taches/propre:À faire'], ['clients/tableau']] })
    expect(await a.lire('_dashboards/suivi.yaml')).toContain('hauteur: 500')
    const description = decrireEspace(espace.etat(), { aujourdhui: AUJOURDHUI, baseOuverte: null, candidats: [] })
    expect(description).toContain('suivi « Suivi »\n- rangée 1 (hauteur 500 px) : 1. taches, vue par-statut, largeur 60 % | 2. taches, vue propre « À faire » (tableau ; filtres [fait egal false])\n- rangée 2 : 1. clients, vue tableau')
  })

  it('modifier_dashboard : chaque opération part de la mise en page laissée par la précédente', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await appliquerPlan(espace, await plan(espace, appel('creer_dashboard', { nom: 'Suivi', rangees: [{ blocs: [{ base: 'taches' }] }, { blocs: [{ base: 'projets' }] }, { blocs: [{ base: 'clients' }] }] })))
    await ecrire()
    const p = await plan(
      espace,
      appel('modifier_dashboard', {
        dashboard: 'Suivi',
        operations: [
          { type: 'deplacer_bloc', rangee: 3, bloc: 1, vers_rangee: 1 },
          { type: 'ajouter_bloc', rangee: 2, nouveau: { base: 'projets', vue_propre: { nom: 'Heures', tris: [{ colonne: 'heures', sens: 'desc' }] } } },
          { type: 'deplacer_rangee', rangee: 2, vers: 1 },
          { type: 'largeurs', rangee: 1, largeurs: [30, null] },
          { type: 'modifier_vue', rangee: 1, bloc: 2, nom: 'Heures passées' },
          { type: 'renommer', nom: 'Pilotage' },
        ],
      }),
    )
    expect(resumerPlan(p)).toContain('Dashboard « Suivi » : déplacer Clients › Tableau dans la rangée 1, position 2 ; ajouter Projets › Heures (vue propre) dans la rangée 2, position 2')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await disposition(a)).toEqual({ nom: 'Pilotage', rangees: [['projets/tableau 30%', 'projets/propre:Heures passées'], ['taches/tableau', 'clients/tableau']] })
  })

  it('refus clairs : rangée pleine, place inexistante, vue de la base modifiée par le dashboard', async () => {
    const { espace } = await ouvrir()
    const b = new Brouillon(espace.etat())
    const ctx = { aujourdhui: AUJOURDHUI }
    validerStructure(b, 'creer_dashboard', { nom: 'Suivi', rangees: [{ blocs: [{ base: 'taches' }, { base: 'projets' }, { base: 'clients' }] }, { blocs: [{ base: 'taches' }] }] }, ctx)
    const ops = (...operations: unknown[]) => () => validerStructure(b, 'modifier_dashboard', { dashboard: 'suivi', operations }, ctx)
    expect(ops({ type: 'deplacer_bloc', rangee: 2, bloc: 1, vers_rangee: 1 })).toThrow('opération 1 : la rangée 1 est pleine (3 blocs au plus)')
    expect(ops({ type: 'hauteur', rangee: 1, hauteur: 300 }, { type: 'deplacer_rangee', rangee: 3, vers: 1 })).toThrow('opération 2 : rangee : numéro de rangée de 1 à 2 attendu, reçu 3')
    expect(ops({ type: 'modifier_vue', rangee: 1, bloc: 1, nom: 'X' })).toThrow("affiche une vue de la base : modifie-la avec l'outil modifier_vue")
    expect(() => validerStructure(b, 'creer_dashboard', { nom: 'Trop', rangees: [{ blocs: [{ base: 'taches' }, { base: 'taches' }, { base: 'taches' }, { base: 'taches' }] }] }, ctx)).toThrow('rangée 1 : 3 blocs au plus')
  })

  it('fiche : réglages lus strictement, états et couleurs nommés validés', async () => {
    const { espace } = await ouvrir()
    const b = new Brouillon(espace.etat())
    const ctx = { aujourdhui: AUJOURDHUI }
    const creer = (bloc: unknown, extra: object = {}) => () => validerStructure(b, 'creer_dashboard', { nom: 'Fiche', rangees: [{ blocs: [bloc] }], ...extra }, ctx)
    expect(creer({ type: 'compte_a_rebours', sql: 'select 1', date: 'd', seuils: [31, 8] })).toThrow('seuils : deux nombres de jours croissants')
    expect(creer({ type: 'liste', sql: 'select 1', libelle: 'l', max: 0 })).toThrow('max : un nombre entier positif')
    expect(creer({ type: 'etapes', sql: 'select 1', etapes: [{ court: 'X' }] })).toThrow('étape 1 : un nom, ou { nom, court }')
    expect(creer({ type: 'frise', sql: 'select 1', jalons: { date: 'd' } })).toThrow('jalons : `donnees` (requête nommée) ou `sql` attendu')
    expect(creer({ type: 'liste', sql: 'select 1', couleurs: { a: 'fuchsia' } })).toThrow('couleurs : couleur de « a »')
    expect(creer({ type: 'texte', texte: 'x' }, { etats: { Sante: [{ couleur: 'vert' }] } })).toThrow('état « Sante » : nom en minuscules')
    expect(creer({ type: 'texte', texte: 'x' }, { etats: { sante: [{ couleur: 'vert', quand: 'x' }] } })).toThrow('réglage inconnu quand')
    const r = validerStructure(b, 'creer_dashboard', { nom: 'Fiche', couleurs: { s: { a: '#123456' } }, etats: { sante: [{ couleur: 'aucune' }] }, rangees: [{ blocs: [{ type: 'texte', texte: 'x' }] }] }, ctx)
    expect(r && 'structure' in r && r.structure[0]).toMatchObject({ couleurs: { s: { a: '#123456' } }, etats: { sante: [{ couleur: 'aucune' }] } })
  })

  it('retirer_bloc est une suppression : signalée dans l’aperçu, la rangée vidée disparaît', async () => {
    const { a, espace, ecrire } = await ouvrir()
    const p = await plan(
      espace,
      appel('creer_dashboard', { nom: 'Suivi', rangees: [{ blocs: [{ base: 'taches' }] }, { blocs: [{ base: 'clients' }] }] }),
      appel('retirer_bloc', { dashboard: 'Suivi', rangee: 1, bloc: 1 }),
    )
    expect(resumerPlan(p)).toContain('Retirer le bloc Tâches › Tableau (rangée 1) du dashboard « Suivi » (la vue reste dans sa base)')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await disposition(a)).toEqual({ nom: 'Suivi', rangees: [['clients/tableau']] })
  })
})

describe('assistant : réglages de vue', () => {
  const vueTaches = async (a: AdaptateurCompteur, debut: string) => a.lire(`taches/_vues/${(await a.lister('taches/_vues')).find((e) => e.nom.startsWith(debut))!.nom}`)

  it('modifier_vue ne touche qu’aux réglages passés : la date de début d’une timeline reste', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await appliquerPlan(
      espace,
      await plan(
        espace,
        appel('ajouter_colonnes', { base: 'taches', colonnes: [{ nom: 'Début', type: 'date' }] }),
        appel('creer_vue', { base: 'taches', nom: 'Planning', type: 'timeline', champ_debut: 'Début' }),
      ),
    )
    await ecrire()
    expect(await vueTaches(a, 'planning')).toContain('champ_debut: debut')
    await appliquerPlan(espace, await plan(espace, appel('modifier_vue', { base: 'taches', vue: 'Planning', filtres: [{ colonne: 'fait', operateur: 'egal', valeur: false }] })))
    await ecrire()
    const vue = await vueTaches(a, 'planning')
    expect(vue).toContain('champ_debut: debut')
    expect(vue).toContain('operateur: egal')
  })

  it('ordre des colonnes, filtres rapides, groupes OU, réglages du tableau ; null ou [] les retire', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await appliquerPlan(
      espace,
      await plan(
        espace,
        appel('creer_vue', {
          base: 'taches',
          nom: 'Suivi',
          colonnes: ['Statut', 'titre'],
          filtres_rapides: [{ colonne: 'statut' }, { colonne: 'echeance', operateur: 'jours_passes', valeur: [8, 30] }],
          filtres_ou: [[{ colonne: 'fait', operateur: 'egal', valeur: true }], [{ colonne: 'heures', operateur: 'superieur', valeur: 3 }]],
          retour_ligne: true,
          largeurs: { titre: 320 },
          calculs: { heures: 'somme' },
        }),
      ),
    )
    await ecrire()
    const vue = await vueTaches(a, 'suivi')
    expect(vue).toContain('colonnes: [ statut, titre ]')
    expect(vue).toContain('filtres_rapides:\n  - { colonne: statut }\n  - { colonne: echeance, operateur: jours_passes, valeur: [ 8, 30 ] }')
    expect(vue).toContain('filtres_ou:\n  - - { colonne: fait, operateur: egal, valeur: true }\n  - - { colonne: heures, operateur: superieur, valeur: 3 }')
    expect(vue).toMatch(/retour_ligne: true[\s\S]*largeurs: \{ titre: 320 \}|largeurs: \{ titre: 320 \}[\s\S]*retour_ligne: true/)
    expect(vue).toContain('calculs: { heures: somme }')
    await appliquerPlan(espace, await plan(espace, appel('modifier_vue', { base: 'taches', vue: 'Suivi', colonnes: null, filtres_rapides: [], filtres_ou: null })))
    await ecrire()
    const apres = await vueTaches(a, 'suivi')
    for (const cle of ['colonnes:', 'filtres_rapides', 'filtres_ou']) expect(apres).not.toContain(cle)
    expect(apres).toContain('calculs: { heures: somme }')
  })

  it('niveaux dépliés : sans titre et champs des barres, dans la base liée', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await appliquerPlan(
      espace,
      await plan(
        espace,
        appel('ajouter_colonnes', { base: 'projets', colonnes: [{ nom: 'Début', type: 'date' }] }),
        appel('creer_vue', { base: 'projets', nom: 'Feuille', type: 'timeline', sans_titre: true, deplier: [{ relation: 'taches', sur_la_ligne: true, sans_titre: true, champs_carte: ['Statut'] }] }),
      ),
    )
    await ecrire()
    const vue = await a.lire(`projets/_vues/${(await a.lister('projets/_vues')).find((e) => e.nom.startsWith('feuille'))!.nom}`)
    expect(vue).toMatch(/^sans_titre: true$/m)
    expect(vue).toMatch(/relation: taches[\s\S]*sur_la_ligne: true\n\s+champs_carte: \[ statut \]\n\s+sans_titre: true/)
  })

  it('refus : calcul impossible, intervalle de jours mal formé', async () => {
    const { espace } = await ouvrir()
    const b = new Brouillon(espace.etat())
    const ctx = { aujourdhui: AUJOURDHUI }
    expect(() => validerStructure(b, 'creer_vue', { base: 'taches', nom: 'X', calculs: { titre: 'somme' } }, ctx)).toThrow('calcul impossible sur « Titre »')
    expect(() => validerStructure(b, 'creer_vue', { base: 'taches', nom: 'X', filtres: [{ colonne: 'echeance', operateur: 'jours_passes', valeur: [8] }] }, ctx)).toThrow('[N, M]')
  })

  it('modifier_dashboard pose les filtres rapides du dashboard', async () => {
    const { a, espace, ecrire } = await ouvrir()
    await appliquerPlan(espace, await plan(espace, appel('creer_dashboard', { nom: 'Suivi', rangees: [{ blocs: [{ base: 'taches' }] }] })))
    await ecrire()
    const p = await plan(espace, appel('modifier_dashboard', { dashboard: 'Suivi', operations: [{ type: 'filtres', filtres_rapides: [{ base: 'projets' }, { base: 'taches', colonne: 'Statut' }] }] }))
    expect(resumerPlan(p)).toContain('filtres rapides du dashboard : projets, taches.statut')
    await appliquerPlan(espace, p)
    await ecrire()
    expect(await a.lire('_dashboards/suivi.yaml')).toMatch(/filtres_rapides:\n  - \{ base: projets \}\n  - \{ base: taches, colonne: statut \}/)
  })
})
