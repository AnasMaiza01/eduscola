# Documentation utilisateur — EduScola

**Livrable §17.14** · Version 1.0 · 25 juillet 2026

Ce guide s'adresse aux personnes qui **utilisent** EduScola. La documentation
technique (installation, déploiement, architecture) est un livrable distinct :
voir `DEPLOYMENT.md`, `SECURITY.md` et `CLAUDE.md` à la racine du dépôt.

---

## Sommaire

1. [Comprendre la plateforme en trois minutes](#1-comprendre-la-plateforme-en-trois-minutes)
2. [Se connecter](#2-se-connecter)
3. [Guide par rôle](#3-guide-par-rôle)
4. [Le site public et l'espace Neivos](#4-le-site-public-et-lespace-neivos)
5. [Questions fréquentes](#5-questions-fréquentes)
6. [Obtenir de l'aide](#6-obtenir-de-laide)

---

## 1. Comprendre la plateforme en trois minutes

EduScola est un **ERP éducatif** : un seul système où la scolarité, la
pédagogie, l'administration, les finances, la qualité et le pilotage partagent
la même information.

Trois notions suffisent pour s'y retrouver.

**Chaque établissement a son propre espace.** Votre établissement dispose de sa
propre adresse (`votre-code.<domaine>`), de ses propres données et de sa propre
identité visuelle. Les données d'un établissement ne sont accessibles à aucun
autre — la séparation est structurelle, pas un filtre appliqué à une requête.

**Ce que vous voyez dépend de votre rôle.** Un enseignant voit ses classes ; un
étudiant voit son dossier ; un parent voit ses enfants ; l'administration voit
l'établissement. Ce n'est pas un réglage d'affichage : le serveur refuse les
données auxquelles votre rôle ne donne pas accès.

**Une information est saisie une seule fois.** Inscrire un étudiant dans une
classe le fait apparaître dans la feuille de présence de l'enseignant, dans le
cahier de notes, sur le plan de salle d'examen, dans l'échéancier de frais et
dans la délibération — sans aucune ressaisie.

---

## 2. Se connecter

### 2.1 Trouver votre espace

EduScola n'a pas de page de connexion unique : **chaque établissement a la
sienne**, à son nom et à ses couleurs.

- Si vous connaissez l'adresse de votre établissement, allez-y directement.
- Sinon, rendez-vous sur **`/acceder`** depuis le site public, saisissez le
  **code de votre établissement** et vous y serez conduit.

> Le code figure dans le courriel d'invitation que votre établissement vous a
> envoyé. Pour des raisons de sécurité, l'assistance ne peut pas le rechercher à
> votre place : il faut le demander à l'administrateur de votre établissement.

### 2.2 Se connecter

Saisissez votre **adresse électronique** et votre **mot de passe**. L'icône en
forme d'œil affiche le mot de passe si vous voulez vérifier ce que vous avez
tapé — utile sur un clavier de téléphone.

### 2.3 Mot de passe oublié

Cliquez sur **« Mot de passe oublié ? »**, saisissez votre adresse, et vous
recevrez un lien.

Trois points à connaître :

- Le lien est **valable une heure** et **ne fonctionne qu'une fois**.
- Le message de confirmation est **toujours le même**, que l'adresse ait un
  compte ou non. C'est volontaire : cela empêche un tiers d'utiliser ce
  formulaire pour découvrir qui possède un compte.
- Changer votre mot de passe **déconnecte toutes vos autres sessions**. Si
  quelqu'un utilisait votre compte, il est déconnecté immédiatement.

### 2.4 Double authentification

Si votre établissement l'exige, un code à six chiffres vous sera demandé après
le mot de passe. Il est généré par une application d'authentification
(Google Authenticator, Microsoft Authenticator, FreeOTP…).

Activation : **Paramètres → Authentification à deux facteurs**. Conservez les
**codes de secours** affichés à ce moment-là : ce sont eux qui vous permettront
d'entrer si vous perdez votre téléphone.

---

## 3. Guide par rôle

### 3.1 Étudiant

| Vous voulez… | Où aller |
|---|---|
| Voir votre emploi du temps | Emploi du temps |
| Consulter vos notes | Notes |
| Vérifier vos absences | Assiduité |
| Demander une attestation ou un certificat | Documents → Demander un document |
| Consulter vos frais de scolarité | Paiements |
| Écrire à un enseignant ou à l'administration | Messagerie |

**Demander un document.** Choisissez le type, ajoutez une précision si
nécessaire, validez. La demande passe par les états *demandé → prêt → délivré*.
Vous êtes prévenu quand elle est prête ; inutile de se déplacer pour savoir où
elle en est.

### 3.2 Parent

Vous voyez **vos enfants, et seulement vos enfants**. Si vous en avez plusieurs,
un sélecteur en haut de chaque page permet de passer de l'un à l'autre.

Vous accédez à leurs notes, leur assiduité, leur emploi du temps, leurs
documents et leurs frais de scolarité. Certains documents demandent votre
**signature électronique** : vous êtes averti et pouvez signer directement.

### 3.3 Enseignant

| Vous voulez… | Où aller |
|---|---|
| Faire l'appel | Assiduité → sélectionner la séance |
| Saisir des notes | Notes → sélectionner la classe |
| Voir vos classes et vos étudiants | Classes |
| Consulter votre emploi du temps | Emploi du temps |
| Évaluer des compétences | Compétences |
| Suivre un stagiaire | Stages |
| Pointer une séance | Séances |

**Catégories de notes.** Une note est *contrôle continu*, *examen*,
*rattrapage* ou *projet*. La catégorie détermine son poids dans la moyenne, selon
la formule de la filière — ce n'est donc pas une simple étiquette.

**Périmètre.** Vous voyez les étudiants de **vos** classes. Ce n'est pas
paramétrable : le serveur résout votre identité et limite l'accès en conséquence.

### 3.4 Scolarité et administration

**Inscrire un étudiant** : Étudiants → Ajouter. Puis Classes → *votre classe* →
Ajouter un étudiant. C'est l'inscription dans la classe qui déclenche tout le
reste (présences, notes, examens, frais).

**Construire un emploi du temps** : Emploi du temps → glisser-déposer un cours
sur un créneau. Les cases se colorent pour signaler un conflit avant même le
dépôt, et le serveur **refuse** un enseignant ou une salle déjà occupés. Il n'y a
pas de « forcer » : un enseignant ne peut pas être à deux endroits.

Annuler : **Ctrl+Z** (dix niveaux).

**Import en masse** : Administration → Import. Déposez un fichier Excel ou CSV.
La plateforme propose une correspondance des colonnes, vous la corrigez, puis
vous lancez l'import. Analysez toujours avant d'exécuter.

**Documents et attestations** : Documents → traiter les demandes, ou en émettre
directement. Certificats, attestations, relevés et reçus sont produits en PDF.

**Délibération** : Délibération → sélectionner la classe → Lancer. Les moyennes
sont calculées selon la formule de la filière, les décisions et mentions
proposées, et les PV, feuilles d'émargement, listes de lauréats et convocations
au rattrapage exportés en PDF.

> Les étudiants sous 8 sont **ajournés**, pas convoqués au rattrapage. La liste
> de rattrapage ne contient donc pas tous les étudiants sous 10 — c'est le
> résultat de la délibération qui décide.

### 3.5 Administrateur de l'établissement

**Comptes et rôles** : Utilisateurs (créer, réinitialiser un mot de passe) et
Rôles (matrice consultation/écriture par module). Un rôle sans permissions
définies est **non restreint** — pensez à les définir après la création.

**Identité visuelle** : Paramètres → logo, favicon, couleurs, image de fond de la
page de connexion, thème. Tout s'applique immédiatement, sans redéploiement.

**Abonnement** : Abonnement → offre en cours, limites, modules activés.

**Audit** : Audit et erreurs → journal des actions sensibles.

---

## 4. Le site public et l'espace Neivos

### 4.1 Site public

Le site vitrine (`/`) présente la solution, les modules, les offres, la migration
et les ressources. Deux formulaires y conduisent :

- **Contact** — une question ;
- **Demander une démonstration** — dix questions de qualification, qui permettent
  de préparer une séance adaptée à l'établissement.

Dans les deux cas, le prospect reçoit une confirmation et l'équipe Neivos une
notification.

### 4.2 Espace Neivos (réservé)

Accessible sur `admin.<domaine>`, avec un compte Neivos et une double
authentification. Sept profils d'administration :

| Profil | Portée |
|---|---|
| Super administrateur | Tout |
| Administrateur technique | Environnements, sécurité, incidents |
| Administrateur fonctionnel | Établissements, utilisateurs, modules |
| Support | Consultation et tickets |
| Commercial | Prospects, abonnements, indicateurs |
| Gestionnaire de contenu | Pages, articles, ressources, médias |
| Direction | Tableaux de bord et indicateurs |

**Modifier le site** : Site Content. Un contenu est créé en **brouillon** ;
« Prévisualiser » l'affiche en situation ; « Publier » le met en ligne.
« Historique » liste chaque enregistrement avec son auteur et permet de restaurer
une version — restaurer crée une **nouvelle** version, rien n'est jamais perdu.

**Mesurer** : Site Analytics — visiteurs, sources, demandes de démonstration,
taux de conversion, pages les plus consultées, campagnes.

> Les chiffres comptent les visiteurs **ayant accepté le bandeau cookies**,
> conformément à l'engagement de la politique de confidentialité. Ce n'est donc
> pas la totalité du trafic, et le tableau de bord le rappelle.

---

## 5. Questions fréquentes

**Je ne trouve pas l'adresse de mon établissement.**
Passez par `/acceder` avec le code de l'établissement. Le code est dans le
courriel d'invitation ; à défaut, demandez-le à votre administrateur.

**J'ai changé mon mot de passe et je suis déconnecté partout.**
C'est le comportement attendu : un changement de mot de passe met fin à toutes
les sessions, y compris à celle de quelqu'un qui aurait connu l'ancien.

**Un enseignant ne voit pas une classe.**
Vérifiez qu'il est bien l'enseignant affecté à cette classe. Le périmètre est
déduit du dossier enseignant, pas d'un réglage d'affichage.

**Un module est absent du menu.**
Soit l'offre souscrite ne l'inclut pas (Abonnement), soit le rôle ne le permet
pas (Rôles). L'écran indique lequel des deux.

**Le glisser-déposer refuse mon créneau.**
Il y a un conflit réel : enseignant, salle ou classe déjà occupés. Passez la
souris sur la case pour voir lequel.

**Une page affiche « [à compléter] ».**
Sur les mentions légales, cela signifie qu'une information d'immatriculation
n'a pas encore été fournie par l'éditeur — voir `NEIVOS-INFORMATIONS-REQUISES.md`.

---

## 6. Obtenir de l'aide

- **Utilisateur d'un établissement** : votre administrateur en premier lieu — il
  gère les comptes, les rôles et les données de votre établissement.
- **Administrateur d'établissement** : formulaire de contact du site public, ou
  contact@neivos-education.fr.
- **Signaler un problème depuis l'application** : le bouton de retour, en bas à
  droite. Joignez une capture si possible. C'est un canal de **signalement de
  problème** — les demandes d'évolution passent par votre interlocuteur
  commercial.

**Vos droits sur vos données** : la politique de confidentialité (`/confidentialite`)
décrit les finalités, les données collectées, les destinataires, les durées de
conservation et la procédure pour exercer vos droits.
