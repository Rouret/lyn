---
id: OPENAPI
from: []
paths: [src/features/openapi.ts, src/features/feature.ts, src/index.ts, src/types.ts]
verify: NODE_ENV=lyn-test bun test test/openapi.test.ts test/openapi-errors.test.ts test/types.test.ts
verified_sha: b12bba4
---
# Spec OpenAPI depuis les schémas zod

## Sous-features
- Entrées des routes (path, params, query, body) et statut de succès (LYN-8)
- Erreurs et sécurité (LYN-9)

## Accès
Option `openapi: { path?, info: { title, version } }` du constructeur ; document servi en `GET` sur `path` (défaut `/openapi.json`).

## Critères
- AC-1 `GET /openapi.json` renvoie un document `openapi: "3.1.0"` avec l'`info` configurée ; `GET /products/:id` (params `id: z.number()`) donne le chemin `/products/{id}`, opération `get`, paramètre `id` `in: path`, requis, de type `number`.
- AC-2 Une query `page: z.number().optional()`, `q: z.string()` donne `page` (`in: query`, non requis) et `q` (`in: query`, requis).
- AC-3 Un `body` zod donne un `requestBody` requis en `application/json` dont le schéma est le JSON Schema du body ; la réponse documentée est le statut par défaut de la méthode (`201` pour POST).
- AC-4 `openapi.path` sert la spec ailleurs, et une route utilisateur sur ce chemin est refusée à l'enregistrement.
- AC-5 Sans option `openapi`, `GET /openapi.json` répond 404 NOT_FOUND.
- AC-6 La route de la spec et les routes de l'auth n'apparaissent pas dans la spec.
- AC-7 `openapi.info` sans `version` est une erreur de type.
- AC-8 `components.schemas.LynError` existe : `code` (string, requis), `message` (string, requis), `cause` (optionnel).
- AC-9 Une route avec un schéma `body`, `params` ou `query` documente une réponse `400` qui référence `LynError` ; une route sans schéma n'en a pas.
- AC-10 Une route `{ auth: true }` (ou un garde `role` / `permission`) documente `401` et `403` (`LynError`) et exige un schéma de sécurité cookie (`in: cookie`, nom du cookie de session) ; une route sans `auth` n'a ni `security` ni `401`.
- AC-11 Avec les plugins bearer ou API key, leurs schémas de sécurité existent aussi et une route `auth` accepte n'importe lequel des schémas.
- AC-12 Une route avec un garde d'organisation documente aussi `404`.

## Pilotage
1. `createTestClient(app).get("/openapi.json")` sur une app construite avec `TEST_LYN_CONFIG` (verified)
2. Même requête sur une app avec `auth` (base injoignable : la spec ne doit pas toucher la base) (verified)
Preuve : document JSON lu dans la réponse.

## Intégration
Recette : CLAUDE.md, section « Features » (un fichier + une entrée dans `BUILT_IN_FEATURES`).

## Pièges
- `auth: "optional"` ne documente ni 401 ni 403 (Lyn n'en renvoie jamais) et ajoute `{}` à `security` (accès anonyme).
- Les schémas de sécurité se lisent dans la config better-auth résolue (`$context`), une fois, sans requête SQL : le nom du cookie est `lyn.session_token` (préfixe Lyn).
- Les schémas sont générés côté entrée (`io: "input"`) : un champ avec `.default()` n'est pas requis. Test « documents a body field with a default as optional ».
- Une route wildcard devient `{wildcard}`, paramètre de chemin `string`. Test « turns a wildcard route into a path template with a string parameter ».
- Les routes utilisateur s'ajoutent après le constructeur : la spec se calcule à la requête, pas à la création de la feature.
