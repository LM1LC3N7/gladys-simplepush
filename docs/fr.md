# Simplepush pour Gladys

Intégration non officielle, sans lien avec Simplepush. Elle envoie des notifications push Simplepush depuis
vos scènes Gladys, avec en option la protection de bout en bout de Simplepush. Elle a été testée seulement
contre de faux serveurs construits d'après la documentation officielle : elle n'a jamais été testée avec un
vrai compte Simplepush pour l'instant. Vos retours sont les bienvenus.

## Mise en place

1. Installez l'application Simplepush sur votre téléphone et créez votre compte.
2. Dans les réglages de l'application, sous **API Token**, copiez votre jeton.
3. Dans Gladys, ouvrez l'intégration, collez le jeton dans **Jeton d'API**, enregistrez.
4. Facultatif : saisissez un **topic** de votre compte (vide : les notifications vont vers vos propres
   appareils).
5. Facultatif : saisissez le **mot de passe de la protection de bout en bout** (voir plus bas).
6. Cliquez sur **Envoyer une notification de test** : la réponse dit si Simplepush l'a acceptée.

Le jeton est gardé par Gladys dans sa base, jamais réaffiché, et envoyé seulement à `api.simplepu.sh` (HTTPS,
certificat vérifié par les autorités du système). Il permet à quiconque d'envoyer des notifications à vos
appareils : gardez-le pour vous.

## Dans une scène

Action **Envoyer une notification Simplepush** :

- **Titre** (facultatif, 200 caractères au plus, sur une ligne) ;
- **Message** (obligatoire, 2000 caractères au plus ; un texte plus long est coupé et finit par « … ») ;
- **Priorité** : 1 et 2 silencieuses, 3 normale avec son (par défaut), 4 urgente (passe Concentration / Ne pas
  déranger), 5 alerte critique (sonne même téléphone en silencieux). Les réglages du téléphone peuvent la
  modifier.

Les variables de scène (`{{...}}`) sont résolues d'abord par Gladys. Une notification part à la fois, à une
seconde d'écart au moins ; 10 au plus attendent, et une notification qui a attendu plus de 15 secondes est
abandonnée (« rien envoyé »). L'action échoue, avec la raison dans le journal de la scène, quand la
notification n'a pas été acceptée ; la scène continue.

## Protection de bout en bout (facultative)

Avec un mot de passe, l'intégration scelle le titre et le message sur la machine de Gladys avant leur départ,
avec le schéma de Simplepush (dérivation de clé Argon2id, XChaCha20-Poly1305) : les serveurs de Simplepush les
transportent sans pouvoir les lire, seuls vos appareils qui connaissent le même mot de passe le peuvent. Le
topic et la priorité restent lisibles (ils acheminent la notification).

- Sans topic, saisissez votre **mot de passe personnel** (application : Settings > Encryption > Personal
  Password). L'intégration lit alors une fois un sel de votre compte (`GET /v1/user`), gardé en mémoire
  seulement.
- Avec un topic, saisissez le **mot de passe de ce topic** (application : Settings > Topics > votre topic >
  Set Password).

Le mot de passe est gardé par Gladys dans sa base, jamais réaffiché, et jamais envoyé nulle part :
l'intégration en dérive seulement la clé (une fois par mot de passe, en mémoire, dès l'enregistrement quand un topic est saisi ; environ un quart de seconde
sur un PC, quelques secondes sur une petite carte, et environ 64 Mo de mémoire, gardés tant que l'intégration tourne). Ni le mot de passe,
ni le sel, ni la clé ne sont écrits dans un journal, un statut ou `/data`. Si la clé ne peut pas être préparée
(sel illisible, erreur), **rien n'est envoyé** : une notification ne part jamais lisible quand un mot de passe
est saisi.

## Ce que disent le statut et les erreurs

- **Rien envoyé : …** : la notification n'est pas partie (configuration, file, pause, jeton refusé…).
- **Notification envoyée, sans confirmation : …** : elle a pu partir mais la réponse est perdue ou illisible.
  L'intégration ne la renvoie jamais : regardez votre téléphone avant de la renvoyer.
- **Simplepush a refusé le jeton d'API (HTTP 401)** : les scènes n'envoient plus rien avec ce jeton (il n'est
  jamais renvoyé de lui-même, même après un redémarrage). Saisissez un nouveau jeton, ou cliquez sur
  **Envoyer une notification de test** (il envoie même avec un jeton refusé) : sa réussite lève le refus. Un 401 ou un 403 sur
  la lecture du compte (`/v1/user`) n'est jamais pris pour un jeton refusé : la lecture est refaite une minute
  plus tard, puis espacée (doublée jusqu'à une heure).
- **Simplepush a demandé de ralentir (HTTP 429 ou 5xx)** : toutes les notifications attendent (1 minute,
  doublée jusqu'à 1 heure, ou le `Retry-After` de Simplepush jusqu'à 6 heures), bouton de test compris ; la
  pause survit à un redémarrage.
- Un topic protégé en écriture n'est pas géré (la notification est refusée avec cette raison).

## Ce qui est gardé dans `/data`

Seulement la fin d'une pause et son niveau, et, après un jeton refusé, deux marques de 8 bits de celui-ci
(jamais le jeton lui-même). Un nouveau jeton est toujours essayé tant que Gladys tourne ; après un redémarrage,
un nouveau jeton est pris pour le jeton refusé une fois sur 65 536 (le bouton de test lève alors le refus).

## Non géré (v1)

Images, sons, liens, réponses et tâches de Simplepush, topics protégés en écriture, comptes d'organisation.

Simplepush et son logo sont des marques de Timm Schäuble. Cette intégration est non officielle, sans lien avec Timm Schäuble ni approuvée par Timm Schäuble.
