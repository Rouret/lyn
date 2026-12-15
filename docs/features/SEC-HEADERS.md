---
id: SEC-HEADERS
from: []
paths: [src/request.ts, src/index.ts, src/node-env.ts, src/features/auth.ts]
verify: NODE_ENV=lyn-test bun test test/security-headers.test.ts
verified_sha:
---
# En-têtes de sécurité par défaut

## Sous-features
- En-têtes navigateur sur toute réponse (succès, erreurs, préflight)
- HSTS hors développement

## Accès
Automatique, sans option : toute réponse construite par Lyn (`handleResponse`, `handleError`, préflight OPTIONS, `invalidHostResponse`).

## Critères
- AC-1 Une réponse de succès porte `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
- AC-2 Les réponses 404, 405, 400 VALIDATION et 500 portent les mêmes en-têtes.
- AC-3 Un `Content-Security-Policy` fixé par le handler (`set.headers` ou `Response`) est gardé.
- AC-4 `Strict-Transport-Security: max-age=31536000; includeSubDomains` quand `NODE_ENV` n'est ni `development`, ni `test`, ni `lyn-test` ; absent sinon.
- AC-5 Les en-têtes CORS de la préflight sont inchangés.

## Pilotage
1. `app.handle(new Request(...))` sur une app construite avec `TEST_LYN_CONFIG` (unverified: à prouver)
Preuve : en-têtes lus sur la `Response`.

## Intégration
Recette : CLAUDE.md, sections « Request lifecycle » et « Features ».

## Pièges
- La préflight CORS (204 OPTIONS) porte aussi les en-têtes : test « adds the security headers to the CORS preflight response ».
- `invalidHostResponse` les porte aussi, mais n'est testable que derrière `listen()` (`handle()` ne vérifie pas le Host) : couvert par la revue, pas par un test.
- La valeur de HSTS dépend de `NODE_ENV` lu à la construction de l'app, pas à chaque requête.
- Ne pas créer d'objet `Headers` quand le handler n'en a pas touché (commit `perf(request)`).
