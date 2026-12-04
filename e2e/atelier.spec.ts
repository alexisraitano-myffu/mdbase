import { test } from '@playwright/test'

// Atelier de design : l'inventaire des écrans principaux, pris sur la démo,
// pour comparer avant / après chaque lot. Hors de la suite normale :
//   ATELIER=1 ATELIER_DOSSIER=<dossier> npx playwright test atelier
// ATELIER_THEME=sombre : les mêmes écrans avec le système en thème sombre.
// Écrit <dossier>/<nn>-<écran>.png (par défaut docs/atelier/, ignoré par git).

test.skip(!process.env.ATELIER, 'seulement avec ATELIER=1')

test('inventaire des écrans', async ({ page }) => {
  test.setTimeout(120_000)
  const dossier = process.env.ATELIER_DOSSIER ?? new URL('../docs/atelier/', import.meta.url).pathname.replace(/%20/g, ' ')
  let n = 0
  const capture = async (nom: string) => {
    await page.waitForTimeout(350) // fin des animations d'ouverture
    await page.screenshot({ path: `${dossier}/${String(++n).padStart(2, '0')}-${nom}.png` })
  }
  await page.clock.setFixedTime(new Date('2026-09-24T10:00:00'))
  await page.setViewportSize({ width: 1440, height: 900 })
  if (process.env.ATELIER_THEME === 'sombre') await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('./')
  await capture('accueil')
  await page.getByRole('button', { name: /Essayer avec la démo|Reprendre la démo/ }).click()

  const base = (nom: string) => page.locator('.entree-base', { hasText: nom }).first().click()
  const vue = (nom: string) => page.locator('.onglets-vues, .onglets').getByText(nom, { exact: true }).first().click()

  await base('Projets')
  await page.locator('.rangee', { hasText: 'Site vitrine' }).waitFor()
  await capture('tableau-projets')

  const rangee = page.locator('.rangee', { hasText: 'Site vitrine' })
  await rangee.hover()
  await rangee.locator('.bouton-ouvrir').click()
  await page.locator('.editeur-corps .cm-content').waitFor()
  await capture('fiche-ligne')
  await page.keyboard.press('Escape')

  await vue('Par statut')
  await capture('kanban')
  await vue('Feuille de route')
  await capture('timeline-arbre')

  await base('Tâches')
  await vue('Calendrier')
  await capture('calendrier')
  await vue('Planning')
  await capture('timeline')

  await base('Clients')
  await capture('collection')

  await page.locator('.entree-base, .entree-dashboard, button', { hasText: 'Pilotage' }).first().click()
  await capture('dashboard')

  await page.keyboard.press('Control+k')
  await page.keyboard.type('site')
  await capture('recherche')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Magasin' }).click()
  await capture('magasin')
  await page.keyboard.press('Escape')

  await page.keyboard.press('?')
  await capture('raccourcis')
  await page.keyboard.press('Escape')
})
