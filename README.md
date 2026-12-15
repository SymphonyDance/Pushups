# 100 pompes

Carnet personnel de pompes, en français du Québec, pensé d’abord pour le cellulaire et lisible sur un grand écran.

Une séance contient une ou plusieurs séries. L’app montre le total du jour, les jours de suite et un graphique des derniers jours.

## Où vont les données

Les séances et les séries sont dans Postgres, la base fournie à l’app. Chaque ligne est liée à la personne connectée (`identity.sub`) et au palier (`production` ou `preview`). L’identité vient de l’en-tête de la plateforme. Il n’y a pas de formulaire de connexion.

Sans `DATABASE_URL` Postgres valide, le processus refuse de démarrer. Il n’y a pas de repli vers un fichier, la mémoire ou un stockage public.

L’avertissement sur les sauvegardes s’affiche une fois. Le fait qu’il a été lu est lui aussi dans la base, pour cette personne seulement.

Exporter JSON ou CSV télécharge uniquement les séances de la personne connectée.

## Variables

| Variable | Rôle |
| --- | --- |
| `DATABASE_URL` | Obligatoire au démarrage. URL `postgres://` ou `postgresql://` injectée par l’hôte. Ne pas la committer. |
| `PORT` | Facultatif. 3000 par défaut. |
| `CURSOR_APP_ID` | Posé par l’hôte. Quand il est présent, un visiteur sans jeton d’identité est refusé. |
| `POMPES_DEV` | Doit valoir `1` pour le visiteur simulé local. Sans cette variable et sans `CURSOR_APP_ID`, le serveur refuse de démarrer. |

Aucun secret n’est demandé en plus de la base de l’app.

En local, `POMPES_DEV=1` et l’absence de `CURSOR_APP_ID` donnent le visiteur simulé David, pour les essais seulement.

```bash
npm install
DATABASE_URL=postgresql://… POMPES_DEV=1 npm start
DATABASE_URL=postgresql://… POMPES_DEV=1 npm test
```
