import { describe, expect, it } from 'vitest'
import { DepotEspace } from '../depot-espace'
import { FICHIERS_RELATIONS } from '../fixtures/espace-relations'
import { AdaptateurCompteur, aleatoire, minuteur } from '../fixtures/outils'
import { serveurMcp } from './mcp'

async function ouvrir(extra: Record<string, string> = {}) {
  const a = new AdaptateurCompteur({ ...FICHIERS_RELATIONS, ...extra })
  const m = minuteur()
  const espace = await DepotEspace.ouvrir(a, { aleatoire, planifier: m.planifier, aujourdhui: () => '2026-10-09', maintenant: () => '2026-10-09T11:30' })
  return { a, repondre: serveurMcp(espace, { version: '9.9.9', aujourdhui: () => '2026-10-09' }) }
}

const envoyer = async (repondre: (m: string) => Promise<string | null>, method: string, params?: unknown, id: number | null = 1) =>
  JSON.parse((await repondre(JSON.stringify({ jsonrpc: '2.0', ...(id !== null && { id }), method, params }))) ?? 'null')

describe('protocole MCP de l’app de bureau', () => {
  it('initialize, liste des outils, notification sans réponse', async () => {
    const { repondre } = await ouvrir()
    const init = await envoyer(repondre, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    expect(init.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'mdbase', version: '9.9.9' }, capabilities: { tools: {} } })
    expect(await repondre(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).toBeNull()
    const outils = await envoyer(repondre, 'tools/list', {}, 2)
    expect(outils.result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['decrire_espace', 'modifier_lignes', 'ajouter_options']))
    expect((await envoyer(repondre, 'inconnue', {}, 3)).error.code).toBe(-32601)
  })

  it('un appel d’outil écrit dans l’espace ; un refus revient en erreur d’outil', async () => {
    const { a, repondre } = await ouvrir()
    const fait = await envoyer(repondre, 'tools/call', { name: 'modifier_lignes', arguments: { base: 'taches', lignes: ['t0000001'], valeurs: { heures: 8 } } })
    expect(fait.result).toMatchObject({ isError: false })
    expect(await a.lire('taches/a--t0000001.md')).toContain('heures: 8\n')
    const refus = await envoyer(repondre, 'tools/call', { name: 'modifier_lignes', arguments: { base: 'taches', lignes: ['t0000001'], valeurs: { statut: 'Inconnu' } } }, 2)
    expect(refus.result.isError).toBe(true)
    expect(refus.result.content[0].text).toMatch(/^Refusé, rien n'a été écrit/)
  })

  it('plusieurs lignes, chacune ses valeurs, en un appel ; un lot refusé n’écrit rien', async () => {
    const { a, repondre } = await ouvrir()
    const appeler = async (modifications: unknown) => (await envoyer(repondre, 'tools/call', { name: 'modifier_lignes', arguments: { base: 'taches', modifications } })).result
    const refus = await appeler([{ ligne: 't0000001', valeurs: { heures: 8 } }, { ligne: 't0000002', valeurs: { heures: 'beaucoup' } }])
    expect(refus.isError).toBe(true)
    expect(refus.content[0].text).toMatch(/modification 2 : heures : nombre attendu/)
    expect(await a.lire('taches/a--t0000001.md')).toContain('heures: 3\n')
    const fait = await appeler([{ ligne: 't0000001', valeurs: { heures: 8 } }, { ligne: 't0000002', valeurs: { heures: 1, titre: 'B bis' } }])
    expect(fait).toMatchObject({ isError: false })
    expect(await a.lire('taches/a--t0000001.md')).toContain('heures: 8\n')
    expect(await a.lire('taches/b-bis--t0000002.md')).toContain('heures: 1\n')
  })

  it('renomme une option et le dit', async () => {
    const { a, repondre } = await ouvrir()
    const fait = await envoyer(repondre, 'tools/call', { name: 'renommer_option', arguments: { base: 'taches', colonne: 'statut', option: 'Terminé', nom: 'Livré' } })
    expect(fait.result.content[0].text).toMatch(/^Fait : Renommer l'option « Terminé ».*1 ligne réécrite/)
    expect(await a.lire('taches/b--t0000002.md')).toContain('statut: Livré\n')
  })
})

describe('inbox par le MCP (spec §18)', () => {
  const NOTE = '20261008-090000--navi'
  const LONG = '20261008-100000--long'
  const INBOX = {
    [`_assistant/inbox/${NOTE}.md`]: '---\ntitre: Navi\nrecu: 2026-10-08T09:00\n---\n\nLa tâche A est finie.\n',
    [`_assistant/inbox/${LONG}.md`]: `---\ntitre: Long\nrecu: 2026-10-08T10:00\n---\n\n${'x'.repeat(5000)} FIN\n`,
  }
  const appels = async () => {
    const { a, repondre } = await ouvrir(INBOX)
    const appeler = async (name: string, args: unknown = {}) => {
      const { result } = await envoyer(repondre, 'tools/call', { name, arguments: args })
      return { texte: result.content[0].text as string, erreur: result.isError as boolean }
    }
    return { a, repondre, appeler }
  }

  it('lire : la liste, puis un texte long en entier ; un id inconnu est refusé', async () => {
    const { appeler } = await appels()
    expect((await appeler('decrire_espace')).texte).toContain('Inbox : 2 éléments à traiter (lire_inbox)')
    const liste = (await appeler('lire_inbox')).texte
    expect(liste).toContain(`### Élément ${NOTE} : Navi`)
    expect(liste).toContain('La tâche A est finie.')
    expect(liste).not.toContain('FIN')
    expect((await appeler('lire_inbox', { element: LONG })).texte).toContain('FIN')
    expect((await appeler('lire_inbox', { element: '../contexte' })).texte).toMatch(/^Erreur : élément d'inbox inconnu/)
  })

  it('classer : l’élément passe dans l’historique, daté, avec son bilan ; jamais hors de l’inbox', async () => {
    const { a, appeler } = await appels()
    expect(await appeler('classer_element', { element: '../../taches/a--t0000001', garder: false })).toMatchObject({ erreur: true })
    expect(await a.lire('taches/a--t0000001.md')).toContain('id: t0000001')
    expect(await appeler('classer_element', { element: NOTE, garder: false, bilan: ['Tâche A passée à Terminé'] })).toMatchObject({ erreur: false })
    await expect(a.lire(`_assistant/inbox/${NOTE}.md`)).rejects.toThrow()
    const traite = await a.lire(`_assistant/inbox/traites/${NOTE}.md`)
    expect(traite).toContain('traite: 2026-10-09T11:30')
    expect(traite).toContain('- Tâche A passée à Terminé')
    expect(traite).toContain('La tâche A est finie.')
    expect((await appeler('lire_inbox')).texte).toMatch(/^1 élément à traiter/)
  })

  it('garder : rangé en document, qui se lit ensuite ; en attente : la question reste sur l’élément', async () => {
    const { appeler } = await appels()
    await appeler('classer_element', { element: NOTE, garder: true, titre: 'Point Navi', date: '2026-10-08' })
    expect((await appeler('lire_document', { document: 'Point Navi' })).texte).toContain('La tâche A est finie.')
    await appeler('laisser_en_attente', { element: LONG, question: 'Quel projet ?' })
    expect((await appeler('lire_inbox')).texte).toContain('question déjà posée : Quel projet ?')
  })

  it('les outils sont offerts, sauf celui propre à la conversation de l’app', async () => {
    const { repondre } = await appels()
    const outils: { name: string; annotations: { readOnlyHint: boolean } }[] = (await envoyer(repondre, 'tools/list')).result.tools
    expect(outils.find((o) => o.name === 'lire_inbox')?.annotations.readOnlyHint).toBe(true)
    expect(outils.map((o) => o.name)).toEqual(expect.arrayContaining(['classer_element', 'laisser_en_attente', 'chercher_documents', 'lire_document', 'changer_type_colonne']))
    expect(outils.map((o) => o.name)).not.toContain('signaler_incoherence')
  })
})

describe('decrire_espace', () => {
  it('donne les groupes de la barre latérale et le nombre de lignes par base', async () => {
    const { repondre } = await ouvrir({ '_espace.yaml': 'version: 1\nbarre_laterale:\n  groupes:\n    - nom: Travail\n      bases: [taches]\n  hors_groupe: [projets]\n' })
    const texte: string = (await envoyer(repondre, 'tools/call', { name: 'decrire_espace' })).result.content[0].text
    expect(texte).toContain('- groupe « Travail » : taches\n- hors groupe : projets')
    expect(texte).toMatch(/Nombre de lignes par base : .*taches 3/)
    expect(texte).not.toContain('Inbox :')
  })
})
