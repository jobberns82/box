# Box

Een dossierkast voor digitale dingen: notities, bestanden, foto's, gegevens en links, per dossier bij elkaar.

- **Image:** `ghcr.io/jobberns82/box:latest`
- **Poort:** 5650 (compose in `deploy/docker-compose.yml`)
- **Node zonder extra pakketten**, eigen stijl in amber, licht en donker, ook op de telefoon

## Wat het kan

- Categorieën met dossiers in de zijbalk; per dossier vijf vakken (Notities, Bestanden, Afbeeldingen, Gegevens, Links) die je groot kunt maken.
- Notities met titels, tekstopmaak, lijsten en checklists; ze worden vanzelf opgeslagen.
- Bestanden en foto's (ook direct met de camera). Tekstbestanden zoals txt, json en yaml bewerk je in de app.
- Gegevens met een kopieerknop, en links.
- Zoeken in namen, notities, gegevens, links en tekstbestanden.
- Prullenbak: 30 dagen.
- Account in de app, met tweestapsverificatie en passkeys.

## Waar staat alles

```
/dossiers/<categorie>/<dossier>/          je bestanden en foto's
/dossiers/<categorie>/<dossier>/Notities/ notities (html)
/dossiers/<categorie>/<dossier>/box.json  gegevens en links
/data/account.json                        account
```

Wat je via Files in een dossiermap zet, verschijnt ook in Box. Een back-up van `/dossiers` en `/data` is genoeg.

## Instellingen

`PUID` en `PGID`: de gebruiker die eigenaar is van nieuwe bestanden. `BOX_MAX_UPLOAD_MB`: grootste upload (standaard 4096).

Wachtwoord vergeten: verwijder `account.json` en maak een nieuw account.

## Ontwikkelen

`node test/smoke.js`, `node test/tfa.js`, `node test/passkey.js`.
