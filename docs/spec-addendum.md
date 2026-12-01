# @itrocks/sync : addendum architectural

## 1. Objet du document

Cet addendum complète le cahier des charges principal de `@itrocks/sync`, qui reste inchangé.

Il précise l'architecture logicielle, le découpage des responsabilités, l'organisation des plugins et des modules, ainsi que les consignes d'implémentation destinées à Codex.

**En cas de contradiction architecturale, les décisions de cet addendum prévalent sur celles du cahier des charges principal.**

Les fonctionnalités décrites dans le cahier des charges principal restent applicables.

L'objectif est de produire un code :

- KISS, lisible et facile à maintenir.
- Très modulaire, avec des responsabilités clairement identifiées.
- Facile à tester indépendamment.
- Facile à faire évoluer ou à remplacer partiellement.
- Sans infrastructure d'abstraction disproportionnée.

La modularité doit simplifier le code, pas le compliquer.

## 2. Principe général : des modules presque interchangeables

Chaque fonctionnalité doit être développée dans un module clairement identifiable, avec son propre fichier TypeScript.

Un mécanisme complexe peut naturellement être réparti sur plusieurs fichiers, chacun ayant une responsabilité précise.

Les modules doivent être conçus **comme s'ils pouvaient devenir des plugins remplaçables ou désactivables**, même lorsqu'on ne prévoit pas d'exposer immédiatement cette possibilité dans l'API publique.

Cela implique :

- Des entrées et sorties clairement définies.
- Des dépendances explicites et limitées.
- L'absence de dépendances circulaires.
- Le minimum d'état partagé.
- Des fonctions courtes, lisibles et testables.
- Aucun accès direct aux détails internes d'un autre module lorsque son contrat suffit.

Il ne faut pas créer un fichier par fonction arbitrairement : le découpage suit les responsabilités fonctionnelles.

Une responsabilité simple tient idéalement dans un fichier simple.

Une responsabilité complexe peut avoir son propre répertoire contenant plusieurs fichiers spécialisés.

## 3. Contrats, dépendances et composition

### 3.1. Contrats locaux

Privilégier des contrats TypeScript simples, définis **dans le module qui porte la responsabilité**, ou dans son voisinage immédiat.

Exemple conceptuel :

```ts
export interface Reconciliation {
  reconcile(state: ReconciliationState): Association[]
}
```

L'implémentation habituelle est fournie par ce même module.

Les autres composants peuvent importer son contrat sans dépendre de ses détails internes.

Ne pas créer systématiquement un fichier `interface.ts`, un répertoire `ports/` et un répertoire `adapters/` pour chaque module.

Ne pas créer de package npm supplémentaire pour héberger ces contrats.

### 3.2. Contrats partagés

Lorsqu'un contrat est réellement utilisé par plusieurs modules, il doit être réutilisé plutôt que dupliqué.

Il peut être exporté par son module propriétaire.

Les contrats véritablement transversaux, notamment ceux des transactions et du protocole, peuvent être regroupés dans quelques modules communs.

Éviter un registre global de centaines de contrats qui obligerait les composants à dépendre de définitions sans rapport avec leurs besoins.

### 3.3. Composition centralisée

Prévoir un point central de composition côté client et un autre côté serveur.

Ils servent à :

- Assembler les modules.
- Fournir leurs dépendances.
- Choisir les implémentations.
- Activer les plugins.
- Gérer leur initialisation et leur destruction.

**Le code de composition doit rester extrêmement simple.**

Il ne doit contenir aucune logique fonctionnelle de synchronisation.

Il ne faut pas développer de conteneur d'injection de dépendances, de système de résolution dynamique ou de framework de plugins généraliste.

Une fonction construisant quelques objets et leur passant leurs dépendances suffit.

Exemple conceptuel :

```ts
const reconciliation = createReconciliation()
const journal = createJournal()
const transactions = createTransactions({
  journal,
  reconciliation
})
```

Cet exemple illustre uniquement la composition. Les dépendances réelles doivent être définies en fonction des responsabilités de chaque module.

Un composant doit recevoir uniquement ce dont il a besoin.

### 3.4. Remplacement d'implémentation

Une implémentation alternative doit pouvoir être branchée à la composition, sans modifier les consommateurs.

Par exemple, une future réconciliation plus sophistiquée pourrait remplacer la réconciliation simple.

Ne pas développer plusieurs variantes inutilement dès la V1.

Commencer par une implémentation simple et correcte, avec un contrat suffisamment propre pour permettre sa substitution ultérieure.

## 4. Architecture d'ensemble

Le package comporte quatre ensembles :

1. Un noyau serveur générique.
2. Un noyau client générique.
3. Des plugins fonctionnels côté client.
4. Quelques contrats communs au protocole.

Le **serveur reste agnostique du contenu fonctionnel des transactions**.

Il ne doit pas interpréter les opérations sur les champs, les lignes, les colonnes, le nommage ou la réconciliation.

Il se charge uniquement des sessions, des utilisateurs, du transport et de la fiabilité des échanges.

Le client possède également un moteur de transactions indépendant des fonctionnalités synchronisées.

Les plugins utilisent ce moteur pour produire, recevoir et appliquer leurs propres transactions.

L'ajout d'un nouveau plugin respectant le protocole commun ne doit pas nécessiter de modifier le moteur serveur.

## 5. Noyau serveur

Les responsabilités suivantes doivent être identifiables dans des modules distincts.

| Module indicatif | Responsabilité |
|---|---|
| `sessions.ts` | Identité et cycle de vie des sessions de formulaires |
| `participants.ts` | Connexions, utilisateurs, arrivées et départs |
| `journal.ts` | Conservation des transactions par session |
| `broadcast.ts` | Distribution des transactions aux autres clients |
| `acknowledgments.ts` | Accusés de réception |
| `deduplication.ts` | Détection des transactions déjà reçues |
| `recovery.ts` | Reprise et échange des historiques manquants |
| `clock.ts` | Référence temporelle utilisée pour la synchronisation |
| `transport.ts` | Communication WebSocket générique |
| `configuration.ts` | Composition et initialisation du serveur |

Les noms de fichiers sont indicatifs. Leur responsabilité, elle, est obligatoire.

Chaque module doit rester indépendant du framework HTTP.

### 5.1. Adaptateurs serveur

Les intégrations suivantes doivent disposer de fichiers séparés :

- `fastify.ts`
- `express.ts`
- Adaptateur WebSocket agnostique ou natif.

Ces adaptateurs doivent uniquement effectuer les branchements nécessaires.

Ils ne doivent pas réimplémenter :

- Le journal.
- Les sessions.
- La distribution.
- La reconnexion.
- Les acquittements.

Ils utilisent tous le même moteur serveur.

### 5.2. Serveur indépendant des plugins

Les transactions fonctionnelles sont transportées comme des messages opaques.

Le serveur peut exploiter leurs métadonnées communes :

- UUID.
- Session.
- Émetteur.
- Horodatage.
- Type de message.

Mais il ne doit pas connaître leurs structures métier internes.

Les plugins client restent responsables de leur interprétation.

## 6. Noyau client

Le noyau client doit être aussi générique que possible.

Il fournit les services techniques communs à tous les plugins.

| Module indicatif | Responsabilité |
|---|---|
| `discovery.ts` | Détection des formulaires présents ou ajoutés au DOM |
| `form-identity.ts` | Construction de l'identité stable de chaque formulaire |
| `lifecycle.ts` | Initialisation, destruction et nettoyage des formulaires |
| `observation.ts` | Observation DOM mutualisée |
| `transactions.ts` | Création, réception et distribution des transactions |
| `journal.ts` | Historique local des transactions |
| `ordering.ts` | Ordre chronologique déterministe |
| `clock.ts` | Estimation du décalage d'horloge avec le serveur |
| `debounce.ts` | Regroupement temporel des modifications |
| `acknowledgments.ts` | Suivi des transactions acquittées |
| `deduplication.ts` | Identification des transactions déjà reçues |
| `reconnection.ts` | Reconnexion automatique |
| `recovery.ts` | Réconciliation des historiques client/serveur |
| `pending.ts` | Conservation des transactions non acquittées |
| `transport.ts` | Communication WebSocket |
| `identity.ts` | Services génériques d'identification collaborative |
| `echo-prevention.ts` | Prévention des boucles causées par les modifications appliquées par Sync |
| `plugins.ts` | Enregistrement et distribution aux plugins |
| `configuration.ts` | Composition du client et activation des plugins |

Ne pas confondre :

- `recovery`, qui réconcilie les historiques de transactions.
- Le plugin `reconciliation`, qui réconcilie les identités divergentes des lignes.

Ces mécanismes doivent être indépendants.

### 6.1. Moteur de transactions

Le moteur client est responsable :

- Des UUID des transactions.
- Des horodatages corrigés.
- Du journal.
- De la déduplication.
- De l'ordre chronologique.
- Des accusés de réception.
- Des transmissions différées.
- Des reconnexions.
- De la récupération des transactions manquantes.
- De la distribution aux plugins concernés.

Il **ne doit pas appliquer lui-même de logique propre aux champs ou aux collections**.

Les plugins décident des conséquences fonctionnelles de leurs transactions.

### 6.2. Observation DOM

Centraliser autant que possible l'infrastructure d'observation du DOM.

Les plugins doivent pouvoir s'abonner aux mutations qui les intéressent.

Éviter plusieurs `MutationObserver` redondants surveillant les mêmes sous-arbres si un observateur commun suffit.

Le module d'observation ne doit pas interpréter les mutations fonctionnellement.

Il doit simplement permettre aux plugins de les examiner.

### 6.3. Prévention des échos

Prévoir un mécanisme transversal permettant aux plugins de modifier le DOM sans provoquer de nouvelles transactions locales pour ces mêmes modifications.

Ce mécanisme doit être centralisé et réutilisable.

Il ne doit pas empêcher la détection de véritables changements locaux survenus pendant l'application des transactions distantes.

### 6.4. Cycle de vie

Chaque formulaire doit pouvoir être initialisé et détruit indépendamment.

La destruction doit libérer les ressources qui lui appartiennent :

- Observateurs.
- Écouteurs.
- Références DOM.
- État collaboratif.
- Journal actif.

La file de transactions non acquittées doit toutefois pouvoir survivre temporairement à cette destruction, conformément au cahier des charges principal.

Les plugins doivent recevoir les notifications de cycle de vie nécessaires à leur propre nettoyage.

## 7. Plugins fonctionnels du client

Le front doit utiliser de véritables plugins fonctionnels, activables indépendamment lorsque leurs dépendances le permettent.

Les plugins standard sont activés par défaut.

### 7.1. `fields`

Synchronisation des valeurs de champs HTML.

Responsabilités :

- Détection des modifications.
- Identification des champs.
- Production des transactions de valeur.
- Application des valeurs distantes.
- Préservation du curseur lorsque possible.

Ce plugin doit pouvoir fonctionner seul, sans aucun plugin de collection.

### 7.2. `focus`

Présence collaborative dans les champs.

Responsabilités :

- Détection du focus et du blur.
- Production et réception des informations de présence.
- Affichage des bordures.
- Affichage des vignettes avec initiales.
- Affichage du nom complet au survol.
- Gestion des focus simultanés.

Séparer autant que possible :

- L'état de présence.
- Sa représentation visuelle.

Ce plugin doit pouvoir être désactivé sans perturber la synchronisation des valeurs.

### 7.3. `rows`

Ajouts et suppressions d'éléments de collections.

Responsabilités :

- Surveillance structurelle des collections.
- Identification des lignes existantes.
- Attribution d'UUID aux nouvelles lignes.
- Détection des insertions.
- Détection des suppressions.
- Production des transactions correspondantes.
- Création et suppression des éléments distants.

La matérialisation d'une ligne doit être séparée de la détection des mutations.

Prévoir des modules internes dédiés à :

- La création par template.
- La création par clonage.
- La création par callback.
- La suppression.

Ces modules sont des mécanismes internes de `rows`, pas nécessairement des plugins publics supplémentaires.

### 7.4. `row-order`

Synchronisation de l'ordre des lignes.

Responsabilités :

- Détection des réordonnancements.
- Construction des transactions contenant l'ordre complet.
- Calcul de l'ordre attendu.
- Application de cet ordre par déplacement des nœuds DOM.

Ce plugin doit pouvoir être activé ou désactivé indépendamment du mécanisme de création et suppression.

Il réutilise le service d'identification des lignes.

### 7.5. `column-order`

Synchronisation de l'ordre des colonnes.

Responsabilités :

- Identification des colonnes.
- Détection des changements d'ordre.
- Production des transactions d'ordre complet.
- Réorganisation cohérente des colonnes du tableau.

La logique d'ordonnancement commune aux lignes et aux colonnes doit être réutilisée lorsqu'elle est réellement identique.

Ne pas dupliquer inutilement un même algorithme.

Conserver néanmoins des modules séparés pour les particularités DOM propres aux lignes et aux colonnes.

### 7.6. `naming`

Gestion du nommage HTML des lignes créées dynamiquement.

Responsabilités :

- Détection des schémas de numérotation.
- Attribution des nouveaux noms.
- Mise à jour des attributs HTML associés.
- Détection des collisions.
- Propagation des modifications de nommage.
- Exécution éventuelle de la callback `naming`.

Distinguer clairement :

- L'algorithme de nommage automatique.
- L'application du nommage au DOM.
- La gestion collaborative des collisions.

Le plugin doit pouvoir utiliser l'algorithme interne ou une fonction fournie par l'application.

### 7.7. `reconciliation`

Réconciliation des identités divergentes des lignes.

Responsabilités :

- Conservation des identités distantes non reconnues.
- Conservation de leurs valeurs courantes.
- Détection des divergences.
- Comparaison des valeurs.
- Association des identifiants.
- Propagation des associations.
- Application des valeurs les plus récentes une fois les identités rapprochées.

Ce plugin doit être particulièrement isolé.

Il ne doit pas être mélangé avec :

- Le journal général.
- La reconnexion WebSocket.
- Le moteur de transactions.
- Le plugin `rows`.

**Son algorithme doit pouvoir être remplacé facilement par une autre implémentation.**

Commencer par une réconciliation simple, testable et conforme au cahier des charges.

Ne pas introduire prématurément une infrastructure algorithmique sophistiquée.

### 7.8. `hilight`

Le plugin colore le champ avec la couleur du dernier auteur si cet auteur est une autre personne et que la valeur
diffère de celle chargée dans le formulaire ou de la dernière valeur saisie par l'utilisateur local. Une modification
locale ou le rétablissement de cette valeur de référence efface la couleur.

## 8. Dépendances entre plugins

Les plugins doivent être aussi indépendants que possible, sans dupliquer les services communs.

Principes :

- `fields` fonctionne sans les plugins de collections.
- `focus` peut être désactivé indépendamment.
- `hilight` reçoit les changements de `fields` et peut être désactivé indépendamment.
- `rows` fournit les changements structurels des collections.
- `row-order` et `column-order` sont indépendants l'un de l'autre.
- `naming` enrichit la gestion des collections sans être imposé aux applications possédant déjà un nommage adapté.
- `reconciliation` fonctionne avec les identifiants de lignes fournis par les services communs et les plugins concernés.

Chaque dépendance réelle entre plugins doit être déclarée clairement.

Ne pas imposer une dépendance uniquement par commodité d'implémentation.

Les services réellement transversaux doivent rester dans le noyau plutôt que d'être dupliqués entre plugins.

## 9. Contrat minimal des plugins

Définir un contrat commun aussi petit que possible.

Il doit permettre au minimum :

- D'initialiser le plugin.
- De lui transmettre les transactions qui le concernent.
- De lui fournir ses dépendances.
- De le nettoyer lorsque son formulaire disparaît.

Exemple conceptuel :

```ts
interface SyncPlugin {
  type: string
  init(context: PluginContext): void
  receive(transaction: SyncTransaction): void
  destroy(): void
}
```

Cet exemple n'est pas une API définitive.

Codex doit choisir le contrat le plus simple qui permette le fonctionnement réel des sept plugins.

Ne pas créer de mécanisme de découverte dynamique, de chargement à chaud ou de registre extensible sophistiqué.

Une liste de plugins transmise à la composition suffit.

## 10. Activation des plugins

L'initialisation minimale du cahier des charges principal reste valable :

```ts
import { sync } from '@itrocks/sync/client'

sync()
```

Elle active les fonctionnalités standard prévues par défaut.

Prévoir également un mécanisme de configuration permettant de choisir les plugins actifs.

Exemple indicatif :

```ts
sync({
  plugins: [
    fields(),
    focus()
  ]
})
```

Cet exemple illustre l'objectif : synchroniser uniquement les valeurs des champs et la présence, sans gestion des collections.

La forme exacte de l'API doit être déterminée pendant l'implémentation.

Il doit notamment être possible d'utiliser uniquement `fields`.

Le choix des plugins ne doit pas imposer de modifier le noyau serveur.

## 11. Organisation des fichiers

Une organisation possible est :

```text
client/
  core/
    discovery.ts
    form-identity.ts
    lifecycle.ts
    observation.ts
    transactions.ts
    journal.ts
    ordering.ts
    clock.ts
    debounce.ts
    acknowledgments.ts
    deduplication.ts
    reconnection.ts
    recovery.ts
    pending.ts
    transport.ts
    identity.ts
    echo-prevention.ts
    plugins.ts
    configuration.ts

  plugins/
    fields/
    focus/
    rows/
    row-order/
    column-order/
    naming/
    reconciliation/

server/
  sessions.ts
  participants.ts
  journal.ts
  broadcast.ts
  acknowledgments.ts
  deduplication.ts
  recovery.ts
  clock.ts
  transport.ts
  configuration.ts

  adapters/
    fastify.ts
    express.ts
    websocket.ts

shared/
  transaction.ts
  protocol.ts
```

Cette arborescence est illustrative.

Elle ne doit pas être reproduite mécaniquement si certains fichiers n'apportent aucune séparation utile.

Respecter les conventions déjà employées dans les packages IT Rocks.

Ne pas introduire inutilement plusieurs niveaux de répertoires pour des composants très simples.

Le critère prioritaire est la facilité de lecture et de navigation dans le code.

## 12. Tests par module et par plugin

Chaque module doit disposer de tests ciblés correspondant à sa responsabilité.

Les plugins doivent pouvoir être testés indépendamment, avec des moteurs ou transports simulés si nécessaire.

Prévoir notamment :

- Tests unitaires du journal.
- Tests de chronologie.
- Tests de déduplication.
- Tests d'accusés de réception.
- Tests de reconnexion.
- Tests d'observation DOM.
- Tests de prévention des échos.
- Tests de chaque plugin.
- Tests de composition avec plusieurs combinaisons de plugins.
- Tests de destruction et de libération des ressources.

La réconciliation doit posséder ses propres tests détaillés, sans nécessiter de monter toute l'application.

Les tests d'intégration multi-clients du cahier des charges principal restent obligatoires.

## 13. Organisation du travail avec Codex

La réalisation peut faire appel à des sous-agents spécialisés.

**Attribuer à chaque sous-agent un niveau de réflexion adapté à la difficulté de sa tâche.**

Ne pas utiliser systématiquement le niveau de réflexion maximal.

Exemples indicatifs :

| Type de mission | Niveau de réflexion |
|---|---|
| Types simples, exports, documentation | Faible ou Medium |
| Modules techniques classiques, tests unitaires | Medium |
| Architecture des plugins, protocole de reprise | High |
| Ordonnancement concurrent, réconciliation complexe | High, voire supérieur si disponible et nécessaire |

Les niveaux exacts dépendent des modèles et réglages disponibles au moment de l'exécution.

Le niveau doit être choisi selon la complexité réelle, pas selon l'importance apparente du fichier.

Les sous-agents doivent travailler sur des responsabilités bien délimitées.

Leur confier :

1. Un périmètre précis.
2. Les contrats à respecter.
3. Les invariants fonctionnels.
4. Les dépendances autorisées.
5. Les tests attendus.

Éviter que plusieurs sous-agents modifient simultanément les mêmes modules sans coordination.

L'agent principal reste responsable de la cohérence architecturale et de l'intégration.

## 14. Consignes de réalisation

### Ne pas surarchitecturer

Ne pas créer :

- Un conteneur d'injection de dépendances.
- Une infrastructure hexagonale complète pour chaque module.
- Un package npm par contrat.
- Une hiérarchie complexe de classes abstraites.
- Un système de plugins dynamique inutile.
- Des interfaces systématiques pour des fonctions qui n'ont aucune alternative.
- Des couches de délégation sans responsabilité propre.

### Ne pas sous-découper

Ne pas créer non plus :

- De gros fichiers mélangeant plusieurs fonctionnalités.
- De modules accédant directement aux états internes des autres.
- De dépendances circulaires.
- De duplications d'algorithmes entre plugins.
- De mécanismes de journal ou de transport parallèles dans chaque plugin.

### Préférer

- Des fonctions simples.
- Des contrats locaux.
- Des dépendances explicites.
- Des implémentations injectées au point de composition.
- Des modules indépendamment testables.
- Une orchestration centrale réduite au minimum.
- Un code lisible sans documentation architecturale supplémentaire.

## 15. Critères d'acceptation architecturaux

L'implémentation est considérée conforme à cet addendum si :

1. Les sept plugins fonctionnels sont clairement séparés.
2. `fields` peut fonctionner sans synchronisation des collections.
3. `focus`, `row-order` et `column-order` peuvent être désactivés indépendamment.
4. Le serveur n'interprète pas les transactions fonctionnelles.
5. Le noyau client ne contient pas les règles métier des plugins.
6. Les mécanismes de journalisation, ordre, reprise et déduplication sont clairement identifiables.
7. La réconciliation peut être remplacée sans modifier le moteur de transactions.
8. Le mécanisme de nommage peut utiliser une autre implémentation.
9. Les observateurs et ressources sont correctement nettoyés.
10. Le point de composition est simple et centralisé.
11. Les contrats communs ne sont pas dupliqués.
12. Il n'existe pas d'infrastructure de ports et adaptateurs disproportionnée.
13. Les modules sont testables indépendamment.
14. La désactivation d'un plugin ne perturbe pas les autres fonctionnalités.
15. L'ajout d'un nouveau type de transaction fonctionnelle ne nécessite pas de modifier le moteur serveur.

## 16. Directive finale

**Développer `@itrocks/sync` comme un assemblage de petits mécanismes indépendants, compréhensibles et remplaçables, plutôt que comme un moteur monolithique.**

Les sept fonctionnalités client doivent être de véritables plugins.

Les fonctionnalités techniques du client et du serveur doivent rester des modules simples, organisés par responsabilité, avec des contrats locaux et réutilisables.

L'assemblage doit se faire dans un point de composition central extrêmement léger.

La priorité absolue est :

**KISS + modularité + robustesse + lisibilité.**

La sophistication architecturale n'est jamais un objectif en soi. Elle n'est justifiée que lorsqu'elle simplifie réellement le développement, les tests ou l'évolution du package.
