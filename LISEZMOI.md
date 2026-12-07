# Forge - application de suivi de musculation

Web app installable (PWA) pour iPhone. Elle s'ouvre en plein écran depuis l'écran d'accueil, fonctionne sans réseau et enregistre tout dans une base de données locale (IndexedDB) qui reste après fermeture de l'app et redémarrage du téléphone.

## Pourquoi une PWA plutôt qu'une app native ?

- Pas besoin de compte développeur Apple (99 €/an). Une app SwiftUI installée avec un compte gratuit expire tous les 7 jours.
- Installation en 1 minute depuis Safari, mises à jour automatiques.
- Les données d'une app ajoutée à l'écran d'accueil ne sont pas effacées automatiquement par iOS.

## Installer sur l'iPhone (GitHub Pages, gratuit)

1. Crée un dépôt public sur github.com (ex. `forge`).
2. Glisse **le contenu** du dossier `forge` (index.html, css, js, icons, sw.js, manifest.webmanifest) dans le dépôt, puis « Commit changes ».
3. Dans le dépôt : Settings > Pages > Source : « Deploy from a branch », branche `main`, dossier `/ (root)` > Save.
4. Après 1 à 2 minutes, l'adresse `https://ton-pseudo.github.io/forge/` est active.
5. Sur l'iPhone, ouvre cette adresse **dans Safari**, touche le bouton Partager, puis « Sur l'écran d'accueil ».
6. Utilise toujours l'icône Forge de l'écran d'accueil : ses données sont séparées de celles de Safari.

## Tester sur le Mac

Dans le Terminal, depuis le dossier `forge` :

```
python3 -m http.server 8000
```

Puis ouvre http://localhost:8000 dans Chrome ou Safari (mode responsive pour simuler un iPhone).
Ouvrir index.html par double-clic ne fonctionne pas : les modules JavaScript ont besoin d'un serveur.

## Architecture

| Fichier | Rôle |
| --- | --- |
| `js/db.js` | Accès bas niveau à IndexedDB (4 tables : exercises, programs, sessions, kv) |
| `js/store.js` | Données en mémoire + écriture à chaque changement, export/import |
| `js/seed.js` | Les 3 programmes créés au premier lancement (aucune fausse performance) |
| `js/stats.js` | Volumes, dernière performance, records, fréquence |
| `js/charts.js` | Graphiques SVG interactifs faits maison (pas de librairie, marche hors ligne) |
| `js/app.js` | Écrans, navigation, saisie |
| `sw.js` | Service worker : met l'app en cache pour l'ouvrir sans réseau |

Règles de données :

- Chaque séance est un enregistrement séparé, avec sa date. Rien n'est écrasé.
- Une séance copie le programme au moment où elle commence : modifier le programme ne change pas l'historique.
- Une séance en cours est sauvegardée à chaque saisie : si l'app est fermée, tu la retrouves.
- Chaque enregistrement a un identifiant unique, une date de modification et un identifiant d'appareil. Les suppressions sont « douces ». C'est la base d'une future synchronisation entre appareils (fusion par identifiant, la version la plus récente gagne : c'est déjà ce que fait la restauration d'une sauvegarde).

## Mettre à jour l'app

Modifie les fichiers, augmente `VERSION` dans `sw.js` (ex. `forge-v1.0.1`), puis envoie-les sur GitHub. L'iPhone récupère la nouvelle version au lancement suivant (parfois au deuxième).

## Sauvegarde

Profil > Exporter une sauvegarde : crée un fichier .json que tu peux mettre dans Fichiers / iCloud Drive. Pense à le faire de temps en temps. « Restaurer une sauvegarde » le réimporte sans rien écraser.

## Nutrition (version 1.1)

Onglet Nutrition : 4 repas par jour (petit-déjeuner, déjeuner, collation, dîner). Pour chaque aliment, tu cherches, tu choisis la quantité, et l'app calcule les calories, protéines, glucides et lipides.

- **Base intégrée** d'environ 110 aliments courants (valeurs moyennes pour 100 g, dans `js/foods.js`), disponible hors ligne.
- **Recherche en ligne** Open Food Facts : produits de marque, ou code-barres tapé en chiffres (réseau nécessaire).
- **Aliments perso** : valeurs de l'étiquette, avec une portion habituelle.
- **Objectifs** (bouton réglages de l'onglet) : poids de départ 63 kg, cible 70 kg, protéines 1,8 g/kg, glucides 5 g/kg, lipides 1 g/kg, tous modifiables. Calories = protéines × 4 + glucides × 4 + lipides × 9.
- **Poids** : pesées, courbe, tendance en kg par semaine et estimation du temps restant jusqu'à l'objectif.

Les repas sont enregistrés comme les séances : une entrée par aliment, avec ses valeurs copiées au moment de l'ajout. Ils sont inclus dans l'export de sauvegarde.

## Synchronisation iPhone et ordinateur (version 1.2)

Chaque appareil garde sa propre copie des données (l'app marche toujours hors ligne). Un serveur Supabase gratuit sert de point d'échange : à l'ouverture, quelques secondes après chaque modification, puis toutes les minutes, l'appareil envoie ses changements et récupère ceux des autres. En cas de modification du même élément sur deux appareils, la plus récente gagne.

### 1. Créer le serveur (une seule fois, environ 5 minutes)

1. Va sur supabase.com, crée un compte (tu peux utiliser ton compte GitHub), puis « New project ».
   Nom : `forge`. Mot de passe de la base : génère-le et garde-le de côté (l'app n'en a pas besoin). Région : une région en Europe.
2. Quand le projet est prêt, ouvre **SQL Editor**, crée une nouvelle requête, colle tout le contenu du fichier `supabase-setup.sql`, puis clique sur **Run**. Le message doit indiquer un succès.
3. Facultatif mais plus simple : dans **Authentication**, ouvre les réglages du fournisseur **Email** et désactive **Confirm email**. Sinon, il faudra cliquer sur le lien de confirmation reçu par mail après la création du compte.
4. Récupère deux valeurs avec le bouton **Connect** du projet (ou dans **Settings > API Keys**) :
   - l'adresse du projet, du type `https://abcdefgh.supabase.co` ;
   - la clé publique, qui commence par `sb_publishable_` (une ancienne clé « anon » marche aussi).
   N'utilise jamais la clé secrète (`sb_secret_` ou `service_role`).

### 2. Brancher l'app

- **Le plus simple** : colle ces deux valeurs dans `js/config.js` avant d'envoyer les fichiers sur GitHub. Tous tes appareils les auront automatiquement. La clé publique est faite pour être visible : ce sont les règles du script SQL qui protègent tes données (chaque compte ne voit que les siennes).
- **Sinon** : saisis-les dans l'app, dans Profil > Synchronisation, sur chaque appareil.

### 3. Se connecter

1. Sur l'iPhone (l'appareil qui a déjà tes données) : Profil > Synchronisation > saisis un e-mail et un mot de passe > **Créer le compte**. Tout est envoyé sur le serveur.
2. Sur l'ordinateur : ouvre la même adresse GitHub Pages, Profil > Synchronisation > même e-mail et mot de passe > **Se connecter**. L'ordinateur récupère tout.
3. Si un appareil contient déjà ses propres données au moment de la connexion, l'app te demande : **Fusionner** (tout garder) ou **Remplacer cet appareil par le compte**.

### Bon à savoir

- Si tu avais installé la toute première version avant la 1.2, tes programmes de départ ont des identifiants différents de ceux d'une installation neuve. Si tu vois PUSH, PULL ou LEG DAY en double après une fusion, supprime simplement les doublons sans historique dans Profil > Mes programmes.
- Sur l'offre gratuite, Supabase peut mettre en pause un projet inutilisé pendant longtemps. Tes données restent alors sur tes appareils, et le projet se relance depuis le tableau de bord de Supabase.
- L'export de sauvegarde (Profil > Exporter) reste utile en plus de la synchronisation.

## Nutrition : scanner, favoris, ajout rapide, saisie par phrase, rappels (version 1.4)

Dans l'écran d'ajout d'un repas, trois boutons :

- **Scanner** : vise le code-barres d'un produit. L'app lit le code avec la caméra (décodeur intégré dans `barcode.js`, ou celui du navigateur s'il en a un), cherche le produit sur Open Food Facts et propose « 1 portion », « Le paquet » ou un poids libre. Produit inconnu : tu le crées avec l'étiquette, et il est reconnu aux scans suivants. En secours : « Prendre une photo » ou « Taper le code ».
- **Écrire** : tape ton repas en une phrase (« 200 g de riz, 150 g de poulet, 1 banane et 2 œufs »). L'app trouve les aliments et les quantités, tu vérifies, puis tu ajoutes tout d'un coup.
- **Rapide** : saisis directement des calories et des macros, sans chercher d'aliment.

**Repas favoris** : sous un repas qui contient au moins 2 aliments, bouton « Favori ». Il apparaît ensuite en haut de l'écran d'ajout et s'ajoute en une touche.

**Rappels** (Nutrition > réglages > Rappels, ou Profil) : une notification à l'heure choisie seulement si tu n'as rien noté pour le repas. Il faut que la synchronisation soit connectée, l'app installée sur l'écran d'accueil (iPhone avec iOS 16.4 ou plus récent), et la partie serveur installée une fois dans Supabase (dossier `forge-supabase-prive`, à ne jamais mettre sur GitHub).
