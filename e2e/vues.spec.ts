import { expect as expectBase, test as testBase, type Locator, type Page } from '@playwright/test'
import { expect, test, choisir } from './espace'

// Jalons 1, 7, 8, 9 et 11 : ouverture, pages, kanban, vues temporelles,
// dashboards et recherche globale.

/** Glisser à la souris, en plusieurs pas (dnd-kit et les vues temporelles attendent un vrai déplacement). */
async function glisser(page: Page, element: Locator, dx: number, dy = 0) {
  const b = (await element.boundingBox())!
  const x = b.x + Math.min(20, b.width / 2)
  const y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 })
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  await page.mouse.up()
}

testBase('socle : un navigateur sans accès aux dossiers affiche un message clair', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
  })
  await page.goto('./')
  await expectBase(page.getByText("Ce navigateur ne permet pas d'ouvrir un dossier local.")).toBeVisible()
})

test('socle : les bases du dossier sont listées dans la barre latérale', async ({ espace, page }) => {
  expect(espace).toBeTruthy() // la fixture ouvre la démo
  await expect(page.locator('.entree-base')).toContainText(['Pilotage', 'Clients', 'Projets', 'Tâches'])
})

test.describe('pages', () => {
  test('fiche : les propriétés saisies d’abord, les calculées ensuite sous « Calculé » ; la mise en page se nomme', async ({ espace, page }) => {
    await espace.ouvrirPage('Projets', 'Site vitrine')
    const noms = await page.locator('.proprietes > .propriete .nom-propriete').allTextContents()
    const filet = await page.locator('.proprietes > *').evaluateAll((els) => els.findIndex((e) => e.classList.contains('filet-calculees')))
    expect(filet).toBeGreaterThan(0)
    expect(noms.slice(0, filet)).toEqual(expect.arrayContaining(['Statut', 'Client', 'Budget']))
    expect(noms.slice(filet)).toEqual(expect.arrayContaining(['Heures', 'Avancement', 'Jours restants']))
    expect(noms.slice(filet)).not.toContain('Budget')
    await expect(page.locator('.entete-page button', { hasText: 'Par défaut' })).toHaveAttribute('title', /Mise en page/)
  })

  test('propriété modifiée depuis la page, contenu Markdown écrit dans le corps du fichier', async ({ espace, page }) => {
    await espace.ouvrirPage('Projets', 'Site vitrine')
    const budget = page.locator('.propriete', { hasText: 'Budget' }).first().locator('.valeur-propriete')
    await budget.click()
    await budget.locator('input').fill('9000')
    await budget.locator('input').press('Enter')
    await expect.poll(() => espace.lire('projets/site-vitrine--psite001.md')).toContain('budget: 9000\n')

    const corps = page.locator('.editeur-corps .cm-content')
    await corps.locator('.cm-line', { hasText: 'Refaire le site vitrine' }).click()
    // curseur en fin de paragraphe (la touche Fin n'y va pas sous macOS)
    await corps.locator('.cm-line', { hasText: 'Refaire le site vitrine' }).evaluate((p) => {
      const r = document.createRange()
      r.selectNodeContents(p)
      r.collapse(false)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(r)
    })
    await page.keyboard.type(' Relance prévue lundi.')
    await expect.poll(() => espace.lire('projets/site-vitrine--psite001.md')).toContain("salon d'octobre. Relance prévue lundi.")
    expect(await espace.lire('projets/site-vitrine--psite001.md')).toContain('id: psite001\n')
  })

  test('ouvrir une page ne réécrit pas le fichier', async ({ espace, page }) => {
    const avant = await espace.lire('projets/site-vitrine--psite001.md')
    await espace.ouvrirPage('Projets', 'Site vitrine')
    await expect(page.locator('.editeur-corps .cm-content')).toContainText('Refaire le site vitrine')
    await page.waitForTimeout(600)
    expect(await espace.lire('projets/site-vitrine--psite001.md')).toBe(avant)
  })

  test('contenu : syntaxe visible sur la ligne du curseur, case cochée dans le texte, titre replié, menu « / »', async ({ espace, page }) => {
    const fichier = 'taches/integration--tinte002.md'
    await espace.remplacer(fichier, /\n---\n[\s\S]*$/, '\n---\n## Reste à faire\n\n- [ ] Formulaire de **contact**\n- [x] Gabarits\n\n## Notes\n\nRien.\nDeuxième ligne.\n\n> Une citation\n> sur deux lignes\n')
    await espace.retourSurOnglet()
    await espace.ouvrirPage('Tâches', 'Intégration')
    const corps = page.locator('.editeur-corps .cm-content')
    const titre = corps.locator('.cm-titre-2', { hasText: 'Reste à faire' })
    await expect(titre).toHaveText('Reste à faire') // la syntaxe est masquée hors du curseur
    await expect(corps.locator('.cm-line', { hasText: 'Formulaire' })).toHaveText('Formulaire de contact')
    await titre.click()
    await expect(titre).toHaveText('## Reste à faire')

    const cases = page.locator('.editeur-corps .cm-case')
    await expect(cases).toHaveCount(2)
    await cases.first().click()
    await expect.poll(() => espace.lire(fichier)).toContain('- [x] Formulaire de **contact**\n')

    await page.locator('.editeur-corps').hover()
    // Un chevron par titre, aucun sur un paragraphe ou une citation de plusieurs lignes.
    await expect(page.locator('.cm-foldGutter .cm-repli-ouvert')).toHaveCount(2)
    await page.locator('.cm-foldGutter .cm-repli-ouvert').first().click()
    await expect(corps.getByText('Gabarits')).toHaveCount(0)
    await page.locator('.cm-replie').click()
    await expect(corps.getByText('Gabarits')).toBeVisible()

    await corps.locator('.cm-line', { hasText: 'Rien.' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/tit')
    await page.getByRole('option', { name: /Titre 3/ }).click()
    await page.keyboard.type('Suite')
    await expect.poll(() => espace.lire(fichier)).toContain('Rien.\n### Suite\n')
  })

  test('contenu : Ctrl+K fait un lien de la sélection, le change ou le retire ; un texte mis en forme se colle en Markdown', async ({ espace, page }) => {
    const fichier = 'taches/integration--tinte002.md'
    await espace.remplacer(fichier, /\n---\n[\s\S]*$/, '\n---\nVoir la maquette ici.\n')
    await espace.retourSurOnglet()
    await espace.ouvrirPage('Tâches', 'Intégration')
    const corps = page.locator('.editeur-corps .cm-content')
    await corps.locator('.cm-line', { hasText: 'maquette' }).click()
    await page.keyboard.press('End')
    for (let i = 0; i < ' ici.'.length; i++) await page.keyboard.press('ArrowLeft')
    for (let i = 0; i < 'maquette'.length; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('dialog', { name: /Rechercher/ })).toHaveCount(0) // pas la recherche globale
    await page.getByLabel('Adresse du lien').fill('exemple.fr/maquette')
    await page.keyboard.press('Enter')
    await expect.poll(() => espace.lire(fichier)).toContain('Voir la [maquette](https://exemple.fr/maquette) ici.')

    // Sur le lien : changer l'adresse, puis la retirer.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByLabel('Adresse du lien')).toHaveValue('https://exemple.fr/maquette')
    await page.getByLabel('Adresse du lien').fill('https://exemple.fr/v2')
    await page.keyboard.press('Enter')
    await expect.poll(() => espace.lire(fichier)).toContain('[maquette](https://exemple.fr/v2)')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('button', { name: 'Retirer le lien' }).click()
    await expect.poll(() => espace.lire(fichier)).toContain('Voir la maquette ici.')

    // Coller depuis une page web : le texte brut n'a ni titre ni liste, le HTML si.
    await corps.locator('.cm-line', { hasText: 'maquette' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await corps.evaluate((el) => {
      const d = new DataTransfer()
      d.setData('text/html', '<h2>Décisions</h2><ul><li>Valider le <strong>devis</strong></li></ul>')
      d.setData('text/plain', 'Décisions\nValider le devis')
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
    })
    await expect.poll(() => espace.lire(fichier)).toMatch(/## Décisions\n\n-\s+Valider le \*\*devis\*\*/)
  })

  test('contenu : surligner au clavier ou au clic droit, changer de couleur, mettre en gras depuis le menu', async ({ espace, page }) => {
    const fichier = 'taches/integration--tinte002.md'
    await espace.remplacer(fichier, /\n---\n[\s\S]*$/, '\n---\nLe devis est urgent.\n')
    await espace.retourSurOnglet()
    await espace.ouvrirPage('Tâches', 'Intégration')
    const corps = page.locator('.editeur-corps .cm-content')
    // Le centre d'un mot précis (la ligne entière est un seul élément) : clic, double-clic ou clic droit.
    const surMot = async (texte: string, o: { button?: 'right'; clickCount?: number } = {}) => {
      const p = await corps.evaluate((el, t) => {
        const marcheur = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) {
          const i = n.textContent!.indexOf(t)
          if (i < 0) continue
          const r = document.createRange()
          r.setStart(n, i)
          r.setEnd(n, i + t.length)
          const b = r.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
        }
        throw new Error(`introuvable : ${t}`)
      }, texte)
      await page.mouse.click(p.x, p.y, o)
    }

    // Clic droit sur un mot : il est sélectionné, le menu s'ouvre.
    await surMot('urgent', { button: 'right' })
    const menu = page.getByRole('menu', { name: 'Mise en forme' })
    await menu.getByRole('button', { name: 'Surligner en rouge' }).click()
    await expect.poll(() => espace.lire(fichier)).toContain('Le devis est =={rouge}urgent==.')
    await page.keyboard.press('End')
    await expect(corps.locator('.cm-surligne')).toHaveText('urgent') // marques cachées hors du curseur

    // Autre couleur sur le même surlignage, puis retrait au clavier.
    await corps.locator('.cm-surligne').click({ button: 'right' })
    await menu.getByRole('button', { name: 'Surligner en bleu' }).click()
    await expect.poll(() => espace.lire(fichier)).toContain('=={bleu}urgent==')
    await page.keyboard.press('ControlOrMeta+Shift+h')
    await expect.poll(() => espace.lire(fichier)).toContain('Le devis est urgent.')

    // Jaune au clavier : la syntaxe d'Obsidian, sans accolades ; gras depuis le menu.
    await surMot('devis', { clickCount: 2 })
    await page.keyboard.press('ControlOrMeta+Shift+h')
    await expect.poll(() => espace.lire(fichier)).toContain('Le ==devis== est urgent.')
    await page.keyboard.press('End')
    await surMot('urgent', { button: 'right' })
    await menu.getByRole('button', { name: /Gras/ }).click()
    await expect.poll(() => espace.lire(fichier)).toContain('Le ==devis== est **urgent**.')
  })

  test('références : « @ » écrit un lien wiki vers une ligne, affiché en pastille au titre actuel, qui ouvre la page', async ({ espace, page }) => {
    const fichier = 'taches/integration--tinte002.md'
    await espace.remplacer(fichier, /\n---\n[\s\S]*$/, '\n---\nVoir [[projets/ancien-nom--pmobi002|Ancien titre]] et [[projets/disparu--zzzz0000|Disparu]].\n\nRien.\n')
    await espace.retourSurOnglet()
    await espace.ouvrirPage('Tâches', 'Intégration')
    const corps = page.locator('.editeur-corps .cm-content')
    // Résolu par l'id malgré l'ancien nom de fichier : le titre actuel s'affiche ; un lien cassé garde son alias, barré.
    await expect(corps.locator('.cm-reference:not(.cassee)')).toHaveText('Application mobile')
    await expect(corps.locator('.cm-reference.cassee')).toHaveText('Disparu')

    await corps.locator('.cm-line', { hasText: 'Rien.' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Lié à @site vi')
    await page.getByRole('option', { name: /Site vitrine/ }).click()
    await expect.poll(() => espace.lire(fichier)).toContain('Rien. Lié à [[projets/site-vitrine--psite001|Site vitrine]]\n')

    await page.mouse.click(5, 5) // hors de l'éditeur : tout s'affiche mis en forme
    await corps.locator('.cm-reference', { hasText: 'Site vitrine' }).click()
    await expect(page.locator('.titre-page')).toHaveValue('Site vitrine')
  })

  test('contenus liés : le corps des tâches se déplie sous le projet et s’écrit dans le fichier de la tâche', async ({ espace, page }) => {
    await espace.ouvrirPage('Projets', 'Site vitrine')
    const section = page.locator('.contenus-lies')
    await expect(section.locator('.titre-contenus')).toContainText('Tâches')
    await expect(section.locator('.bloc-contenu')).toHaveCount(3)
    await expect(section.locator('.bloc-contenu', { hasText: 'Mise en ligne' })).toContainText('vide')
    await expect(section.locator('.cm-content')).toHaveCount(0) // replié : aucun éditeur chargé

    await page.getByRole('button', { name: 'Déplier Intégration' }).click()
    const paragraphe = section.locator('.bloc-contenu', { hasText: 'Intégration' }).locator('.cm-line').first()
    await expect(paragraphe).toContainText('formulaire de contact')
    await paragraphe.click()
    await paragraphe.evaluate((p) => {
      const r = document.createRange()
      r.selectNodeContents(p)
      r.collapse(false)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(r)
    })
    await page.keyboard.type(' Relancé le 1er octobre.')
    await expect.poll(() => espace.lire('taches/integration--tinte002.md')).toContain("adresse d'envoi d'Acme. Relancé le 1er octobre.")
    expect(await espace.lire('projets/site-vitrine--psite001.md')).not.toContain('Relancé')

    // Le réglage de la mise en page retire la section, et la clé du fichier.
    await page.locator('.entete-page button', { hasText: 'Par défaut' }).click()
    await page.getByRole('switch', { name: 'Afficher le contenu des lignes liées' }).click()
    await expect(section).toHaveCount(0)
    await expect.poll(() => espace.lire('projets/_pages/defaut.yaml')).not.toContain('contenus')
  })

  test('contenus liés : filtre et tri des lignes liées, le tri se retire depuis les réglages', async ({ espace, page }) => {
    const avant = await espace.lire('projets/_pages/defaut.yaml')
    await espace.ecrire(
      'projets/_pages/defaut.yaml',
      avant.replace('    - { colonne: echeance, sens: asc }\n', '    - { colonne: echeance, sens: desc }\n  filtres:\n    - { colonne: fait, operateur: egal, valeur: false }\n'),
    )
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Relire le dossier' }).click()
    await espace.ouvrirPage('Projets', 'Site vitrine')
    const section = page.locator('.contenus-lies')
    await expect(section.locator('.titre-contenus')).toContainText('2 sur 3') // Maquettes est faite
    await expect(section.locator('.titre-contenu')).toHaveText(['Mise en ligne', 'Intégration'])

    await page.locator('.entete-page button', { hasText: 'Par défaut' }).click()
    await page.locator('.reglages-page').getByRole('button', { name: 'Retirer le tri' }).click()
    await expect.poll(() => espace.lire('projets/_pages/defaut.yaml')).not.toContain('tris:')
    expect(await espace.lire('projets/_pages/defaut.yaml')).toContain('filtres:')
    await expect(section.locator('.titre-contenu')).toHaveText(['Intégration', 'Mise en ligne']) // ordre de la relation
  })

  test('contenus liés sur deux niveaux : un client, ses projets, puis leurs tâches', async ({ espace, page }) => {
    await espace.base('Clients')
    await page.locator('.carte', { hasText: 'Acme' }).click()
    await page.locator('.entete-page button', { hasText: 'Par défaut' }).click()
    await page.getByRole('switch', { name: 'Afficher le contenu des lignes liées' }).click()
    await choisir(page.getByRole('button', { name: 'Puis, dans Projets' }), 'Tâches')
    await page.locator('.contenus-lies .titre-contenus').click({ position: { x: 5, y: 5 } }) // ferme les réglages (Échap fermerait aussi la page)
    await expect.poll(() => espace.lire('clients/_pages/defaut.yaml')).toContain('contenus:\n  relation: projets\n  puis:\n    relation: taches\n')

    await page.getByRole('button', { name: 'Déplier Site vitrine' }).click()
    const projet = page.locator('.contenus-lies .bloc-contenu', { hasText: 'Site vitrine' })
    await expect(projet.locator('.cm-content').first()).toContainText('Refaire le site vitrine')
    await page.getByRole('button', { name: 'Déplier Maquettes' }).click()
    await expect(projet.locator('.bloc-contenu', { hasText: 'Maquettes' }).locator('.cm-content')).toContainText('bleu nuit et sable')
  })

  test('↓ passe à la ligne suivante de la vue, Échap ferme', async ({ espace, page }) => {
    await espace.ouvrirPage('Projets', 'Audit sécurité')
    await page.locator('.entete-page').click({ position: { x: 300, y: 10 } })
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.titre-page')).toHaveValue('Boutique en ligne')
    await page.keyboard.press('Escape')
    await expect(page.locator('.titre-page')).toHaveCount(0)
  })
})

test.describe('kanban', () => {
  test('une carte nomme ses nombres et ses dates, pas ses pastilles ; un champ vide ne laisse pas de nom seul', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Par statut' }).click()
    const carte = page.locator('.carte', { hasText: 'Site vitrine' })
    await expect(carte.locator('.champ-carte', { hasText: 'Échéance' })).toHaveText(/Échéance\s*15\/10\/2026/)
    await expect(carte.locator('.champ-carte', { hasText: 'Avancement' })).toHaveText(/Avancement\s*33,33 %/)
    await expect(carte.locator('.champ-carte', { hasText: 'Acme' }).locator('.libelle-champ')).toHaveCount(0)

    await espace.base('Clients')
    const acme = page.locator('.carte', { hasText: 'Acme' })
    await expect(acme.locator('.libelle-champ')).toHaveText(['Nb projets', 'Heures', 'Avancement moyen'])
    // Une échéance effacée : ni valeur, ni nom.
    await espace.ecrire('projets/site-vitrine--psite001.md', (await espace.lire('projets/site-vitrine--psite001.md')).replace(/echeance: .*\n/, ''))
    await espace.base('Projets')
    await expect(carte.locator('.libelle-champ', { hasText: 'Échéance' })).toHaveCount(0)
  })

  test('glisser une carte dans une autre colonne change sa valeur', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Par statut' }).click()
    const carte = page.locator('.carte', { hasText: 'Application mobile' })
    const termine = page.locator('.kanban-colonne').nth(2)
    const cible = (await termine.boundingBox())!
    const depart = (await carte.boundingBox())!
    await glisser(page, carte, cible.x + 40 - depart.x, cible.y + cible.height - 30 - depart.y)
    await expect(termine.locator('.carte', { hasText: 'Application mobile' })).toBeVisible()
    await expect.poll(() => espace.lire('projets/application-mobile--pmobi002.md')).toContain('statut: Terminé\n')
  })

  test('glisser l’en-tête d’une colonne sur une autre change l’ordre des colonnes, écrit dans la vue', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Par statut' }).click()
    const entetes = page.locator('.kanban-entetes .kanban-entete')
    await expect(entetes).toHaveText([/^À faire/, /^En cours/, /^Terminé/])
    const termine = entetes.nth(2)
    const [depart, cible] = [(await termine.boundingBox())!, (await entetes.nth(0).boundingBox())!]
    await glisser(page, termine, cible.x + 20 - depart.x, 0)
    await expect(entetes).toHaveText([/^Terminé/, /^À faire/, /^En cours/])
    await expect.poll(() => espace.lire('projets/_vues/par-statut.yaml')).toContain('ordre_groupes: [ Terminé, À faire, En cours ]\n')
    // Les cartes suivent leur colonne.
    await expect(page.locator('.kanban-colonne').nth(0).locator('.carte').first()).toBeVisible()
  })

  test('« Options » : l’ordre des colonnes se range en glissant une ligne de la liste, et revient à l’ordre des options', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Par statut' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    const liste = page.getByRole('list', { name: 'Ordre des colonnes' }).locator('li')
    await expect(liste).toHaveText(['À faire', 'En cours', 'Terminé', 'Sans statut'])
    const [termine, premier] = [(await liste.nth(2).boundingBox())!, (await liste.nth(0).boundingBox())!]
    await glisser(page, liste.nth(2), 0, premier.y - termine.y - 4)
    await expect(liste).toHaveText(['Terminé', 'À faire', 'En cours', 'Sans statut'])
    await expect.poll(() => espace.lire('projets/_vues/par-statut.yaml')).toContain('ordre_groupes: [ Terminé, À faire, En cours, ∅ ]\n')
    await expect(page.locator('.kanban-entetes .kanban-entete').first()).toHaveText(/^Terminé/)

    await page.getByRole('button', { name: 'Revenir à l’ordre des options' }).click()
    await expect.poll(() => espace.lire('projets/_vues/par-statut.yaml')).not.toContain('ordre_groupes')
    await expect(liste).toHaveText(['À faire', 'En cours', 'Terminé', 'Sans statut'])
  })
})

test.describe('vues temporelles', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-25T10:00:00'))
  })

  test('timeline : une barre commencée hors de l’écran garde son titre entier, contre la colonne des titres', async ({ espace, page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await espace.base('Tâches')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    const barre = page.locator('.tl-barre', { hasText: 'Entretiens' })
    const colonne = (await page.locator('.tl-coin').boundingBox())!
    // La barre commence sous la colonne des titres…
    await expect.poll(async () => (await barre.boundingBox())!.x).toBeLessThan(colonne.x + colonne.width)
    // … mais son titre s'arrête contre elle, lisible en entier.
    const titre = (await barre.locator('.titre-evt').boundingBox())!
    expect(titre.x).toBeGreaterThanOrEqual(colonne.x + colonne.width)
  })

  test('timeline : glisser une barre d’une semaine décale début et échéance', async ({ espace, page }) => {
    await espace.base('Tâches')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    const semaines = page.locator('.tl-bas .tl-graduation')
    const [a, b] = await Promise.all([semaines.nth(1).boundingBox(), semaines.nth(2).boundingBox()])
    const barre = page.locator('.tl-barre', { hasText: 'Cadrage' }).or(page.locator('.tl-ligne', { hasText: 'Cadrage' }).locator('.tl-barre')).first()
    await glisser(page, barre, b!.x - a!.x)
    await expect.poll(() => espace.lire('taches/cadrage--tcadr004.md')).toContain('debut: 2026-10-05\n')
    expect(await espace.lire('taches/cadrage--tcadr004.md')).toContain('echeance: 2026-10-08\n')
  })

  test('calendrier : le « + » d’un jour crée une ligne à cette date (colonne de placement : l’échéance)', async ({ espace, page }) => {
    await espace.base('Tâches')
    await page.locator('.onglet', { hasText: 'Calendrier' }).click()
    const jour = page.locator('.cal-jour', { has: page.locator('.num-jour', { hasText: /^30$/ }) }).first()
    await jour.hover()
    await jour.getByTitle('Nouvelle ligne à cette date').click()
    await expect.poll(async () => {
      const fichiers = await espace.lister('taches')
      const textes = await Promise.all(fichiers.filter((n) => n.endsWith('.md')).map((n) => espace.lire(`taches/${n}`)))
      return textes.filter((t) => t.includes('echeance: 2026-09-30')).length
    }).toBe(1)
  })
})

test.describe('timeline en arbre', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-09-25T10:00:00'))
  })
  const rangee = (page: Page, titre: string) => page.locator('.tl-ligne', { has: page.locator('.tl-titre', { hasText: titre }) })

  test('les tâches se déplient sous leur projet, se replient, et se glissent comme une barre', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await expect(page.locator('.tl-enfant', { hasText: 'Intégration' })).toBeVisible()
    await expect(page.locator('.tl-enfant', { hasText: 'Maquettes' })).toBeVisible()

    await page.getByRole('button', { name: 'Replier Site vitrine' }).click()
    await expect(page.locator('.tl-enfant', { hasText: 'Intégration' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Déplier Site vitrine' }).click()

    const semaines = page.locator('.tl-bas .tl-graduation')
    const [a, b] = await Promise.all([semaines.nth(1).boundingBox(), semaines.nth(2).boundingBox()])
    const avant = await espace.lire('taches/integration--tinte002.md')
    await glisser(page, rangee(page, 'Intégration').locator('.tl-barre'), b!.x - a!.x)
    await expect.poll(() => espace.lire('taches/integration--tinte002.md')).not.toBe(avant)
  })

  test('auto-relation : une sous-tâche se déplie sous sa parente et n’est pas répétée en tête', async ({ espace, page }) => {
    const schema = await espace.lire('taches/_schema.yaml')
    await espace.ecrire('taches/_schema.yaml', schema.replace('vues: [', '  - { cle: parente, nom: Tâche parente, type: relation, cible: taches, proprietaire: true, inverse: sous_taches }\n  - { cle: sous_taches, nom: Sous-tâches, type: relation, cible: taches, proprietaire: false, inverse: parente }\nvues: ['))
    await espace.remplacer('taches/maquettes--tmaqu001.md', 'titre: Maquettes\n', 'titre: Maquettes\nparente: tinte002\n')
    await espace.ecrire('taches/_vues/arbre.yaml', 'id: arbre\nnom: Arbre\ntype: timeline\nchamp_debut: debut\nchamp_fin: echeance\nechelle: mois\ndeplier:\n  - relation: sous_taches\n    champ_debut: debut\n    champ_fin: echeance\n')
    await espace.retourSurOnglet()
    await espace.base('Tâches')
    await expect(async () => {
      await espace.retourSurOnglet()
      await page.locator('.onglet', { hasText: 'Arbre' }).click({ timeout: 1000 })
      await expect(page.locator('.tl-enfant', { hasText: 'Maquettes' })).toBeVisible({ timeout: 1000 })
    }).toPass()
    // Maquettes n'apparaît qu'une fois : sous Intégration, plus en tête.
    await expect(page.locator('.tl-titre', { hasText: 'Maquettes' })).toHaveCount(1)
    await expect(page.locator('.tl-titre', { hasText: 'Intégration' })).toHaveCount(1)
  })

  test('couleurs : les barres prennent la couleur de l’option (projets selon leur statut, tâches selon leur priorité), réglable en Options', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    // Maquettes : priorité Haute, rouge dans la démo.
    await expect(rangee(page, 'Maquettes').locator('.tl-barre')).toHaveClass(/coloree/)
    await expect(rangee(page, 'Maquettes').locator('.tl-barre')).toHaveCSS('background-color', 'rgb(255, 226, 221)')

    await page.getByRole('button', { name: 'Options' }).click()
    await choisir(page.locator('.flottant').getByRole('button', { name: 'Couleur' }).first(), 'Violet')
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('couleur: violet\n')
    expect(await espace.lire('projets/_vues/feuille-de-route.yaml')).not.toContain('couleur_par: statut')
    await choisir(page.locator('.reglages-niveau').first().getByRole('button', { name: 'Couleur' }), 'neutre')
    await expect(rangee(page, 'Maquettes').locator('.tl-barre')).not.toHaveClass(/coloree/)
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).not.toContain('couleur_par: priorite')
  })

  test('une ligne d’un seul jour : un losange, qui s’étire par sa droite en barre', async ({ espace, page }) => {
    await espace.remplacer('taches/recette--trece007.md', 'echeance: 2026-09-29', 'echeance: 2026-09-24')
    await espace.retourSurOnglet()
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await page.getByRole('button', { name: 'Semaine', exact: true }).click()
    const recette = rangee(page, 'Recette')
    await expect(recette.locator('.tl-point')).toBeVisible()
    await expect(recette.locator('.tl-barre')).toHaveCount(0)

    // Deux jours de plus (36 px par jour à l'échelle semaine).
    await glisser(page, recette.locator('.tl-poignee-point'), 72)
    await expect.poll(() => espace.lire('taches/recette--trece007.md')).toContain('echeance: 2026-09-26')
    await expect(recette.locator('.tl-barre')).toBeVisible()
    await expect(recette.locator('.tl-point')).toHaveCount(0)
  })

  test('dates de début et de fin de part et d’autre de la barre, nom des jalons en option', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Afficher Début' }).check()
    await page.getByRole('checkbox', { name: 'Afficher Échéance' }).check()
    await page.getByRole('switch', { name: 'Afficher le nom des jalons' }).check()
    await page.keyboard.press('Escape')
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('noms_jalons: true')

    const site = rangee(page, 'Site vitrine')
    const barre = (await site.locator('.tl-barre').boundingBox())!
    const avant = (await site.locator('.champs-bord.avant').boundingBox())!
    const apres = (await site.locator('.champs-bord.apres').boundingBox())!
    expect(avant.x + avant.width).toBeLessThanOrEqual(barre.x)
    expect(apres.x).toBeGreaterThanOrEqual(barre.x + barre.width)
    await expect(site.locator('.champs-bord.avant')).toHaveText('01/09/2026')
    await expect(site.locator('.champs-bord.apres')).toHaveText('15/10/2026')
    await expect(site.locator('.tl-nom-jalon')).toHaveText('Revue client')
  })

  test('un niveau sur la ligne du parent : les tâches s’enchaînent sur la rangée de leur projet et se glissent toujours', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await page.locator('.reglages-niveau').first().getByRole('switch', { name: 'Sur la ligne du parent' }).check()
    await page.keyboard.press('Escape')
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('    sur_la_ligne: true')

    await expect(page.locator('.tl-enfant')).toHaveCount(0)
    const site = rangee(page, 'Site vitrine')
    await expect(site.locator('.tl-sous-ligne', { hasText: 'Intégration' })).toBeVisible()
    await expect(site.locator('.tl-sous-ligne', { hasText: 'Maquettes' })).toBeVisible()
    // La barre du projet laisse la place à ses tâches.
    await expect(site.locator('.tl-piste > .tl-barre')).toHaveCount(0)

    const semaines = page.locator('.tl-bas .tl-graduation')
    const [a, b] = await Promise.all([semaines.nth(1).boundingBox(), semaines.nth(2).boundingBox()])
    const avant = await espace.lire('taches/integration--tinte002.md')
    await glisser(page, site.locator('.tl-sous-ligne', { hasText: 'Intégration' }).locator('.tl-barre'), b!.x - a!.x)
    await expect.poll(() => espace.lire('taches/integration--tinte002.md')).not.toBe(avant)
  })

  test('la grille remplit toute la largeur de l’écran, même en trimestre et en plein écran', async ({ espace, page }) => {
    await page.setViewportSize({ width: 2400, height: 900 })
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    await page.getByRole('button', { name: 'Trimestre', exact: true }).click()
    const remplit = async () => {
      const zone = (await page.locator('.timeline').boundingBox())!
      const grille = (await page.locator('.tl-graduations').boundingBox())!
      return grille.x + grille.width >= zone.x + zone.width - 1
    }
    await expect.poll(remplit).toBe(true)
    await page.getByRole('button', { name: 'Plein écran' }).click()
    await expect.poll(remplit).toBe(true)
  })

  test('zoom libre : Ctrl + molette sous le pointeur, + et - au clavier, 0 ou un bouton d’échelle pour revenir', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    const barre = rangee(page, 'Site vitrine').locator('.tl-barre')
    const largeur = async () => (await barre.boundingBox())!.width
    const depart = await largeur()

    await page.keyboard.press('+')
    await expect.poll(largeur).toBeCloseTo(depart * 1.25, 0)
    await expect(page.getByText('Zoom libre')).toBeVisible()
    await page.keyboard.press('-')
    await expect.poll(largeur).toBeCloseTo(depart, 0)

    // Le début de la barre reste sous le pointeur pendant le zoom.
    const avant = (await barre.boundingBox())!
    await page.mouse.move(avant.x + 2, avant.y + avant.height / 2)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -200)
    await page.keyboard.up('Control')
    await expect.poll(largeur).toBeGreaterThan(depart * 1.3)
    expect(Math.abs((await barre.boundingBox())!.x - avant.x)).toBeLessThan(6)

    await page.keyboard.press('0')
    await expect.poll(largeur).toBeCloseTo(depart, 0)
    await expect(page.getByText('Zoom libre')).toHaveCount(0)

    // Un bouton d'échelle efface aussi le zoom libre ; le fichier de la vue n'a jamais changé pour le zoom.
    await page.keyboard.press('+')
    await page.getByRole('button', { name: 'Mois', exact: true }).click()
    await expect.poll(largeur).toBeCloseTo(depart, 0)
    expect(await espace.lire('projets/_vues/planning.yaml')).toContain('echelle: mois')
  })

  test('légende : les options de chaque colonne qui colore des barres, sans rien à régler', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    const legende = page.getByLabel('Légende des couleurs')
    await expect(legende.locator('.groupe-legende')).toHaveCount(2)
    await expect(legende.locator('.groupe-legende').first()).toContainText('Statut')
    await expect(legende.locator('.groupe-legende').first()).toContainText('En cours')
    await expect(legende.locator('.groupe-legende').nth(1)).toContainText('Priorité · Tâches')
    await expect(legende.locator('.groupe-legende').nth(1)).toContainText('Haute')
    // Juste sous la dernière ligne, pas en bas de la page.
    const grille = (await page.locator('.timeline').boundingBox())!
    expect((await legende.boundingBox())!.y - (grille.y + grille.height)).toBeLessThan(20)
    expect(page.viewportSize()!.height - (grille.y + grille.height)).toBeGreaterThan(100)

    // Sans couleur selon une colonne, pas de légende.
    await page.getByRole('button', { name: 'Options' }).click()
    await choisir(page.locator('.flottant').getByRole('button', { name: 'Couleur' }).first(), 'neutre')
    await choisir(page.locator('.reglages-niveau').first().getByRole('button', { name: 'Couleur' }), 'neutre')
    await expect(legende).toHaveCount(0)
  })

  test('bandes : les lignes d’une autre base traversent la timeline, leur titre dans l’en-tête ouvre la ligne', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await choisir(page.getByRole('button', { name: 'Ajouter des bandes' }), 'Tâches')
    await page.keyboard.press('Escape')
    await expect.poll(() => espace.lire('projets/_vues/planning.yaml')).toContain('bandes:\n  - base: taches\n    champ_debut: debut\n    champ_fin: echeance\n    couleur_par: priorite\n')

    await expect(page.locator('.tl-bande').first()).toBeVisible()
    await page.locator('.tl-titre-bande', { hasText: 'Recette' }).click()
    await expect(page.locator('.titre-page')).toHaveValue('Recette')
  })

  test('bandes : titres en bas, jamais coupés ni superposés ; couleur d’une option changée depuis le réglage', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Planning' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await choisir(page.getByRole('button', { name: 'Ajouter des bandes' }), 'Tâches')
    await choisir(page.getByRole('button', { name: 'Place des titres des bandes' }), 'en bas')
    await expect.poll(() => espace.lire('projets/_vues/planning.yaml')).toContain('    couleur_par: priorite\n    titres: bas\n')

    // Couleurs des options de la colonne qui colore : écrites dans le schéma de sa base.
    await page.locator('.couleurs-options summary').click()
    await choisir(page.getByRole('button', { name: 'Couleur de « Normale »' }), 'Violet')
    await expect.poll(() => espace.lire('taches/_schema.yaml')).toContain('{ label: Normale, couleur: violet }')
    await page.keyboard.press('Escape')

    await expect(page.locator('.tl-entete .tl-titre-bande')).toHaveCount(0)
    const titres = page.locator('.tl-pied-bandes .tl-titre-bande')
    await expect(titres.filter({ hasText: 'Recette' })).toBeVisible()
    // Aucun titre n'est coupé, et deux titres d'un même étage ne se touchent pas, débordement compris.
    const boites = await titres.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return { haut: Math.round(r.top), gauche: r.left, droite: r.left + Math.max(el.clientWidth, el.scrollWidth), coupe: getComputedStyle(el).overflow !== 'visible' }
      }),
    )
    expect(boites.some((b) => b.coupe)).toBe(false)
    for (const a of boites) for (const b of boites) if (a !== b && a.haut === b.haut && a.gauche < b.gauche) expect(a.droite).toBeLessThanOrEqual(b.gauche)
  })

  test('champs affichés d’un niveau : pris dans sa base, dates de part et d’autre, puis aux bouts de la barre sur la ligne du parent', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await page.getByRole('button', { name: 'Options', exact: true }).click()
    const niveau = page.locator('.reglages-niveau').first()
    await niveau.getByText('Champs affichés').click()
    await niveau.getByRole('checkbox', { name: 'Afficher Début' }).check()
    await niveau.getByRole('checkbox', { name: 'Afficher Priorité' }).check()
    await page.keyboard.press('Escape')
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('    champs_carte: [ priorite, debut ]\n')

    const tache = page.locator('.tl-enfant', { hasText: 'Intégration' })
    await expect(tache.locator('.champs-bord.avant')).toHaveText(/\d{2}\/\d{2}\/\d{4}/)
    await expect(tache.locator('.titre-evt .champ-carte')).toHaveText('Normale')

    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await page.locator('.reglages-niveau').first().getByRole('switch', { name: 'Sur la ligne du parent' }).check()
    await page.keyboard.press('Escape')
    const sous = rangee(page, 'Site vitrine').locator('.tl-sous-ligne', { hasText: 'Intégration' })
    // Dans la barre aussi, le début se lit en premier ; la priorité suit le titre.
    await expect(sous.locator('.champs-bord.debut-dedans')).toHaveText(/\d{2}\/\d{2}\/\d{4}/)
    await expect(sous.locator('.titre-evt .champ-carte')).toHaveText('Normale')
  })

  test('titre des barres retiré, pour la vue puis pour un niveau : il reste dans l’infobulle', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    const site = rangee(page, 'Site vitrine')
    await expect(site.locator('.tl-barre').first()).toContainText('Site vitrine')

    await page.getByRole('button', { name: 'Options', exact: true }).click()
    await page.locator('.section-reglages', { hasText: 'Champs sur la barre' }).getByRole('checkbox', { name: 'Masquer Titre' }).uncheck()
    const niveau = page.locator('.reglages-niveau').first()
    await niveau.getByText('Champs affichés').click()
    await niveau.getByRole('checkbox', { name: 'Masquer Titre' }).uncheck()
    await page.keyboard.press('Escape')
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toMatch(/^sans_titre: true$/m)
    expect(await espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('    sans_titre: true\n')

    await expect(site.locator('.tl-barre').first()).not.toContainText('Site vitrine')
    await expect(site.locator('.tl-barre').first()).toHaveAttribute('title', /^Site vitrine · /)
    const tache = page.locator('.tl-enfant', { hasText: 'Intégration' })
    await expect(tache.locator('.tl-barre')).not.toContainText('Intégration')
    // La colonne des titres, à gauche, garde les noms.
    await expect(tache).toContainText('Intégration')
  })

  test('réglages d’un niveau : sans fin, des losanges ; ses filtres ne touchent que lui', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.onglet', { hasText: 'Feuille de route' }).click()
    await page.getByRole('button', { name: 'Options' }).click()
    const reglages = page.locator('.reglages-niveau').first()
    await choisir(reglages.getByRole('button', { name: 'Fin' }), 'pas de fin (losanges)')
    await expect(page.locator('.tl-enfant .tl-point').first()).toBeVisible()
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).not.toContain('    champ_fin')

    await reglages.getByText('Filtrer les lignes de Tâches').click()
    await reglages.getByRole('button', { name: 'Ajouter un filtre' }).click()
    const ligne = reglages.locator('.ligne-filtre').first()
    await choisir(ligne.getByRole('button', { name: 'Opérateur' }), 'contient')
    await ligne.locator('input').fill('mise')
    await ligne.locator('input').press('Enter')
    await page.keyboard.press('Escape')
    await expect(page.locator('.tl-enfant .tl-titre')).toHaveText(['Mise en ligne'])
    // Les projets, eux, restent tous là.
    await expect(page.locator('.tl-ligne:not(.tl-enfant) .tl-titre:not(.ajout-ligne)')).toHaveCount(4)
    await expect.poll(() => espace.lire('projets/_vues/feuille-de-route.yaml')).toContain('      - { colonne: titre, operateur: contient, valeur: mise }')
  })
})

test.describe('dashboards et recherche', () => {
  test('un bloc montre ses outils au survol ; un filtre ou un tri posé reste visible', async ({ espace, page }) => {
    expect(espace).toBeTruthy()
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const projets = page.locator('.bloc-dashboard', { hasText: 'Par statut' })
    await page.locator('h1').hover()
    await expect(projets.getByRole('button', { name: 'Options du bloc' })).toHaveCSS('opacity', '0')
    await expect(projets.getByRole('button', { name: 'Filtrer' })).toHaveCSS('opacity', '0')
    await expect(projets.getByRole('button', { name: 'Tri : Échéance' })).toHaveCSS('opacity', '1')
    await projets.hover()
    await expect(projets.getByRole('button', { name: 'Options du bloc' })).toHaveCSS('opacity', '1')
    await expect(projets.getByRole('button', { name: 'Filtrer' })).toHaveCSS('opacity', '1')
  })

  test('nouveau dashboard : fichier créé, bloc ajouté depuis une vue de base', async ({ espace, page }) => {
    await page.getByRole('button', { name: 'Nouveau dashboard' }).click()
    await page.keyboard.type('Suivi')
    await page.keyboard.press('Enter')
    await expect(page.locator('h1', { hasText: 'Suivi' })).toBeVisible()
    await expect.poll(async () => (await espace.lister('_dashboards')).includes('suivi.yaml')).toBe(true)
    await page.getByRole('button', { name: 'Ajouter un bloc' }).click()
    await page.locator('.flottant .option', { hasText: 'Projets' }).first().click()
    await page.locator('.flottant .option', { hasText: 'Tableau' }).first().click()
    await expect(page.locator('.bloc-dashboard .rangee', { hasText: 'Site vitrine' })).toBeVisible()
    await expect.poll(() => espace.lire('_dashboards/suivi.yaml')).toContain('projets')
  })

  test('filtre rapide global : un projet choisi filtre ses blocs et ceux qui lui sont liés', async ({ espace, page }) => {
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const blocs = page.locator('.bloc-dashboard')
    await expect(blocs.nth(0)).toContainText('Boutique en ligne')
    await expect(blocs.nth(2)).toContainText('Globex')

    await page.getByRole('button', { name: 'Filtre rapide' }).first().click()
    await page.locator('.flottant .option', { hasText: 'Projets' }).click()
    await page.locator('.flottant .option', { hasText: 'Choisir des lignes de Projets' }).click()
    await page.locator('.filtres-dashboard .pilule', { hasText: 'Projets' }).click()
    await page.locator('.flottant .case-reglage', { hasText: 'Site vitrine' }).locator('input').check()
    await page.keyboard.press('Escape')

    await expect(page.locator('.filtres-dashboard .pilule.active')).toHaveText(/Projets : Site vitrine/)
    await expect(blocs.nth(0)).toContainText('Site vitrine')
    await expect(blocs.nth(0)).not.toContainText('Boutique en ligne')
    // Les clients suivent leur relation vers les projets : seul Acme, client du site vitrine.
    await expect(blocs.nth(2)).toContainText('Acme')
    await expect(blocs.nth(2)).not.toContainText('Globex')
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toContain('filtres_rapides:\n  - { base: projets, valeur: [ psite001 ] }\n')
  })

  test('consultation : lecture seule, seuls les onglets et les filtres rapides restent ; Ctrl+E revient en édition', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Passer en consultation (Ctrl+E)' }).click()
    expect(await page.evaluate(() => localStorage.getItem('mdbase.mode'))).toBe('consultation')

    // Plus d'outils : ni Filtrer, ni nouvelle ligne, ni vue, ni colonne, ni assistant.
    for (const nom of ['Filtrer', 'Options', 'Nouvelle ligne', 'Nouvelle vue', 'Filtre rapide', 'Assistant IA', 'Nouvelle base']) {
      await expect(page.getByRole('button', { name: nom })).toHaveCount(0)
    }
    await expect(page.locator('.gouttiere, .cellule-entete.ajout, .poignee-recopie')).toHaveCount(0)
    // Une cellule ne s'ouvre plus au clic.
    await page.locator('.rangee', { hasText: 'Site vitrine' }).locator('.cellule', { hasText: 'En cours' }).click()
    await expect(page.locator('.flottant')).toHaveCount(0)

    // Les filtres rapides restent utilisables.
    await page.locator('.pilule', { hasText: 'Statut' }).click()
    await page.locator('.choix-parmi label', { hasText: 'En cours' }).locator('input').check()
    await expect(page.getByRole('button', { name: 'Retirer la pastille' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.rangee')).toHaveCount(2)
    // Les onglets servent encore à changer de vue.
    await page.locator('.onglet', { hasText: 'Par statut' }).click()
    await expect(page.locator('.ajout-carte')).toHaveCount(0)

    // Une page s'ouvre en lecture : titre en texte, sans menu.
    await page.locator('.carte', { hasText: 'Site vitrine' }).click()
    await expect(page.locator('h2.titre-page')).toHaveText('Site vitrine')
    await expect(page.getByRole('button', { name: 'Actions de la ligne' })).toHaveCount(0)

    // Le dashboard aussi : plus d'ajout de bloc.
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    await expect(page.locator('.bloc-dashboard').first()).toBeVisible()
    await expect(page.locator('.ajout-bloc, .deplacer-rangee, .poignee-hauteur, .poignee-glisse, .poignee-largeur')).toHaveCount(0)

    await page.locator('body').press('Control+e')
    await expect(page.getByRole('button', { name: 'Passer en consultation (Ctrl+E)' })).toBeVisible()
    await expect(page.locator('.ajout-bloc').first()).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('mdbase.mode'))).toBe('edition')
  })

  test('dupliquer un dashboard, puis le remonter par glisser-déposer', async ({ espace, page }) => {
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click({ button: 'right' })
    await page.getByRole('button', { name: 'Dupliquer' }).click()
    await expect(page.locator('h1')).toHaveText('Pilotage (copie)')
    await expect.poll(() => espace.lire('_espace.yaml')).toContain('dashboards: [ pilotage, pilotage-copie ]')
    expect(await espace.lire('_dashboards/pilotage-copie.yaml')).toContain('nom: Pilotage (copie)')
    const entrees = page.locator('.dashboards .entree-base')
    await entrees.nth(1).dragTo(entrees.nth(0))
    await expect(entrees.nth(0)).toHaveText('Pilotage (copie)')
    await expect.poll(() => espace.lire('_espace.yaml')).toContain('dashboards: [ pilotage-copie, pilotage ]')
  })

  test('hauteur d’une rangée : tirer son bord bas l’agrandit et l’écrit, double-clic revient au défaut', async ({ espace, page }) => {
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const contenu = page.locator('.rangee-dashboard').first().locator('.contenu-bloc')
    await expect(contenu).toBeVisible()
    const avant = (await contenu.boundingBox())!.height
    const poignee = page.locator('.rangee-dashboard').first().locator('.poignee-hauteur')
    const b = (await poignee.boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + 220, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await contenu.boundingBox())!.height)).toBe(Math.round(avant + 220 - b.height / 2))
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toMatch(/kanban|par-statut \}\n    hauteur: \d+\n/)
    await poignee.dblclick()
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).not.toContain('hauteur')
    await expect.poll(async () => Math.round((await contenu.boundingBox())!.height)).toBe(Math.round(avant))
  })

  test('mise en page libre : glisser un bloc dans une autre rangée, puis entre deux rangées ; glisser une rangée', async ({ espace, page }) => {
    await page.setViewportSize({ width: 1400, height: 1400 }) // les trois rangées tiennent à l’écran
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const rangees = page.locator('.rangee-dashboard')
    await expect(rangees).toHaveCount(2)
    // Vise le centre de la fente, remesurée avant de lâcher : la zone défile toute seule près des bords.
    const glisser = async (poignee: Locator, fente: Locator) => {
      const b = (await poignee.boundingBox())!
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width / 2 + 10, b.y + b.height / 2 + 10, { steps: 3 })
      await expect(fente).not.toHaveClass(/inactive/)
      for (const steps of [10, 2]) {
        const f = (await fente.boundingBox())!
        await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2, { steps })
      }
      // Lâcher seulement quand la fente se montre survolée (sous charge, dnd-kit peut avoir un temps de retard).
      await expect(async () => {
        const f = (await fente.boundingBox())!
        await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2 + 1)
        await expect(fente).toHaveClass(/survolee/, { timeout: 300 })
      }).toPass()
      await page.mouse.up()
    }
    // « Clients › Cartes » (2e rangée) à droite du kanban des projets (1re rangée).
    await glisser(page.getByRole('button', { name: /Déplacer le bloc Clients/ }), rangees.nth(0).locator('.fente-bloc').last())
    await expect(rangees.nth(0).locator('.bloc-dashboard')).toHaveCount(2)
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toMatch(/- \{ base: projets, vue: par-statut \}\n      - \{ base: clients, vue: cartes \}/)

    // Puis seul dans une nouvelle rangée, sous la dernière.
    await glisser(page.getByRole('button', { name: /Déplacer le bloc Clients/ }), page.locator('.fente-rangee').last())
    await expect(rangees).toHaveCount(3)
    await expect(rangees.last()).toContainText('Clients')

    // La dernière rangée remonte en tête par sa poignée.
    await glisser(page.getByRole('button', { name: 'Déplacer la rangée 3' }), page.locator('.fente-rangee').first())
    await expect(rangees.first()).toContainText('Clients')
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toMatch(/rangees:\n  - blocs:\n      - \{ base: clients, vue: cartes \}/)
  })

  test('largeur des blocs : tirer la séparation l’écrit en pourcentages, double-clic revient aux parts égales', async ({ espace, page }) => {
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const rangee = page.locator('.rangee-dashboard').nth(1)
    const blocs = rangee.locator('.bloc-dashboard')
    await expect(blocs).toHaveCount(2)
    const avant = (await blocs.first().boundingBox())!.width
    const poignee = rangee.locator('.poignee-largeur')
    const b = (await poignee.boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + 40)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 + 150, b.y + 40, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await blocs.first().boundingBox())!.width).toBeGreaterThan(avant + 100)
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toMatch(/largeur: \d+/)
    await poignee.dblclick()
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).not.toContain('largeur')
  })

  test('copier une vue de la base en vue propre, puis l’enregistrer comme vue de la base', async ({ espace, page }) => {
    await page.locator('.entree-base', { hasText: 'Pilotage' }).click()
    const bloc = page.locator('.bloc-dashboard').first()
    await bloc.getByRole('button', { name: 'Options du bloc' }).click()
    await page.getByRole('button', { name: 'Copier en vue propre' }).click()
    await expect(bloc.locator('.etiquette-bloc')).toHaveText('vue propre')
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toMatch(/- base: projets\n        vue:\n          id: par-statut/)
    await bloc.getByRole('button', { name: 'Options du bloc' }).click()
    await page.getByRole('button', { name: 'Enregistrer comme vue de la base' }).click()
    await expect(bloc.locator('.etiquette-bloc')).toHaveText('vue de la base')
    await expect.poll(() => espace.lister('projets/_vues')).toContain('par-statut-2.yaml')
    await expect.poll(() => espace.lire('_dashboards/pilotage.yaml')).toContain('{ base: projets, vue: par-statut-2 }')
  })

  test('raccourcis clavier : le bouton et « ? » ouvrent la liste, Échap la ferme, jamais pendant une saisie', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Raccourcis clavier' }).click()
    const aide = page.getByRole('dialog', { name: 'Raccourcis clavier' })
    await expect(aide).toBeVisible()
    await expect(aide.getByText('Rechercher dans tout l’espace')).toBeVisible()
    await expect(aide.getByText('Zoomer, dézoomer')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(aide).toBeHidden()

    await page.keyboard.press('?')
    await expect(aide).toBeVisible()
    await page.keyboard.press('Escape')

    // Dans un champ de saisie, « ? » s'écrit.
    await page.keyboard.press('Control+K')
    await page.keyboard.type('?')
    await expect(page.locator('.champ-recherche')).toHaveValue('?')
    await expect(aide).toBeHidden()
  })

  test('plein écran : la vue seule, sans barre latérale ni titre, puis retour', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Plein écran' }).click()
    await expect(page.locator('.barre-laterale')).toBeHidden()
    await expect(page.locator('h1', { hasText: 'Projets' })).toBeHidden()
    await expect(page.locator('.onglet', { hasText: 'Feuille de route' })).toBeVisible()
    await page.getByRole('button', { name: 'Quitter le plein écran' }).click()
    await expect(page.locator('.barre-laterale')).toBeVisible()
    await expect(page.locator('h1', { hasText: 'Projets' })).toBeVisible()
  })

  test('Ctrl+K : chercher dans le contenu des pages, Entrée ouvre la ligne', async ({ espace, page }) => {
    await page.keyboard.press('Control+k')
    await page.locator('.champ-recherche').fill('salon')
    await expect(page.locator('.resultat').first()).toContainText('Site vitrine')
    // L'extrait se lit comme le texte, sans les marques Markdown du corps.
    await expect(page.locator('.resultat').first()).toContainText('Objectif Refaire le site vitrine')
    await expect(page.locator('.resultat').first()).not.toContainText('##')
    await page.keyboard.press('Enter')
    await expect(page.locator('.titre-page')).toHaveValue('Site vitrine')
    expect(espace).toBeTruthy()
  })
})

test('options d’affichage : pleine largeur, taille et police des pages, densité du tableau ; gardées sur la machine, sans toucher aux fichiers', async ({ espace, page }) => {
  await espace.ecrire('_wiki/notes--wnote001.md', '---\nid: wnote001\ntitre: Notes\n---\nUn texte assez long pour la largeur de la page.\n')
  await espace.retourSurOnglet()
  await page.locator('.entree-wiki', { hasText: 'Notes' }).click()
  const pageWiki = page.locator('.page-wiki')
  const corps = pageWiki.locator('.editeur-corps')
  const largeurAvant = (await pageWiki.boundingBox())!.width
  const tailleAvant = await corps.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

  await page.getByRole('button', { name: 'Affichage' }).click()
  const panneau = page.getByRole('dialog', { name: 'Affichage' })
  await panneau.getByRole('switch', { name: 'Pleine largeur' }).check()
  await choisir(panneau.getByRole('button', { name: 'Taille du texte' }), 'Grande')
  await choisir(panneau.getByRole('button', { name: 'Police' }), 'Avec empattement')
  await expect.poll(async () => (await pageWiki.boundingBox())!.width).toBeGreaterThan(largeurAvant + 100)
  expect(await corps.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(tailleAvant * 1.125, 0)
  expect(await corps.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/serif/)
  await page.screenshot({ path: 'test-results/affichage-pleine-largeur.png' })

  // Densité : les lignes du tableau rapetissent.
  await choisir(panneau.getByRole('button', { name: 'Densité' }), 'Compacte')
  await page.keyboard.press('Escape')
  await espace.base('Tâches')
  await expect.poll(async () => (await espace.rangee('Intégration').boundingBox())!.height).toBeLessThanOrEqual(29)

  // Gardées sur la machine, jamais dans le dossier.
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('mdbase.affichage')))!)).toEqual({ theme: 'systeme', pleineLargeur: true, taille: 'grande', police: 'serif', densite: 'compacte' })
  expect(await espace.lire('_wiki/notes--wnote001.md')).toContain('titre: Notes\n---\nUn texte')
})

test('vue vide : une base sans ligne dit comment créer la première, une vue filtrée dit pourquoi elle est vide', async ({ page, espace }) => {
  await espace.ecrire('notes/_schema.yaml', 'version: 1\nid: notes\nnom: Notes\nchamp_titre: titre\ncolonnes:\n  - { cle: titre, nom: Titre, type: text }\n')
  await espace.ecrire('clients/_vues/vide.yaml', 'id: vide\nnom: Vide\ntype: tableau\nfiltres_rapides:\n  - { colonne: secteur, operateur: parmi, valeur: [ Agriculture ] }\n')
  await espace.retourSurOnglet()

  await espace.base('Notes')
  const vide = page.locator('.etat-vide')
  await expect(vide).toContainText('Aucune ligne pour l’instant')
  await expect(vide).toContainText('« notes »')
  await page.getByRole('button', { name: /Nouvelle ligne/ }).first().click()
  await expect(page.locator('.rangee input:focus')).toBeVisible()
  await page.keyboard.type('Première')
  await page.keyboard.press('Enter')
  await expect(espace.rangee('Première')).toBeVisible()
  await expect(vide).toHaveCount(0)

  await espace.base('Clients')
  await page.locator('.onglets-vues, .onglets').getByText('Vide', { exact: true }).click()
  await expect(vide).toContainText(/Aucune des \d+ lignes de la base ne passe les filtres de cette vue/)
  await vide.getByRole('button', { name: 'Effacer les filtres rapides' }).click()
  await expect(vide).toHaveCount(0)
  await expect.poll(() => espace.lire('clients/_vues/vide.yaml')).not.toContain('Agriculture')
})
