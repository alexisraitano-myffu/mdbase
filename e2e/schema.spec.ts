import type { Page } from '@playwright/test'
import { expect, test, choisir } from './espace'

// Jalons 4, 5 et 10 : bases, groupes et colonnes depuis l'interface ; filtres,
// tris et filtres rapides ; formules.

const entetes = (page: Page) => page.locator('.entete .cellule-entete:not(.ajout)')
const titres = (page: Page) => page.locator('.rangee .cellule.titre')

async function menuColonne(page: Page, nom: string) {
  await page.locator('.libelle-entete', { hasText: nom }).first().click()
}

test.describe('bases, groupes et colonnes', () => {
  test('nouvelle base : dossier et schéma créés, base ouverte', async ({ espace, page }) => {
    await page.getByRole('button', { name: 'Nouvelle base', exact: true }).click()
    await page.keyboard.type('Fournisseurs')
    await page.keyboard.press('Enter')
    await expect(page.locator('h1', { hasText: 'Fournisseurs' })).toBeVisible()
    await expect.poll(() => espace.lire('fournisseurs/_schema.yaml')).toContain('nom: Fournisseurs')
  })

  test('nouveau groupe : écrit dans _espace.yaml, affiché dans la barre latérale', async ({ espace, page }) => {
    await page.getByRole('button', { name: 'Nouveau groupe' }).click()
    await page.keyboard.type('Archives')
    await page.keyboard.press('Enter')
    await expect(page.locator('.titre-groupe', { hasText: 'Archives' })).toBeVisible()
    await expect.poll(() => espace.lire('_espace.yaml')).toContain('Archives')
  })

  test('replier un groupe et les dashboards : l’entrée ouverte reste, le repli est retenu sur la machine', async ({ espace, page }) => {
    const barre = page.locator('.barre-laterale')
    await barre.locator('.entree-base', { hasText: 'Projets' }).click()
    await barre.getByRole('button', { name: 'Travail' }).click()
    await expect(barre.locator('.entree-base', { hasText: 'Tâches' })).toHaveCount(0)
    await expect(barre.locator('.entree-base', { hasText: 'Projets' })).toBeVisible()
    await expect(barre.getByRole('button', { name: 'Travail' })).toHaveAttribute('aria-expanded', 'false')
    await expect(barre.getByRole('button', { name: 'Travail' })).toContainText('2')
    await barre.getByRole('button', { name: 'Dashboards', exact: true }).click()
    await expect(barre.locator('.entree-base', { hasText: 'Pilotage' })).toHaveCount(0)
    // Retenu sur la machine, par espace, pour la prochaine visite.
    const replis = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('mdbase:replis:')).map((k) => localStorage.getItem(k)))
    expect(replis).toEqual(['["groupe:Travail","dashboards"]'])
    await barre.getByRole('button', { name: 'Travail' }).click()
    await expect(barre.locator('.entree-base', { hasText: 'Tâches' })).toBeVisible()
    // Préférence de la machine : rien n'est écrit dans le dossier.
    expect(await espace.lire('_espace.yaml')).not.toContain('repli')
  })

  test('ajouter une colonne, la renommer : la clé ne change pas, les lignes ne sont pas réécrites', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.cellule-entete.ajout').click()
    await page.getByPlaceholder('Nom de la colonne').fill('Contact')
    await page.locator('.flottant .option', { hasText: 'Texte' }).click()
    await expect(entetes(page).filter({ hasText: 'Contact' })).toHaveCount(1)
    await expect.poll(() => espace.lire('projets/_schema.yaml')).toMatch(/cle: contact,? *\n?\s*nom: Contact|\{ cle: contact, nom: Contact, type: text \}/)

    const avant = await espace.lire('projets/site-vitrine--psite001.md')
    await menuColonne(page, 'Statut')
    await page.locator('.flottant input').fill('État')
    await page.keyboard.press('Enter')
    await expect(entetes(page).filter({ hasText: 'État' })).toHaveCount(1)
    await expect.poll(() => espace.lire('projets/_schema.yaml')).toMatch(/cle: statut\s+nom: État/)
    expect(await espace.lire('projets/site-vitrine--psite001.md')).toBe(avant)
  })

  test('supprimer une colonne : confirmation chiffrée, valeur retirée des fichiers', async ({ espace, page }) => {
    await espace.base('Projets')
    await menuColonne(page, 'Budget')
    await page.getByRole('button', { name: 'Supprimer la colonne' }).click()
    await expect(page.locator('.confirmation')).toContainText('Le contenu de 4 lignes sera effacé.')
    await page.locator('.confirmation').getByRole('button', { name: 'Supprimer' }).click()
    await expect(entetes(page).filter({ hasText: 'Budget' })).toHaveCount(1) // reste « Budget par heure », en erreur
    await expect.poll(() => espace.lire('projets/site-vitrine--psite001.md')).not.toContain('budget:')
    expect(await espace.lire('projets/_schema.yaml')).not.toContain('cle: budget,')
  })

  test('retirer une option : les lignes qui l’ont prennent l’option choisie', async ({ espace, page }) => {
    await espace.base('Projets')
    await menuColonne(page, 'Statut')
    await page.getByRole('button', { name: 'Options…' }).click()
    await page.getByRole('button', { name: 'Retirer l’option « Terminé »' }).click()
    const confirmation = page.locator('.confirmation')
    await expect(confirmation).toContainText('1 ligne l’a')
    await confirmation.getByRole('button', { name: 'Option de remplacement' }).click()
    await page.getByRole('option', { name: 'En cours' }).click()
    await confirmation.getByRole('button', { name: 'Retirer' }).click()
    await expect.poll(() => espace.lire('projets/audit-securite--paudi004.md')).toContain('statut: En cours\n')
    // Les lignes sont écrites d'abord, le schéma ensuite.
    await expect.poll(() => espace.lire('projets/_schema.yaml')).not.toContain('label: Terminé')
  })

  test('renommer une option : lignes, filtres et kanban suivent, une formule qui la cite est signalée', async ({ espace, page }) => {
    await espace.base('Projets')
    await menuColonne(page, 'Statut')
    await page.getByRole('button', { name: 'Options…' }).click()
    await page.getByRole('button', { name: 'Renommer l’option « Terminé »' }).click()
    const fenetre = page.locator('.confirmation')
    await expect(fenetre).toContainText('1 ligne sera réécrite')
    await expect(fenetre).toContainText('À corriger à la main : formule « Jours restants » de Projets')
    const nom = fenetre.getByLabel('Nouveau libellé')
    await nom.fill('En cours')
    await expect(fenetre).toContainText('Une option « En cours » existe déjà.')
    await expect(fenetre.getByRole('button', { name: 'Renommer' })).toBeDisabled()
    await nom.fill('Livré')
    await page.screenshot({ path: 'test-results/renommer-option.png' })
    await nom.press('Enter')
    await expect.poll(() => espace.lire('projets/audit-securite--paudi004.md')).toContain('statut: Livré\n')
    await expect(espace.rangee('Audit sécurité')).toContainText('Livré')
    expect(await espace.lire('projets/_schema.yaml')).toContain('label: Livré')
  })

  test('« Inclure l’heure » sur une date : saisie à la minute, l’option retirée ne perd aucune heure', async ({ espace, page }) => {
    await espace.base('Projets')
    await menuColonne(page, 'Revue client')
    await page.getByRole('switch', { name: 'Inclure l’heure' }).check()
    await expect.poll(() => espace.lire('projets/_schema.yaml')).toMatch(/cle: revue, nom: Revue client, type: date, heure: true/)
    await page.keyboard.press('Escape')
    // Un jour seul vaut minuit ; le fichier n'est pas réécrit pour autant.
    const cellule = espace.rangee('Site vitrine').locator('.cellule', { hasText: '25/09/2026' })
    await expect(cellule).toHaveText('25/09/2026 00:00')
    await cellule.click()
    const champ = page.locator('input.editeur[type="datetime-local"]')
    await expect(champ).toHaveValue('2026-09-25T00:00')
    await champ.fill('2026-09-25T14:30')
    await champ.press('Enter')
    await expect.poll(() => espace.lire('projets/site-vitrine--psite001.md')).toContain('revue: 2026-09-25T14:30\n')
    await menuColonne(page, 'Revue client')
    await page.getByRole('switch', { name: 'Inclure l’heure' }).uncheck()
    await expect.poll(() => espace.lire('projets/_schema.yaml')).not.toContain('heure: true')
    await page.keyboard.press('Escape')
    await expect(espace.rangee('Site vitrine').locator('.cellule', { hasText: '25/09/2026' })).toHaveText('25/09/2026 14:30')
  })

  test('colonne « Créé le » : en lecture seule, vide pour les lignes d’avant, une ligne créée y montre sa date', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.cellule-entete.ajout').click()
    await page.locator('.flottant .option', { hasText: 'Créé le' }).click()
    await expect(entetes(page).filter({ hasText: 'Créé le' })).toHaveCount(1)
    await expect.poll(() => espace.lire('projets/_schema.yaml')).toContain('type: created')
    const datees = page.locator('.rangee .cellule.calculee').filter({ hasText: /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/ })
    await expect(datees).toHaveCount(0)
    await page.getByRole('button', { name: 'Nouvelle ligne' }).first().click()
    await page.keyboard.type('Refonte')
    await page.keyboard.press('Enter') // ouvre aussi une ligne suivante, datée elle aussi
    await expect(datees).not.toHaveCount(0)
  })
})

test('supprimer une base : portée montrée, relations converties en texte, dossier effacé', async ({ espace, page }) => {
  await espace.base('Clients')
  // Le bouton ⋯ (au survol) ouvre le même menu que le clic droit.
  await page.locator('.entree-base', { hasText: 'Clients' }).hover()
  await page.getByRole('button', { name: 'Options de la base Clients' }).click()
  await page.getByRole('button', { name: 'Supprimer la base…' }).click()
  const confirmation = page.locator('.confirmation')
  await expect(confirmation).toContainText('ses 3 lignes')
  await expect(confirmation).toContainText('Projets › Client')
  await expect(confirmation).toContainText('Un bloc de dashboard')
  await confirmation.getByRole('button', { name: 'Supprimer la base' }).click()

  await expect(page.locator('.entree-base', { hasText: 'Clients' })).toHaveCount(0)
  await expect(page.locator('h1')).not.toHaveText('Clients')
  await expect.poll(() => espace.lister('')).not.toContain('clients')
  expect(await espace.lire('projets/site-vitrine--psite001.md')).toContain('client: Acme\n')
  expect(await espace.lire('_dashboards/pilotage.yaml')).not.toContain('base: clients')
})

test('icône et couleur d’une base : choisies dans son menu, écrites dans son schéma, montrées dans la barre latérale et en tête', async ({ espace, page }) => {
  await espace.base('Projets')
  const entree = page.locator('.entree-base', { hasText: 'Projets' })
  await entree.click({ button: 'right' })
  await page.getByRole('button', { name: 'Icône et couleur…' }).click()
  const choix = page.getByRole('dialog', { name: 'Icône et couleur de Projets' })
  await choix.getByRole('button', { name: 'rose' }).click()
  await choix.getByRole('button', { name: 'rocket' }).click()
  await expect(choix.getByRole('button', { name: 'rocket' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => espace.lire('projets/_schema.yaml')).toContain('nom: Projets\nicone: rocket\ncouleur: rose\n')
  await expect(entree.locator('.pastille-base svg')).toHaveCount(1)
  await expect(entree.locator('.pastille-base')).toHaveCSS('background-color', 'rgb(245, 224, 233)')
  await expect(page.locator('h1 .pastille-base svg')).toHaveCount(1)

  // L'initiale et le gris : les clés quittent le fichier, le nom reste le texte de l'entrée.
  await choix.getByRole('button', { name: 'Initiale' }).click()
  await choix.getByRole('button', { name: 'gris' }).click()
  await expect.poll(() => espace.lire('projets/_schema.yaml')).not.toMatch(/icone|couleur: rose/)
  await page.keyboard.press('Escape')
  await expect(entree.locator('.pastille-base')).toHaveAttribute('data-initiale', 'P')
  await expect(page.locator('h1')).toHaveText('Projets')
})

test('dupliquer une base : copie placée après l’original, lignes et relations reprises', async ({ espace, page }) => {
  await espace.base('Clients')
  await page.locator('.entree-base', { hasText: 'Clients' }).click({ button: 'right' })
  await page.getByRole('button', { name: 'Dupliquer' }).click()
  await expect(page.locator('h1')).toHaveText('Clients (copie)')
  await expect(page.locator('.entree-base').nth(2)).toHaveText('Clients (copie)')
  await expect.poll(() => espace.lire('_espace.yaml')).toContain('bases: [ clients, clients-copie, projets, taches ]')
  expect(await espace.lire('clients-copie/_schema.yaml')).toContain('nom: Clients (copie)')
  expect(await espace.lire('projets/_schema.yaml')).toContain('cle: clients_copie')
  // Les rollups de la copie suivent les liens repris : mêmes valeurs que l'original.
  await expect(page.locator('.carte', { hasText: 'Acme' })).toContainText('24')
})

test.describe('filtres et tris', () => {
  test('filtre rapide « parmi » : lignes filtrées, pastille active, valeur enregistrée dans la vue', async ({ espace, page }) => {
    await espace.base('Projets')
    await expect(titres(page)).toHaveCount(4)
    await page.locator('.pilule', { hasText: 'Statut' }).click()
    await page.locator('.choix-parmi label', { hasText: 'En cours' }).locator('input').check()
    await page.keyboard.press('Escape')
    await expect(titres(page)).toHaveText(['Boutique en ligne', 'Site vitrine'])
    await expect(page.locator('.pilule.active')).toContainText('Statut')
    await expect.poll(() => espace.lire('projets/_vues/tableau.yaml')).toContain('En cours')
  })

  test('filtre « Titre contient » depuis Filtrer', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Filtrer' }).click()
    await page.getByRole('button', { name: 'Ajouter un filtre' }).click()
    const ligne = page.locator('.flottant .ligne-filtre').first()
    await expect(ligne.getByRole('button', { name: 'Colonne du filtre' })).toHaveText('Titre')
    await choisir(ligne.getByRole('button', { name: 'Opérateur' }), 'contient')
    await ligne.locator('input').fill('site')
    await ligne.locator('input').press('Enter')
    await page.keyboard.press('Escape')
    await expect(titres(page)).toHaveText(['Site vitrine'])
    await expect(page.getByRole('button', { name: '1 filtre' })).toBeVisible()
  })

  test('plusieurs statuts en une ligne de filtre : « parmi » par défaut, « pas parmi » pour exclure', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Filtrer' }).click()
    await page.getByRole('button', { name: 'Ajouter un filtre' }).click()
    const ligne = page.locator('.flottant .ligne-filtre').first()
    await choisir(ligne.getByRole('button', { name: 'Colonne du filtre' }), 'Statut')
    await expect(ligne.getByRole('button', { name: 'Opérateur' })).toHaveText('parmi')
    await ligne.getByRole('checkbox', { name: 'En cours' }).check()
    await ligne.getByRole('checkbox', { name: 'À faire' }).check()
    await expect(titres(page)).toHaveText(['Boutique en ligne', 'Site vitrine', 'Application mobile'])
    await choisir(ligne.getByRole('button', { name: 'Opérateur' }), 'pas parmi')
    await ligne.getByRole('checkbox', { name: 'Terminé' }).check()
    await page.keyboard.press('Escape')
    await expect(titres(page)).toHaveText(['Boutique en ligne', 'Site vitrine', 'Application mobile'])
    await expect.poll(() => espace.lire('projets/_vues/tableau.yaml')).toContain('{ colonne: statut, operateur: pas_parmi, valeur: [ Terminé ] }')
  })

  test('groupes « OU » posés dans le fichier : appliqués, montrés dans Filtrer, retirables', async ({ espace, page }) => {
    await espace.remplacer('projets/_vues/tableau.yaml', 'filtres_rapides:', 'filtres_ou:\n  - - { colonne: titre, operateur: contient, valeur: site }\n  - - { colonne: titre, operateur: contient, valeur: mobile }\nfiltres_rapides:')
    await espace.retourSurOnglet()
    await espace.base('Projets')
    await expect(titres(page)).toHaveText(['Site vitrine', 'Application mobile'])
    await page.getByRole('button', { name: '2 filtres' }).click()
    const groupes = page.locator('.flottant .groupes-ou')
    await expect(groupes).toContainText('Et au moins un de ces groupes')
    await expect(groupes.locator('.ligne-filtre')).toHaveText(['SoitTitre contient site', 'OuTitre contient mobile'])
    await groupes.getByRole('button', { name: 'Retirer ces groupes' }).click()
    await page.keyboard.press('Escape')
    await expect(titres(page)).toHaveCount(4)
    await expect.poll(() => espace.lire('projets/_vues/tableau.yaml')).not.toContain('filtres_ou')
  })

  test('liste de choix : flèches et Entrée, recherche au-delà de huit entrées, Échap ne ferme que la liste', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.getByRole('button', { name: 'Filtrer' }).click()
    await page.getByRole('button', { name: 'Ajouter un filtre' }).click()
    const ligne = page.locator('.flottant .ligne-filtre').first()

    // Opérateur au clavier : la liste s'ouvre sur la valeur choisie, ↓ puis Entrée prend la suivante.
    const operateur = ligne.getByRole('button', { name: 'Opérateur' })
    await operateur.click()
    await expect(page.getByRole('option', { name: 'est', exact: true })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(operateur).toHaveText("n'est pas")
    await expect(page.getByRole('listbox')).toHaveCount(0)

    // Plus de huit colonnes : une recherche filtre la liste.
    await ligne.getByRole('button', { name: 'Colonne du filtre' }).click()
    await page.getByRole('textbox', { name: 'Rechercher' }).fill('éch')
    await expect(page.getByRole('option')).toHaveText(['Échéance'])
    await page.keyboard.press('Enter')
    await expect(ligne.getByRole('button', { name: 'Colonne du filtre' })).toHaveText('Échéance')

    // Échap ferme la liste ouverte, puis le panneau.
    await ligne.getByRole('button', { name: 'Opérateur' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await expect(ligne).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.flottant')).toHaveCount(0)
    await expect.poll(() => espace.lire('projets/_vues/tableau.yaml')).toContain('colonne: echeance')
  })

  test('tri décroissant sur l’échéance', async ({ espace, page }) => {
    await espace.base('Projets')
    await expect(titres(page)).toHaveText(['Audit sécurité', 'Boutique en ligne', 'Site vitrine', 'Application mobile'])
    await page.getByRole('button', { name: 'Tri : Échéance' }).click()
    await choisir(page.locator('.flottant .ligne-filtre').getByRole('button', { name: 'Sens du tri' }), 'décroissant')
    await page.keyboard.press('Escape')
    await expect(titres(page)).toHaveText(['Application mobile', 'Site vitrine', 'Boutique en ligne', 'Audit sécurité'])
    await expect.poll(() => espace.lire('projets/_vues/tableau.yaml')).toContain('desc')
  })
})

test.describe('formules', () => {
  test('nouvelle colonne formule : valeur calculée, expression stockée avec les clés', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.cellule-entete.ajout').click()
    await page.getByPlaceholder('Nom de la colonne').fill('Budget k€')
    await page.locator('.flottant .option', { hasText: 'Formule' }).click()
    await page.locator('.zone-formule').fill('prop("Budget") / 1000')
    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(entetes(page).filter({ hasText: 'Budget k€' })).toHaveCount(1)
    const index = await entetes(page).evaluateAll((els) => els.findIndex((e) => e.textContent?.trim() === 'Budget k€'))
    await expect(page.locator('.rangee', { hasText: 'Site vitrine' }).locator('.case').nth(index)).toHaveText('8')
    await expect.poll(() => espace.lire('projets/_schema.yaml')).toContain('prop("budget") / 1000')
  })

  test('une formule invalide est refusée avec une erreur en français', async ({ espace, page }) => {
    await espace.base('Projets')
    await page.locator('.cellule-entete.ajout').click()
    await page.locator('.flottant .option', { hasText: 'Formule' }).click()
    await page.locator('.zone-formule').fill('prop("Inconnue") + 1')
    await expect(page.locator('.erreur-formule')).toContainText('Inconnue')
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  })
})
