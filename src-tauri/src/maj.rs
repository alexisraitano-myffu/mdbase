//! Nouvelles versions (spec §17) : demande à GitHub le numéro de la dernière
//! release, puis la télécharge, vérifie sa signature et l'installe à la demande.
//! La page décide quand chercher ; rien ne part d'ici sans elle.

use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Événement envoyé à la page pendant le téléchargement : pourcentage reçu.
const PROGRES: &str = "maj-progres";

/// Version téléchargée et vérifiée, en attente d'installation.
#[derive(Default)]
pub struct Prete(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(Serialize)]
pub struct Annonce {
    version: String,
    /// Faux pour la version portable ou une app lancée depuis son image disque : à télécharger à la main.
    installable: bool,
}

/// Vrai si l'app est installée à un endroit où elle peut être remplacée.
fn remplacable(executable: &Path) -> bool {
    if cfg!(windows) {
        // L'installeur pose son désinstalleur à côté de l'app ; la version portable n'en a pas.
        executable.parent().is_some_and(|d| d.join("uninstall.exe").is_file())
    } else {
        // Depuis le dmg, ou déplacée par macOS dans un dossier en lecture seule.
        let chemin = executable.to_string_lossy();
        !chemin.starts_with("/Volumes/") && !chemin.contains("/AppTranslocation/")
    }
}

/// Sans clé publique, aucune signature ne se vérifie : l'app annonce sans installer.
fn cle_publique(app: &AppHandle) -> bool {
    app.config().plugins.0.get("updater").and_then(|u| u["pubkey"].as_str()).is_some_and(|c| !c.is_empty())
}

async fn derniere(app: &AppHandle) -> Result<Option<Update>, String> {
    let chercheur = app.updater_builder().timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
    chercheur.check().await.map_err(|e| e.to_string())
}

/// La dernière version si elle est plus récente que celle-ci, sinon `None`.
pub async fn chercher(app: &AppHandle) -> Result<Option<Annonce>, String> {
    let installable = cle_publique(app) && std::env::current_exe().is_ok_and(|e| remplacable(&e));
    Ok(derniere(app).await?.map(|u| Annonce { version: u.version, installable }))
}

/// Télécharge la dernière version et vérifie sa signature, sans rien installer.
pub async fn telecharger(app: &AppHandle, prete: &Prete) -> Result<(), String> {
    let mut maj = derniere(app).await?.ok_or("mdbase est déjà à jour")?;
    // Le délai de la recherche ne vaut pas pour le téléchargement, qui peut être long.
    maj.timeout = Some(Duration::from_secs(15 * 60));
    let (mut recu, mut dit) = (0u64, 0u64);
    let paquet = maj
        .download(
            |n, total| {
                recu += n as u64;
                let pct = total.filter(|t| *t > 0).map_or(0, |t| (recu * 100 / t).min(100));
                if pct > dit {
                    dit = pct;
                    let _ = app.emit(PROGRES, pct);
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    *prete.0.lock().unwrap() = Some((maj, paquet));
    Ok(())
}

/// Installe la version téléchargée et relance l'app. Ne revient qu'en cas d'échec.
pub fn installer(app: &AppHandle, prete: &Prete) -> Result<(), String> {
    let (maj, paquet) = prete.0.lock().unwrap().take().ok_or("Aucune version téléchargée")?;
    maj.install(paquet).map_err(|e| e.to_string())?;
    // Sous Windows, l'installeur a déjà pris la main et relance l'app lui-même.
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn portable_ou_installee() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("mdbase.exe");
        assert!(!remplacable(&exe));
        std::fs::write(d.path().join("uninstall.exe"), "").unwrap();
        assert!(remplacable(&exe));
    }

    #[cfg(not(windows))]
    #[test]
    fn dans_applications_ou_depuis_le_dmg() {
        assert!(remplacable(Path::new("/Applications/mdbase.app/Contents/MacOS/mdbase")));
        assert!(!remplacable(Path::new("/Volumes/mdbase/mdbase.app/Contents/MacOS/mdbase")));
        assert!(!remplacable(Path::new("/private/var/folders/x/AppTranslocation/A/d/mdbase.app/Contents/MacOS/mdbase")));
    }
}
