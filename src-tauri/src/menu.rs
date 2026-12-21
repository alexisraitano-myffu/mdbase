//! Barre de menus de macOS en français. Mêmes entrées que le menu par défaut de
//! Tauri (anglais) : Édition garde Annuler, Couper, Copier, Coller, sans quoi
//! ⌘Z, ⌘X, ⌘C et ⌘V ne joueraient plus dans la page. Windows n'a pas de barre de
//! menus.

use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
use tauri::{AppHandle, Runtime};

pub fn francais<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let nom = app.package_info().name.clone();
    let config = app.config();
    let a_propos = AboutMetadata {
        name: Some(nom.clone()),
        version: Some(app.package_info().version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    let separateur = || PredefinedMenuItem::separator(app);

    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                &nom,
                true,
                &[
                    &PredefinedMenuItem::about(app, Some(&format!("À propos de {nom}")), Some(a_propos))?,
                    &separateur()?,
                    &PredefinedMenuItem::services(app, Some("Services"))?,
                    &separateur()?,
                    &PredefinedMenuItem::hide(app, Some(&format!("Masquer {nom}")))?,
                    &PredefinedMenuItem::hide_others(app, Some("Masquer les autres"))?,
                    &PredefinedMenuItem::show_all(app, Some("Tout afficher"))?,
                    &separateur()?,
                    &PredefinedMenuItem::quit(app, Some(&format!("Quitter {nom}")))?,
                ],
            )?,
            &Submenu::with_items(app, "Fichier", true, &[&PredefinedMenuItem::close_window(app, Some("Fermer la fenêtre"))?])?,
            &Submenu::with_items(
                app,
                "Édition",
                true,
                &[
                    &PredefinedMenuItem::undo(app, Some("Annuler"))?,
                    &PredefinedMenuItem::redo(app, Some("Rétablir"))?,
                    &separateur()?,
                    &PredefinedMenuItem::cut(app, Some("Couper"))?,
                    &PredefinedMenuItem::copy(app, Some("Copier"))?,
                    &PredefinedMenuItem::paste(app, Some("Coller"))?,
                    &PredefinedMenuItem::select_all(app, Some("Tout sélectionner"))?,
                ],
            )?,
            &Submenu::with_items(app, "Présentation", true, &[&PredefinedMenuItem::fullscreen(app, Some("Plein écran"))?])?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Fenêtre",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some("Placer dans le Dock"))?,
                    &PredefinedMenuItem::maximize(app, Some("Agrandir"))?,
                    &separateur()?,
                    &PredefinedMenuItem::close_window(app, Some("Fermer la fenêtre"))?,
                ],
            )?,
            &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Aide", true, &[])?,
        ],
    )
}
