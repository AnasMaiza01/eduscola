# Finances — application autonome

Application de gestion financière scolaire (inspirée du module Finances d'EduScola),
fonctionnant de manière **totalement indépendante** : frais de scolarité, paiements,
factures & reçus, bourses, rapports financiers, paie des enseignants et dépenses.

La génération de documents (reçus de paiement, factures, bulletins de paie) utilise le
moteur de rendu de modèles DOCX `@eduscola/doc-gen`, **intégré** à l'application dans
`backend/vendor/doc-gen/` (copie compilée — aucune dépendance externe).

## Stack technique

| Couleur | Technologie |
| --- | --- |
| Frontend | Preact + TypeScript + Vite |
| Styles | Tailwind CSS v4 (plugin `@tailwindcss/vite`) |
| Backend | Node.js + Express + `node:sqlite` (aucun serveur de BDD requis) |
| Documents | `@eduscola/doc-gen` (TemplateRenderer) + modèles DOCX dans `templates/` |

## Démarrage

**Point d'entrée unique** (installe les dépendances au besoin, construit le frontend, lance le serveur, ouvre le navigateur) :

```powershell
cd finances-app
powershell -ExecutionPolicy Bypass -File start.ps1
```

Ou via npm depuis `finances-app/` :

```bash
npm run setup    # 1re fois : installe backend + frontend et construit frontend/dist
npm start        # démarre l'application sur http://localhost:3002/
```

Commandes équivalentes détaillées :

```bash
# 1. Backend (port 3002 par défaut)
cd backend
npm install
npm run dev            # ou: npm run server

# 2. Frontend — deux options :
#
#    a) Mode production (recommandé) : le backend sert l'interface
cd frontend
npm install
npm run build          # génère frontend/dist/, servi sur http://localhost:3002/
#
#    b) Mode développement (rechargement à chaud, proxy /api -> 3002)
cd frontend
npm run dev            # http://localhost:5174/
```

Autres commandes utiles :

```bash
cd backend
npm run typecheck      # vérification TypeScript (backend)
cd ../frontend && npm run typecheck   # vérification TypeScript (frontend)

cd backend && npm run seed:reset      # réinitialise la base et re-seede les données démo
```

Au premier démarrage, la base SQLite est créée dans `backend/data/finances.db` avec un
jeu de données de démonstration (étudiants, enseignants, modèles de frais, paiements…).

## Interface — 8 onglets

1. **Tableau de bord** — recettes, dépenses, solde net, impayés, transactions récentes.
2. **Frais de scolarité** — CRUD des modèles de frais + affectation aux étudiants
   (montant ajustable à l'affectation, échéance, suivi payé/reste/retard automatique).
3. **Paiements** — encaissements (espèces, virement, chèque, Western Union, mobile money,
   en ligne), paiements partiels, affectation à un frais précis via le solde de l'étudiant,
   téléchargement du reçu.
4. **Factures & Reçus** — création avec lignes d'articles dynamiques, changement de statut
   en ligne, export du document.
5. **Bourses** — complète / partielle / mérite / besoin / externe, en montant ou en
   pourcentage ; intégrée au calcul du reste à payer.
6. **Rapports financiers** — filtres par période/mode/catégorie, graphiques quotidiens,
   répartitions, détail des lignes, résultat net.
7. **Horaire enseignants** — CRUD enseignants (taux horaire), calcul brut/net des lignes
   de paie, bulletins de paie, marquage « payé ».
8. **Dépenses** — catégories (salaires, fournitures, services, charges, loyer…), modes
   de règlement, filtres par période.
9. **Modèles** — téléversement des modèles Word (.docx) utilisés pour générer reçus,
   factures et bulletins : glisser-déposer ou sélection de fichier, remplacement d'un
   modèle existant en réutilisant son nom, aperçu des champs détectés, téléchargement,
   suppression (les modèles intégrés sont restaurés automatiquement) et retour aux
   modèles par défaut. Deux façons d'utiliser un modèle :
   - **Modèle actif** — sélectionner quel fichier sert à générer chaque type de document
     (reçu, facture, bulletin) ; le choix est mémorisé et s'applique à toutes les
     générations ultérieures.
   - **Génération à la demande (⚡)** — remplir n'importe quel modèle avec les données
     d'un paiement, d'une facture, d'une ligne de paie ou d'un étudiant, puis
     télécharger le document. Les champs sans donnée connue sont signalés.

## API locale

| Endpoint | Méthodes | Rôle |
| --- | --- | --- |
| `/api/students` | GET/POST/PUT/DELETE | Étudiants (+ `?q=`, `?status=`) |
| `/api/students/:id/balance` | GET | Solde détaillé (frais, acomptes, bourses, restant) |
| `/api/fee-templates` | GET/POST/PUT/DELETE | Modèles de frais |
| `/api/student-fees` | GET/POST/PUT/DELETE | Affectation de frais aux étudiants |
| `/api/payments` | GET/POST/PUT/DELETE | Paiements (filtres `studentId`, `method`, `status`, `from`, `to`) |
| `/api/payments/:id/receipt` | GET | Reçu DOCX |
| `/api/invoices` | GET/POST/PUT/DELETE | Factures |
| `/api/invoices/:id/pdf` | GET | Document facture |
| `/api/scholarships` | GET/POST/PUT/DELETE | Bourses |
| `/api/expenses` | GET/POST/PUT/DELETE | Dépenses (filtres catégorie/mode/période) |
| `/api/reports/income` | GET | Rapport de recettes (`from`, `to`, `method`, `studentId`) |
| `/api/reports/expenses` | GET | Rapport de dépenses (`from`, `to`, `category`) |
| `/api/reports/summary` | GET | Synthèse tableau de bord (`from`, `to`) |
| `/api/payroll` | GET/POST/PUT/DELETE | Lignes de paie (brut = heures × taux, net = brut − déductions) |
| `/api/payroll/:id/payslip` | GET | Bulletin de paie DOCX |
| `/api/payroll/teachers` | GET/POST/PUT/DELETE | Enseignants |
| `/api/templates` | GET | Liste des modèles (taille, date, champs `[…………]` détectés) |
| `/api/templates` | POST | Téléversement d'un modèle .docx (multipart, champ `file`, `name` optionnel) |
| `/api/templates/:name` | GET / DELETE | Télécharger / supprimer un modèle |
| `/api/templates/settings` | GET / PUT | Modèle actif par type de document (`receipt`, `invoice`, `payslip`) |
| `/api/templates/:name/generate` | POST | Générer un document avec ce modèle (`entity`: payment/invoice/payroll/student, `id`) |
| `/api/templates/restore` | POST | Régénérer les modèles par défaut manquants |

## Structure

```
finances-app/
├── package.json                 # point d'entrée npm (setup / start / dev / seed:reset)
├── start.ps1                    # lanceur Windows tout-en-un
├── backend/
│   ├── src/
│   │   ├── index.ts             # serveur Express + statique frontend/dist
│   │   ├── documents.ts         # génération reçus/factures/bulletins (TemplateRenderer)
│   │   ├── db/{database,seed,reset}.ts
│   │   ├── lib/{crud,finance,helpers,docdata}.ts
│   │   └── routes/*.ts          # 9 routeurs
│   ├── vendor/doc-gen/          # moteur DOCX intégré (@eduscola/doc-gen)
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── app.tsx              # coquille à onglets
│   │   ├── main.tsx
│   │   ├── api.ts               # client fetch typé
│   │   ├── format.ts            # formats monnaie/dates/libellés FR
│   │   ├── ui.tsx               # composants partagés + graphiques sans dépendance
│   │   └── components/          # Dashboard, Fees, Payments, Invoices,
│   │                            # Scholarships, Reports, Payroll, Expenses
│   ├── index.html
│   └── package.json
└── templates/                   # RECU_PAIEMENT.docx, FACTURE.docx, BULLETIN_PAIE.docx
```

## Notes

- Application **mono-utilisateur / locale** : pas d'authentification (à ajouter plus tard).
- Base SQLite en mode WAL dans `backend/data/` — sauvegarder ce dossier suffit.
- Les documents sont générés au format `.docx` via le moteur de modèles EduScola ;
  le remplacement des placeholders `[……Champ……]` est vérifié sans reste.
- Les modèles téléversés par l'utilisateur sont stockés dans `templates/` ; un modèle
  portant le nom d'un modèle intégré (`RECU_PAIEMENT.docx`, `FACTURE.docx`,
  `BULLETIN_PAIE.docx`) le remplace pour toutes les générations ultérieures.
