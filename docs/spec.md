# Specification - @itrocks/sync

## 1. Objectif

Développer le package npm `@itrocks/sync`, permettant de synchroniser en temps réel les formulaires HTML ouverts simultanément dans plusieurs navigateurs.

L'expérience utilisateur doit se rapprocher de l'édition collaborative de Microsoft Excel 365 :

- Synchronisation des valeurs pendant la saisie.
- Visualisation des autres utilisateurs présents.
- Identification des champs modifiés par chaque utilisateur.
- Visualisation des champs dans lesquels les autres utilisateurs ont le focus.
- Synchronisation des ajouts, suppressions et réordonnancements des lignes et colonnes.
- Fonctionnement malgré les déconnexions et reconnexions réseau.
- Reconstruction et réconciliation des états à partir des transactions historisées.

Le package comprend une partie navigateur et une partie serveur WebSocket.

Il doit être **totalement indépendant des autres packages IT Rocks** et fonctionner dans n'importe quelle application web.

Son intégration doit nécessiter le minimum de code et aucune modification des composants ou formulaires existants.

## 2. Principes fondamentaux

### 2.1 Architecture

L'architecture doit respecter les principes suivants :

- **KISS** : privilégier systématiquement les solutions simples, lisibles et robustes.
- **Architecture hexagonale** : séparation claire des responsabilités et des dépendances techniques.
- **Responsabilité unique** : chaque fonctionnalité identifiable doit être isolée dans son propre fichier ou petit module.
- **Interchangeabilité** : les algorithmes complexes doivent pouvoir être remplacés par une autre implémentation sans réécrire le package.
- **Indépendance** : aucune dépendance au framework IT Rocks.
- **Intégration non intrusive** : ne pas nécessiter de modifications du HTML ou des contrôleurs existants.
- **Économie de ressources** : éviter les observations redondantes, les transmissions inutiles et les références DOM conservées inutilement.

Ne pas créer une interface, un port ou une abstraction pour chaque fonction : introduire des points d'extension seulement lorsqu'ils présentent un intérêt concret.

Les algorithmes particulièrement complexes peuvent être confiés à des sous-agents Codex spécialisés pendant l'implémentation.

Ces agents doivent privilégier une première solution simple et correcte, puis évaluer si une optimisation est réellement nécessaire.

Ne pas anticiper des fonctionnalités futures non demandées.

### 2.2 Source de vérité

Chaque client conserve un journal chronologique des transactions qui lui sont connues.

Chaque client est responsable du calcul et de l'application de l'état attendu dans son propre DOM.

Le serveur WebSocket :

- Reçoit les transactions.
- Les journalise.
- Les déduplique.
- Accuse réception.
- Les transmet aux autres clients concernés.
- Permet la récupération et la réconciliation des historiques après reconnexion.

Le serveur ne manipule jamais le DOM.

Il ne renvoie pas normalement une transaction à son client émetteur, mais peut lui communiquer les informations nécessaires à la réconciliation des journaux.

### 2.3 Chronologie

Chaque transaction possède :

- Un UUID unique.
- L'identité de son client émetteur.
- Un horodatage UTC corrigé par rapport à l'horloge du serveur.
- Son type.
- Les données nécessaires à son application.

La dernière transaction chronologique pertinente détermine l'état d'une valeur.

L'ordre de réception des transactions ne détermine jamais leur priorité.

En cas d'égalité des horodatages, employer un critère déterministe stable, par exemple l'UUID de transaction.

Les transactions anciennes restent utilisables pour reconstituer l'historique, mais ne doivent pas annuler des modifications chronologiquement plus récentes.

## 3. API publique

### 3.1 Initialisation minimale côté navigateur

```ts
import { sync } from '@itrocks/sync/client'

sync()
```

Sans configuration :

- Connexion automatique au WebSocket de l'application courante.
- Surveillance des formulaires HTML.
- Synchronisation des champs standards et éditables.
- Synchronisation des focus et de la présence.
- Journalisation des transactions.
- Détection des modifications dynamiques du DOM.
- Reconnexion automatique.
- Attribution automatique des couleurs aux utilisateurs.

L'URL WebSocket est déduite automatiquement du protocole et de l'hôte de la page.

Chemin par défaut :

`/@itrocks/sync`

Exemples :

- `https://example.com/films/123` → `wss://example.com/@itrocks/sync`
- `http://localhost:3000/films/123` → `ws://localhost:3000/@itrocks/sync`

### 3.2 Initialisation configurable

API cible indicative :

```ts
import { sync } from '@itrocks/sync/client'

sync({
  endpoint: 'wss://example.com/@itrocks/sync'
})
```

Toutes les options sont facultatives. Par défaut, Sync s'applique aux éléments `form` et détecte leurs collections.

Les signatures exactes des callbacks pourront être ajustées pendant l'implémentation si cela simplifie leur utilisation.

### 3.3 Configuration des collections

Chaque collection permet de définir :

- `selector` : sélecteur CSS du conteneur.
- `items` : sélecteur CSS des lignes ou éléments de collection.
- `key` : sélecteur permettant d'obtenir l'identifiant métier d'une ligne.
- `create` : fonction ou sélecteur de modèle pour créer une ligne.
- `naming` : fonction personnalisée de nommage des champs.

`create` et `naming` sont indépendants.

Les propriétés `create` et `naming` sont facultatives, et doivent disposer de comportements automatiques.

La valeur d'identification désignée par `key` peut notamment provenir de la valeur d'un champ ou du contenu d'un élément.

Les modalités de lecture doivent rester génériques.

## 4. Identification des sessions

### 4.1 Identification de la page

La page est identifiée par son URL, sans :

- Paramètres de requête (`?`).
- Fragment (`#`).

L'origine et le chemin sont conservés.

### 4.2 Identification des formulaires

Plusieurs formulaires peuvent exister sur une même URL.

Chaque formulaire possède une identité stable, construite automatiquement à partir des informations DOM disponibles :

1. Attribut `name`.
2. Attribut `id`.
3. Attribut `action`, normalisé.
4. Chemin DOM relatif si nécessaire.

Combiner les informations disponibles lorsqu'il faut départager plusieurs formulaires.

La clé logique de synchronisation correspond à :

`URL normalisée + identité du formulaire`

Les transactions de deux formulaires distincts ne doivent jamais être mélangées.

### 4.3 Cycle de vie

Sync observe automatiquement les formulaires correspondant au sélecteur configuré.

Lorsqu'un formulaire apparaît :

- Création de son état local.
- Initialisation de ses observateurs.
- Journalisation des modifications.
- Abonnement à sa session WebSocket.
- Récupération des transactions existantes.

Lorsqu'un formulaire disparaît du DOM :

- Arrêt de sa surveillance.
- Libération de son état et des références DOM.
- Abandon de son journal local de reconstruction.
- Désabonnement de sa session.

**Exception importante :** les transactions locales encore non acquittées doivent être conservées temporairement hors de l'état du formulaire, afin de poursuivre leur transmission.

Elles ne doivent pas être perdues immédiatement parce que leur formulaire a disparu.

La file de transmission peut rester en mémoire jusqu'à acquittement ou fermeture du contexte navigateur.

Si un utilisateur revient ultérieurement sur le formulaire, il s'agit d'une nouvelle participation, récupérant l'historique disponible sur le serveur.

Ce fonctionnement doit être compatible avec les applications SPA et les remplacements partiels du DOM, notamment via htmx et `hx-target`.

## 5. Synchronisation des champs

### 5.1 Éléments concernés

Prendre en charge dès la V1 :

- `input`
- `select`
- `textarea`
- Éléments `contenteditable`

Les différents types d'inputs doivent conserver leur sémantique.

Les contrôles personnalisés nécessitant des adaptateurs spécifiques ne font pas partie de cette V1.

### 5.2 Observation

Détecter automatiquement :

- Les modifications de valeur.
- Les champs ajoutés dynamiquement.
- Les champs supprimés.
- Les changements de focus.

Utiliser notamment `MutationObserver` pour les modifications structurelles du DOM et les événements adaptés pour les changements de valeurs.

Un champ ajouté dynamiquement commence immédiatement à être surveillé.

### 5.3 Transmission des modifications

Chaque modification locale pertinente est journalisée avec :

- L'identité du champ.
- Sa valeur.
- L'identité du client.
- L'UUID de transaction.
- L'horodatage corrigé au moment de la modification.

Le délai de regroupement `debounce` est exprimé en millisecondes et vaut `0` par défaut.

Règles :

1. Une modification déclenche le délai configuré. Si le délai vaut `0`, l'envoi peut commencer immédiatement.
2. Toute nouvelle modification du même champ pendant ce délai le réinitialise.
3. Si une transaction du même champ attend un accusé de réception, conserver la dernière modification en attente.
4. Transmettre la valeur disponible au moment de préparer l'envoi.

Les transmissions de champs distincts sont indépendantes.

La journalisation locale ne doit pas attendre la transmission réseau.

Le regroupement des envois ne doit pas faire perdre la connaissance des modifications nécessaires à la reconstruction de l'état.

### 5.4 Réception

Lorsqu'une transaction de valeur arrive :

- Vérifier son UUID pour éviter tout doublon.
- Identifier le champ concerné.
- Comparer son horodatage et son UUID avec ceux de la dernière écriture connue à cette adresse brute.
- Conserver la transaction gagnante au journal et supprimer l'écriture qu'elle remplace.
- Appliquer au DOM uniquement la valeur chronologiquement gagnante.

Aucune modification chronologiquement plus ancienne ne doit remplacer une valeur plus récente.

### 5.5 Saisie concurrente

Politique : **Last Write Wins**, selon les horodatages corrigés.

Aucun verrouillage de champ.

Aucun avertissement de conflit.

Aucune priorité particulière accordée au navigateur ayant le focus.

Une modification distante gagnante s'applique immédiatement, même pendant une saisie locale.

Faire au mieux pour conserver :

- La position du curseur.
- La sélection du texte.
- La fluidité de saisie.

Ne pas introduire d'algorithme de fusion de texte complexe.

Les modifications concurrentes peuvent entraîner la perte de caractères saisis par l'un des utilisateurs. C'est une limite acceptée.

Le `blur` ne déclenche aucun traitement particulier des valeurs.

### 5.6 Boucles de synchronisation

Les modifications du DOM provoquées par l'application d'une transaction distante ne doivent jamais être journalisées comme de nouvelles modifications locales.

Cela concerne :

- Valeurs.
- Créations de lignes.
- Suppressions.
- Changements d'ordre.
- Nommage.

Le mécanisme de suppression des échos doit être simple, fiable et centralisé.

## 6. Présence collaborative

### 6.1 Utilisateurs

Le serveur récupère l'identité de chaque utilisateur grâce à une fonction injectée par l'application hôte.

Cette fonction fournit au minimum :

- Un identifiant utilisateur stable.
- Son nom complet.

Sync calcule automatiquement les initiales.

Il attribue également une couleur à l'utilisateur à partir d'une palette prédéfinie.

Deux connexions appartenant au même utilisateur doivent conserver la même identité visuelle.

### 6.2 Auteur des modifications

Chaque champ modifié affiche en fond une couleur discrète correspondant à l'auteur de sa dernière modification.

Utiliser des couleurs peu saturées, compatibles avec la lisibilité et un design minimaliste.

L'identité de l'auteur provient de la transaction gagnante.

### 6.3 Focus distant

Les changements de focus sont transmis immédiatement.

Lorsqu'un autre utilisateur a le focus dans un champ :

- Afficher une bordure de sa couleur.
- Afficher une vignette avec ses initiales.
- Afficher son nom complet au survol de la vignette.

Ne pas afficher de vignette ni de bordure collaborative pour son propre focus.

### 6.4 Plusieurs utilisateurs dans un champ

Afficher une vignette pour chaque utilisateur distant présent.

Pour la bordure, alterner les couleurs des utilisateurs avec des tirets suffisamment longs pour les distinguer.

Prévoir un fonctionnement raisonnable jusqu'à environ cinq utilisateurs simultanément dans le même champ.

Ne pas complexifier excessivement les cas extrêmes.

### 6.5 Fin de présence

Supprimer les indications de focus lorsqu'un utilisateur :

- Quitte le champ.
- Quitte le formulaire.
- Se déconnecte.

Les indications de présence sont éphémères et distinctes des transactions de valeur.

## 7. Collections dynamiques

### 7.1 Principe

Une collection représente un ensemble d'éléments DOM ordonnés, par exemple :

- Lignes `tr` d'un `tbody`.
- Éléments `li` d'un `ul`.
- Éléments `li` d'un `ol`.

Sync doit observer les modifications structurelles de ces collections.

**On synchronise les changements constatés dans le DOM, pas les événements de clic ayant provoqué ces changements.**

Il n'y a pas de système général de rejeu des clics dans la V1.

Les changements structurels sont journalisés comme des transactions.

### 7.2 Identification des lignes

Pour une ligne possédant déjà un identifiant métier, utiliser la valeur obtenue par le sélecteur `key`.

Une ligne sans identifiant exploitable reçoit automatiquement un UUID généré par le client qui constate sa création.

L'identifiant doit être stable et indépendant :

- De l'indice de la ligne.
- De son ordre.
- De ses attributs HTML `name`.
- De ses éventuels renommages.

La transaction de création transmet cet UUID aux autres clients.

Chaque ligne conserve également l'identité de son créateur.

### 7.3 Création d'une ligne

Une transaction de création contient au minimum :

- Son UUID.
- Sa collection.
- L'identité de son créateur.
- L'identifiant de la ligne après laquelle elle est insérée, ou `null`.
- Son horodatage corrigé.

Une création ne doit jamais être exécutée deux fois pour la même identité.

La réception d'une insertion tardive peut nécessiter un repositionnement des lignes existantes.

Ne jamais reconstruire toute la collection lorsqu'un simple déplacement des éléments existants suffit.

### 7.4 Création automatique

L'option `create` est facultative.

Elle accepte :

- Un sélecteur CSS permettant de retrouver un modèle.
- Une callback de création.

Si `create` n'est pas fourni :

1. Chercher une ligne existante et l'utiliser comme modèle.
2. À défaut, chercher un `<template>` adjacent au conteneur ou à son parent pertinent, par exemple immédiatement après le `<table>` d'un `tbody`.
3. Si aucun modèle n'existe, ne pas inventer une structure.

La création automatique doit réinitialiser les valeurs de la nouvelle ligne avant son utilisation.

Elle doit également éviter de conserver des références DOM, identifiants HTML ou états qui désigneraient encore la ligne d'origine.

### 7.5 Callback de création

Si `create` est une callback :

- L'appeler pour créer la ligne.
- Si elle retourne un élément DOM, Sync peut l'insérer.
- Si elle retourne du HTML exploitable, Sync peut le convertir et l'insérer.
- Si elle retourne une autre valeur, considérer qu'elle s'est chargée de la création et de l'insertion.

Les modalités exactes de récupération de l'élément créé doivent être simples et fiables.

L'application ne doit pas être obligée de réécrire son mécanisme de création existant.

### 7.6 Nommage automatique des champs

L'option `naming` permet de remplacer l'algorithme automatique de nommage.

Elle est indépendante de `create`.

Quand Sync construit une nouvelle ligne, il doit garantir que les attributs des champs sont cohérents avec ceux des autres lignes.

Cela concerne notamment :

- `name`
- `id`
- `for`
- Références internes dépendant de ces identifiants.

Algorithme automatique attendu :

1. Examiner les noms des champs des lignes existantes.
2. Comparer les champs correspondants entre plusieurs lignes.
3. Repérer les segments numériques variables.
4. Comparer également les différents champs d'une même ligne.
5. Identifier les segments numériques communs correspondant probablement à l'indice de ligne.
6. Déterminer le plus grand indice existant.
7. Utiliser un nouvel indice supérieur à ce maximum.

Prendre en charge les conventions de numérotation utilisant notamment les points et les crochets.

Ne pas incrémenter aveuglément tous les nombres d'un nom.

Le template, lorsqu'il est utilisé, fournit une structure mais pas nécessairement les noms définitifs des champs.

Une callback `naming` personnalisée peut fournir l'algorithme utilisé par l'application hôte.

### 7.7 Nommages concurrents

Deux clients peuvent ajouter simultanément des lignes distinctes et leur attribuer initialement des indices HTML identiques.

Ces lignes restent distinctes grâce à leurs UUID.

Chaque créateur est responsable du nommage de ses propres lignes.

Les modifications de nommage nécessaires sont transmises aux autres clients.

Un client ne décide pas arbitrairement de renommer les lignes créées par un autre utilisateur.

Il peut néanmoins détecter et signaler, dans le protocole interne de résolution, les conflits nécessitant une correction.

Définir une règle déterministe de priorité entre créateurs pour éviter les renommages circulaires.

L'objectif est que les noms finissent par converger vers un état cohérent et unique lorsque les clients sont synchronisés.

Ne jamais utiliser les indices HTML comme identifiants de synchronisation des lignes.

### 7.8 Suppression

La suppression est identifiée par :

- L'identifiant métier de la ligne.
- Ou son UUID.

Une transaction `remove` désigne précisément la ligne concernée.

Une transaction plus ancienne ou tardive ne doit pas recréer une ligne déjà supprimée logiquement.

Les modifications ultérieures concernant une ligne supprimée restent sans effet sur cette ligne.

Gérer les transactions désordonnées sans appliquer plusieurs fois la même suppression.

### 7.9 Identité des champs dans les collections

Une transaction de champ situé dans une collection doit pouvoir identifier :

- La collection.
- La ligne concernée.
- Le champ relatif à cette ligne.

La recherche du champ ne doit pas dépendre exclusivement de son nom HTML complet, puisque ses indices peuvent différer entre clients.

## 8. Réordonnancement

### 8.1 Principe

Sync doit détecter les réordonnancements des lignes et colonnes.

Utiliser l'observation du DOM pour comparer l'ordre précédent et l'ordre obtenu.

Regrouper les mutations appartenant à une même opération afin de ne pas transmettre inutilement des états intermédiaires.

### 8.2 Ordre des lignes

Ne pas transmettre des déplacements individuels.

Transmettre **l'ordre complet souhaité des lignes** sous forme de liste d'identifiants.

Transaction indicative :

```ts
{
  type: 'order-rows',
  collection: 'actors',
  rows: ['id-12', 'uuid-a', 'id-27', 'uuid-b'],
  timestamp: 123456789
}
```

Lorsqu'un client reçoit cette transaction :

1. Comparer sa chronologie avec les autres ordres connus pour cette collection.
2. Ignorer son effet si un ordre plus récent existe.
3. Sinon, déterminer l'ordre logique attendu.
4. Comparer celui-ci à l'ordre DOM actuel.
5. Déplacer uniquement les éléments nécessaires.

Ne pas détruire ni recréer les éléments existants.

### 8.3 Ordre des colonnes

Appliquer le même principe aux colonnes.

Une transaction `order-columns` contient l'ordre complet souhaité des colonnes.

Identifier les colonnes à partir des informations disponibles dans leurs en-têtes, notamment leur texte.

Lorsque cela est nécessaire, utiliser une identification plus stable pour départager les en-têtes identiques.

Le réordonnancement doit maintenir la cohérence entre les cellules, les en-têtes et les éventuels éléments `col` ou `colgroup`.

### 8.4 Concurrence

Si plusieurs utilisateurs définissent simultanément des ordres différents :

- La transaction chronologiquement la plus récente l'emporte.
- Les transactions portent séparément sur les lignes et les colonnes de chaque collection.
- Un ordre ne doit pas provoquer la suppression d'éléments absents de sa liste parce qu'ils ont été créés entre-temps.
- Les insertions concurrentes doivent être intégrées dans l'ordre logique final.

Lorsqu'une transaction de réordonnancement arrive en retard, l'ajustement doit être déterministe.

La conception de l'algorithme exact d'ordonnancement des insertions et réordonnancements est à confier à un sous-agent spécialisé.

L'algorithme doit être testé avec des transactions arrivant dans des ordres différents.

## 9. Journalisation

### 9.1 Journaux locaux

Chaque formulaire surveillé possède un journal local de ses transactions.

Ce journal contient :

- Les transactions issues des modifications locales.
- Les transactions reçues des autres utilisateurs.
- Les actions structurelles.
- Les modifications de nommage.
- Les informations nécessaires au calcul de l'état logique.

Les transactions possèdent chacune leur UUID.

Le client doit pouvoir retrouver la transaction chronologiquement gagnante pour chaque propriété ou action concernée.

Le journal conserve une seule écriture confirmée par adresse brute de champ, identifiée par la collection,
la ligne et le champ. La file d'envoi conserve les écritures locales encore en attente d'acquittement.

### 9.2 Journal serveur

Pour chaque session de formulaire, le serveur conserve la dernière écriture par adresse brute de champ ainsi que
les autres types de transaction. Il acquitte les écritures dépassées et diffuse les écritures de champ retenues.

La session est identifiée par l'URL normalisée et l'identité du formulaire.

Le journal est conservé en mémoire.

Aucune base de données ni persistance serveur n'est demandée pour la V1.

Lorsque plus aucun client n'est connecté à une session, le serveur peut supprimer son journal et ses données de session.

Une reconnexion ultérieure doit permettre de reconstruire les informations à partir des journaux encore détenus par les clients.

### 9.3 Accusés de réception

Le serveur accuse réception des transactions.

Une transaction reste non acquittée tant que son acquittement n'a pas été reçu.

Si l'accusé est perdu, le client peut retransmettre la même transaction.

Le serveur utilise son UUID pour éviter les doublons.

Une transaction déjà connue doit pouvoir être acquittée sans être enregistrée ou diffusée une deuxième fois.

### 9.4 Reconnexion

Une coupure WebSocket ne détruit pas les journaux locaux tant que les formulaires sont toujours présents.

Le client tente automatiquement de se reconnecter.

À la reconnexion :

1. Le client et le serveur identifient la session concernée.
2. Ils déterminent les transactions déjà connues et celles qui manquent.
3. Le serveur indique au client ce qu'il doit retransmettre.
4. Le client retransmet les transactions nécessaires.
5. Le serveur transmet les transactions manquantes au client.
6. Les transactions sont dédupliquées.
7. Le client recalcule son état logique et ajuste son DOM si nécessaire.

Si le serveur a perdu son journal, le client doit pouvoir lui retransmettre l'historique nécessaire.

Privilégier un protocole de reprise simple, idempotent et testable.

### 9.5 Initialisation d'un nouvel arrivant

Un nouveau client :

1. Charge normalement son formulaire depuis l'application.
2. Initialise son propre état local.
3. S'abonne à la session correspondante.
4. Récupère les transactions conservées sur le serveur.
5. Réconcilie les identités de lignes déjà présentes dans son DOM avec celles issues de l'historique.
6. Applique les modifications pertinentes qui ne sont pas déjà représentées dans son formulaire.

Ne pas créer de doublons de lignes déjà présentes dans le formulaire initial.

Les transactions peuvent arriver par lots.

Les informations de reprise et les états de synchronisation doivent permettre de gérer ces lots correctement.

## 10. Synchronisation des horloges

Les horloges des navigateurs peuvent être décalées.

Sync doit mesurer le décalage entre l'horloge du client et celle du serveur.

Utiliser un mécanisme léger inspiré de NTP :

- Plusieurs échanges de synchronisation à la connexion.
- Estimation du décalage à partir des instants d'émission et de réception.
- Préférence pour les mesures ayant la latence la plus faible.
- Possibilité de recalibrage pendant une longue session.

Les transactions doivent être horodatées au moment de la modification effective, et non au moment de leur transmission réseau.

Tous les horodatages utilisés pour l'ordonnancement doivent être des instants UTC absolus, indépendants des fuseaux horaires.

Le fuseau horaire local ne concerne que l'affichage éventuel.

Accepter que l'estimation des horloges comporte une incertitude.

Pour les égalités ou situations indécidables, utiliser un départage déterministe.

## 11. Réconciliation des identités

### 11.1 Objectif

Un formulaire peut avoir été enregistré par un utilisateur, puis rechargé par un autre.

Une même ligne peut alors posséder :

- Un UUID de synchronisation chez un utilisateur déjà présent.
- Un identifiant métier chez un nouvel arrivant.

Sync doit détecter automatiquement ces correspondances **sans dépendre du mécanisme d'enregistrement de l'application**.

### 11.2 Principe

Chaque client conserve les divergences d'identité encore non résolues.

Pour une ligne distante dont il ne connaît pas la correspondance locale, il conserve :

- Son identité distante.
- Sa collection.
- Les dernières valeurs connues de ses champs.
- Les informations chronologiques nécessaires pour déterminer les valeurs gagnantes.

Ce stockage constitue un état courant de comparaison, pas un deuxième DOM.

### 11.3 Actualisation des valeurs distantes

Lorsqu'une transaction concerne une identité distante non reconnue localement :

- Ne pas appliquer cette transaction à une ligne arbitraire du DOM.
- Mettre à jour l'état courant associé à cette identité distante.
- Conserver les valeurs chronologiquement gagnantes.
- Rechercher une éventuelle correspondance avec les lignes locales non réconciliées.

Le stockage des valeurs doit continuer à évoluer au fur et à mesure des transactions reçues.

Il ne doit pas être figé sur les valeurs du premier inventaire.

### 11.4 Comparaison

Comparer les lignes d'une même collection.

Deux lignes sont considérées comme correspondantes si toutes leurs valeurs comparables sont identiques.

**Pour la V1, l'égalité complète des valeurs suffit à établir une correspondance.**

Il n'est pas nécessaire de rechercher une preuve métier supplémentaire.

### 11.5 Doublons de valeurs

Plusieurs lignes peuvent contenir exactement les mêmes valeurs.

Ce n'est pas un obstacle à la réconciliation.

Associer les lignes correspondantes une à une, selon un ordre déterministe.

Chaque association consomme une correspondance de chaque côté.

Les lignes restantes continuent à pouvoir être associées à d'autres lignes de mêmes valeurs.

Ne pas empêcher la réconciliation simplement parce que plusieurs lignes identiques existent.

### 11.6 Déclenchement

Ne pas attendre un événement spécial ou la fin d'un lot complet pour tenter une réconciliation.

Après une modification concernant une ligne non réconciliée, si des divergences existent :

1. Mettre à jour son état courant.
2. Comparer les identités encore divergentes.
3. Établir immédiatement les correspondances possibles.
4. Conserver les autres divergences.
5. Recommencer à la modification suivante.

Le mécanisme doit être suffisamment léger pour être exécuté fréquemment.

### 11.7 Association

Lorsqu'une correspondance est trouvée :

- Associer les deux identités comme désignant la même ligne logique.
- Conserver la correspondance.
- La diffuser aux autres clients.
- Supprimer les divergences résolues.
- Déterminer les valeurs les plus récentes de cette ligne.
- Mettre à jour les champs DOM concernés si nécessaire.

L'association ne doit pas provoquer à elle seule une reconstruction du DOM.

Elle ne doit pas non plus supprimer ou recréer arbitrairement les lignes.

Le DOM n'est modifié pour les valeurs que lorsqu'une cible locale est clairement identifiée, y compris après réconciliation.

### 11.8 Conception

La réconciliation est l'un des mécanismes les plus complexes du package.

Elle doit être isolée dans un module dédié avec une interface suffisamment simple pour permettre de remplacer son algorithme.

Privilégier d'abord une implémentation correcte, facile à comprendre, sans optimisation prématurée.

Les comparaisons doivent porter sur les seules divergences utiles.

## 12. Enregistrement des formulaires

**Sync ne gère pas explicitement les enregistrements métier.**

Il ne doit exister dans la V1 :

- Aucun événement `saved`.
- Aucune transaction de validation d'enregistrement.
- Aucune API obligatoire à appeler après sauvegarde.
- Aucune dépendance au mécanisme de persistance du framework.

Le package ignore si les valeurs ont été enregistrées en base.

La continuité de synchronisation repose sur :

- Les journaux.
- Les identifiants stables de transactions.
- La réconciliation des identités de lignes.
- La comparaison des valeurs.
- La gestion des reconnexions.

Les clients déjà présents conservent leurs formulaires et leurs identités locales.

Les nouveaux arrivants peuvent charger depuis l'application des lignes qui ont désormais des identifiants métier.

Sync doit établir les associations nécessaires plutôt que recréer systématiquement ces lignes.

Aucun rechargement automatique du formulaire d'un autre utilisateur n'est demandé.

## 13. Serveur WebSocket

### 13.1 Serveur générique

Le cœur serveur doit pouvoir fonctionner indépendamment de Fastify et d'Express.

L'application peut brancher elle-même son routage WebSocket vers le gestionnaire Sync.

Prévoir une API serveur simple permettant d'injecter :

- L'identification de l'utilisateur.
- Le chemin WebSocket, facultatif.
- Le serveur ou gestionnaire de connexions approprié.

### 13.2 Fastify

Prévoir un point d'entrée d'intégration Fastify.

Exemple indicatif :

```ts
import { sync } from '@itrocks/sync/fastify'

sync({
  server: fastify,
  getUser
})
```

L'intégration doit enregistrer automatiquement la route WebSocket nécessaire auprès de Fastify.

L'application ne doit pas devoir écrire elle-même le routage pour le cas standard.

### 13.3 Express

Prévoir un point d'entrée d'intégration Express.

Exemple indicatif :

```ts
import { sync } from '@itrocks/sync/express'

sync({
  server: app,
  getUser
})
```

L'intégration doit prendre en charge le routage WebSocket à partir des objets Express et du serveur HTTP sous-jacent lorsque c'est nécessaire.

Si l'instance Express seule ne suffit pas techniquement, adapter la signature pour recevoir également le serveur HTTP réel.

Ne pas prétendre qu'Express gère nativement les upgrades WebSocket.

### 13.4 Dépendances

Les intégrations Fastify et Express doivent utiliser des dépendances optionnelles adaptées.

Le cœur de `@itrocks/sync` ne doit pas imposer l'installation de Fastify ou d'Express.

Le package doit rester utilisable avec un serveur HTTP/WebSocket personnalisé.

### 13.5 Chemin par défaut

Utiliser :

`/@itrocks/sync`

Ce chemin est configurable côté serveur et côté client.

Un déploiement sous un préfixe d'URL doit pouvoir fonctionner en configurant explicitement le chemin.

### 13.6 Sessions serveur

Le serveur regroupe les clients par identité de formulaire.

Pour chaque session :

- Liste des connexions.
- Informations d'identification des utilisateurs.
- Journal des transactions.
- Informations nécessaires aux accusés de réception et à la reprise.
- Présence et focus.

À la disparition du dernier participant, libérer les ressources de la session.

## 14. Architecture interne

Séparer clairement les responsabilités suivantes :

### Cœur commun

- Types de transactions.
- Identification des transactions.
- Comparaison chronologique.
- Ordonnancement logique.
- Gestion des identités de lignes.
- Réconciliation des identités.
- Synchronisation des horloges.

### Navigateur

- Initialisation et cycle de vie des formulaires.
- Observation des champs.
- Observation des collections.
- Création des lignes.
- Nommage des champs.
- Synchronisation des valeurs.
- Synchronisation des ordres.
- Application des modifications DOM.
- Journal local.
- Transmission et acquittements.
- Reconnexion.
- Présence et focus.
- Affichage des couleurs et vignettes.

### Serveur

- Connexions WebSocket.
- Identification des utilisateurs.
- Sessions de formulaires.
- Journal des transactions.
- Déduplication.
- Accusés de réception.
- Diffusion des événements.
- Reprise et réconciliation des historiques.

### Adaptateurs

- WebSocket générique.
- Fastify.
- Express.
- Éventuels algorithmes alternatifs justifiés par leur complexité.

**Chaque responsabilité doit être identifiable dans un fichier ou module dédié.**

Ne pas créer artificiellement une grande arborescence ni des packages npm supplémentaires.

Les mécanismes doivent être isolés sans multiplier inutilement les couches d'abstraction.

En particulier, l'ordonnancement des collections et la réconciliation des identités doivent pouvoir être remplacés indépendamment.

## 15. Tests

Prévoir des tests unitaires ciblés par responsabilité, puis des tests d'intégration simulant plusieurs clients.

### Synchronisation

- Modification d'un champ.
- Plusieurs modifications rapides.
- Debounce.
- Transmission lente.
- Deux champs modifiés simultanément.
- Transaction ancienne reçue après une transaction récente.
- Transactions identiques reçues plusieurs fois.
- Conservation du curseur lorsque possible.

### Réseau

- Connexion.
- Déconnexion.
- Reconnexion.
- Accusé de réception perdu.
- Transaction reçue deux fois.
- Serveur dont le journal a été vidé.
- Client transmettant un historique incomplet.
- Client recevant les transactions dans un ordre différent.
- Disparition du formulaire avec transactions encore non acquittées.

### Présence

- Plusieurs utilisateurs.
- Focus distant.
- Plusieurs focus dans le même champ.
- Déconnexion d'un utilisateur.
- Plusieurs onglets pour un même utilisateur.

### Collections

- Ajout de ligne.
- Suppression.
- Insertion au début et en fin de collection.
- Ajouts simultanés.
- Insertion reçue en retard.
- Suppression reçue avant insertion.
- Réordonnancement des lignes.
- Réordonnancement des colonnes.
- Réordonnancements concurrents.
- Insertion concurrente avec un réordonnancement.
- Nom de champ généré automatiquement.
- Template HTML.
- Callback `create`.
- Callback `naming`.
- Collections initialement vides.
- Collections ajoutées dynamiquement.
- Absence de boucle de synchronisation DOM.

### Réconciliation

- UUID local et identifiant métier distant.
- Ligne déjà enregistrée apparaissant chez un nouvel arrivant.
- Valeurs identiques.
- Plusieurs lignes aux valeurs identiques.
- Modification d'une ligne non réconciliée.
- Réconciliation après plusieurs transactions.
- Réconciliation après déconnexion/reconnexion.
- Propagation d'une association aux autres clients.
- Application des valeurs chronologiquement gagnantes après association.

Les tests multi-clients doivent vérifier que les états finaux convergent, même lorsque les transactions arrivent dans des ordres différents.

## 16. Documentation

Respecter la convention documentaire des packages IT Rocks.

Le README doit comprendre trois parties principales.

### 16.1 Documentation commune

Documenter directement l'utilisation du package, sans présupposer l'existence du framework IT Rocks.

Présenter :

- Installation.
- Initialisation minimale.
- API client.
- API serveur.
- Configuration des collections.
- Présence collaborative.
- Fonctionnement des journaux et reconnexions.
- Création et nommage des lignes.
- Réconciliation.

### 16.2 Intégration IT Rocks

Expliquer l'initialisation dans une application IT Rocks.

Privilégier les branchements les plus courts possible.

Montrer comment réutiliser les mécanismes existants du framework, notamment pour le nommage ou la création des lignes.

Ne pas introduire de dépendance à IT Rocks dans le cœur du package.

### 16.3 Intégration indépendante

Fournir des exemples directement réutilisables pour :

- Fastify.
- Express.
- Serveur HTTP/WebSocket natif ou personnalisé.

Les exemples doivent contenir les imports et les branchements réellement nécessaires à leur fonctionnement.

Ne pas masquer des opérations indispensables derrière du pseudocode présenté comme exécutable.

### 16.4 Qualité de la documentation

La documentation doit être :

- Concise.
- Structurée.
- Directement exploitable.
- Cohérente avec l'API réellement implémentée.
- Centrée sur l'utilisation, sans exposer inutilement la complexité interne.

Prévoir une description npm d'au maximum 100 caractères.

## 17. Organisation de la réalisation avec Codex

### 17.1 Première étape : analyse

Avant d'écrire l'implémentation :

1. Examiner la structure du dépôt.
2. Identifier les conventions de code et de tests.
3. Déterminer le découpage minimal des responsabilités.
4. Identifier les algorithmes nécessitant une étude particulière.
5. Vérifier les dépendances nécessaires.

Ne pas ajouter de fonctionnalités non décrites dans cette spécification.

### 17.2 Sous-agents spécialisés

Confier si nécessaire à des sous-agents distincts :

- L'ordonnancement déterministe des collections.
- La réconciliation des identités.
- La génération automatique des noms de champs.
- Le protocole de reprise des journaux après reconnexion.

Chaque sous-agent doit produire une solution simple, testable et compatible avec les responsabilités établies.

Éviter les développements parallèles qui se chevauchent sur les mêmes fichiers.

### 17.3 Priorité à la simplicité

Pour chaque algorithme difficile :

1. Identifier précisément ses invariants.
2. Développer une première solution simple.
3. Écrire des tests reproduisant les cas concurrents.
4. Mesurer ou démontrer les limites éventuelles.
5. N'introduire une solution plus complexe que si elle est réellement nécessaire.

Garder les mécanismes complexes derrière des interfaces limitées et compréhensibles lorsqu'une interchangeabilité présente un intérêt.

### 17.4 Critères de réussite

L'implémentation est satisfaisante lorsque :

- Le package fonctionne sans IT Rocks.
- Le client peut être initialisé avec `sync()`.
- Les formulaires existants sont synchronisés sans modification de leur HTML.
- Les nouvelles lignes et leurs valeurs sont correctement synchronisées.
- Les réordonnancements convergent.
- Les reconnexions ne perdent pas les transactions disponibles.
- Les journaux ne provoquent pas de rejeux en double.
- Les identités peuvent être réconciliées après un enregistrement métier.
- Les ressources sont libérées à la disparition des formulaires.
- Les mécanismes restent isolés, lisibles et testables.
- La documentation permet une intégration minimale dans IT Rocks, Fastify, Express ou une application indépendante.

## 18. Règle finale

**Ne pas transformer ce package en framework collaboratif généraliste.**

L'objectif est un système autonome de synchronisation de formulaires HTML, suffisamment robuste pour gérer des usages réels, mais avec une implémentation aussi simple que possible.

Respecter les fonctionnalités décidées, sans ajouter de mécanismes métier, de plugins ou d'abstractions non nécessaires.

En cas de difficulté algorithmique, isoler le problème, développer la solution la plus simple correcte et la rendre remplaçable lorsque cela présente un intérêt.

La lisibilité, la robustesse et l'indépendance du package sont prioritaires sur la sophistication technique.
