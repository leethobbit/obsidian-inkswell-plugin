/** French UI strings — the `app` area (mirrors ../en/app.ts). */
import type { Catalog } from "../types";

export const app: Catalog = {
  // --- Plugin load -----------------------------------------------------------
  "app.hoverSource": "Éditeur Écrire d’Inkswell",
  "app.ribbon": "Projets Inkswell",
  "app.recovery.waiting": "Le fichier de données d’Inkswell n’est pas encore arrivé sur cet appareil (votre service de synchronisation est-il encore en train de le télécharger ?) : vous voyez donc vos paramètres et votre historique d’écriture tirés de la sauvegarde du {date}. En attendant le fichier, Inkswell garde sur cet appareil ce que vous y faites et l’ajoutera au fichier quand il arrivera, pour que cet appareil ne puisse pas écraser un historique plus récent venu d’un autre. S’il n’arrive jamais, utilisez plutôt la sauvegarde.",
  "app.recovery.waitingFresh": "Ce coffre contient déjà des livres ou des notes Inkswell, mais le fichier de paramètres d’Inkswell n’est pas encore arrivé sur cet appareil (votre service de synchronisation est-il encore en train de le télécharger ?). En attendant, vous voyez les paramètres par défaut ; Inkswell garde sur cet appareil ce que vous y faites et l’ajoutera au fichier quand il arrivera. Si vous n’avez pas utilisé Inkswell sur un autre appareil, partez de zéro.",
  "app.recovery.startFresh": "Partir de zéro",
  "app.recovery.startedFresh": "Inkswell démarre avec les paramètres par défaut et les enregistre.",
  "app.saveFailed": "Inkswell n’a pas pu enregistrer ses paramètres, vos idées ni votre historique d’écriture ({error}). Ils sont conservés tant qu’Obsidian reste ouvert, et Inkswell réessaie à chaque modification. Si le problème persiste, vérifiez qu’Obsidian peut écrire dans le dossier de configuration de ce coffre.",
  "app.recovery.useBackup": "Utiliser la sauvegarde",
  "app.recovery.usingBackup": "Inkswell utilise la sauvegarde du {date} et enregistre de nouveau.",
  "app.recovery.arrived": "Le fichier de données d’Inkswell est arrivé. Vos paramètres et votre historique d’écriture sont à jour.",
  "app.recoveredKept":
    "Inkswell n’a pas pu lire son fichier de données : vos paramètres et votre historique d’écriture ont été chargés depuis la sauvegarde du {date}. Les modifications faites après cette date peuvent manquer. Le fichier illisible a été conservé sous le nom {file}.",
  "app.categoryNotice":
    "Les objectifs d’Inkswell ne comptent désormais que les mots des projets. Choisissez ce qui compte (scènes, planification, codex) dans Paramètres → Inkswell.",

  // --- Commands --------------------------------------------------------------
  "app.command.openProjects": "Ouvrir les projets",
  "app.command.newProject": "Nouveau projet",
  "app.command.renameProject": "Renommer le projet",
  "app.command.archiveProject": "Archiver le projet actuel",
  "app.command.unarchiveProject": "Désarchiver le projet actuel",
  "app.command.setUpChallenge": "Configurer un défi d’écriture",
  "app.command.exportStoryBible": "Exporter la bible de l’histoire",
  "app.command.newScene": "Nouvelle scène",
  "app.command.sortByChapter": "Trier les scènes par numéro de chapitre",
  "app.command.openBeats": "Ouvrir la grille des temps forts (Planifier)",
  "app.command.openBoard": "Ouvrir le tableau (Planifier)",
  "app.command.openPlotGrid": "Ouvrir la grille d’intrigue (Planifier)",
  "app.command.openCodex": "Ouvrir le codex",
  "app.command.openWrite": "Ouvrir Écrire",
  "app.command.openStats": "Ouvrir les statistiques d’écriture (Suivi)",
  "app.command.openCompile": "Ouvrir la compilation (Publier)",
  "app.command.compileActive": "Compiler le projet actif",
  "app.command.searchScenes": "Rechercher dans les scènes",
  "app.command.insertTodo": "Insérer un marqueur de tâche…",
  "app.command.toggleBold": "Activer/désactiver le gras (éditeur Écrire)",
  "app.command.toggleItalic": "Activer/désactiver l’italique (éditeur Écrire)",
  "app.command.toggleStrikethrough": "Activer/désactiver le barré (éditeur Écrire)",
  "app.command.splitScene": "Scinder la scène au curseur (éditeur Écrire)",
  "app.command.takeSnapshot": "Prendre un instantané de la scène actuelle",
  "app.command.toggleStream": "Activer/désactiver le fil des scènes (Écrire)",
  "app.command.jumpToChapter": "Aller au chapitre… (fil des scènes)",
  "app.command.nextChapter": "Chapitre suivant (fil des scènes)",
  "app.command.previousChapter": "Chapitre précédent (fil des scènes)",
  "app.command.moveSelection": "Déplacer la sélection vers une nouvelle scène (éditeur Écrire)",
  "app.command.quickCodex": "Créer une fiche du codex depuis la sélection (éditeur Écrire)",
  "app.command.openLink": "Ouvrir le lien au curseur (éditeur Écrire)",
  "app.command.toggleTypewriter": "Activer/désactiver le mode machine à écrire (éditeur Écrire)",
  "app.typewriterOn": "Mode machine à écrire activé",
  "app.typewriterOff": "Mode machine à écrire désactivé",
  "app.command.startSprint": "Lancer un sprint d’écriture",
  "app.command.endSprint": "Terminer le sprint en cours maintenant",
  "app.command.cancelSprint": "Annuler le sprint en cours",
  "app.command.setWordTarget": "Définir l’objectif de mots du projet actif",
  "app.command.setSceneTargets": "Définir l’objectif de mots de chaque scène du projet actif",
  "app.command.logRevision": "Consigner une décision de révision",
  "app.notInProject": "Le fichier actif ne fait partie d’aucun projet Inkswell.",
  "app.command.openRevisions": "Ouvrir le journal de révision",
  "app.command.openAnalysis": "Ouvrir l’analyse (Réviser)",
  "app.command.openHelp": "Ouvrir l’aide",
  "app.command.openCustomize": "Ouvrir Personnaliser",
  "app.command.restoreSettings": "Restaurer les paramètres depuis une sauvegarde",
  "app.command.manageFeatures": "Gérer les fonctionnalités",
  "app.command.quickCapture": "Noter une idée en vitesse",

  // --- Settings backups ------------------------------------------------------
  "app.noBackups": "Inkswell n’a encore aucune sauvegarde. Une sauvegarde est créée chaque jour où vous ouvrez Obsidian.",
  "app.settingsRestored":
    "Paramètres restaurés depuis la sauvegarde du {date}. Votre historique d’écriture et vos idées n’ont pas été modifiés.",

  // --- Ideas inbox -----------------------------------------------------------
  "app.capture.title": "Capture rapide",
  "app.capture.cta": "Capturer",
  "app.idea.saveFailed": "Impossible d’enregistrer l’idée sous forme de note.",
  "app.idea.saved": "Enregistrée dans {path}",

  // --- Compile, archive, project lookup --------------------------------------
  "app.compile.noProject": "Aucun projet actif à compiler. Ouvrez d’abord un projet dans Inkswell.",
  "app.archive.archived": "« {title} » archivé. Vous le trouverez sous Archivés, dans Accueil.",
  "app.archive.restored": "« {title} » est de retour dans Accueil.",
  "app.archive.seriesArchived": "Série « {name} » archivée. Vous la trouverez sous Archivés, dans Accueil.",
  "app.archive.seriesRestored": "La série « {name} » est de retour dans Accueil.",
  "app.noProject": "Aucun projet Inkswell trouvé. Créez-en un avec la commande Nouveau projet.",
};
