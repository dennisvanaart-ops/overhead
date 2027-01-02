# Overhead — Samsung TV (Tizen Web Application)

Vanaf versie 1.2.0 opent de Tizen-app de donkere, schermvullende Overhead-kaart voor Rotterdam: https://overhead-production-30cb.up.railway.app/tv/index.html . Dezelfde URL werkt ook in de tv-browser of als Overhead-tegel in Thuis. De kaart is vooraf opgeslagen (Kadaster / PDOK, BRT Achtergrondkaart, CC BY 4.0: https://www.pdok.nl/introductie/-/article/brt-achtergrondkaart). De bestaande 125 km-positieaanvraag wordt gedeeld met de Nest Hub; de kaart vraagt geen extra externe kaarttegels op. De pijltjestoetsen en OK kiezen een vlucht, ook buiten de 50 km-prioriteitszone. Vertrek en aankomst worden opgehaald voor alle toestellen binnen 125 km; de zone van 50 km krijgt voorrang. De grote luchthavens staan op de kaart. Rechtsboven staat een QR-code waarmee je via de telefoon een eigen vlucht toevoegt; zie "Eigen vlucht" in de README van de repo. Bij het verlaten van de pagina stopt de verversing. De app vereist eenmalig installatie of update op de televisie; de gehoste pagina kan daarna onafhankelijk worden bijgewerkt.

---

## Vereisten

| Item | Versie / info |
|---|---|
| Tizen Studio | 4.x of hoger — [download](https://developer.tizen.org/development/tizen-studio) |
| Samsung Smart TV | Tizen OS 4.0+ (modellen 2018+; Tizen 3.0 voor 2017) |
| Netwerk | TV en PC op hetzelfde lokale netwerk |
| Internetverbinding op TV | Ja — voor de gedeelde Overhead-service |

---

## Eerste keer opzetten

### 1. TV in Developer Mode zetten

1. Ga naar **Instellingen → Smart Hub → Apps**
2. Druk op de afstandsbediening: `1` `2` `3` `4` `5`
   - (Op sommige modellen: druk `Chique/Home` → ga naar Apps → druk snel `1` `2` `3` `4` `5`)
3. Zet **Developer Mode** op **Aan**
4. Voer het **IP-adres van je PC** in (te vinden via `ip addr` / systeeminfo)
5. Herstart de TV

Na herstart staat rechtsboven in de Apps-sectie `DEV MODE`.

### 2. TV koppelen in Tizen Studio

1. Open Tizen Studio
2. Ga naar **Tools → Device Manager**
3. Klik op **Remote Device Manager** (rechtsboven) → **+** (Add)
4. Vul in:
   - **Name**: samsung-tv (of eigen naam)
   - **IP**: het IP-adres van de TV (zichtbaar in TV onder Developer Mode)
   - **Port**: 26101 (standaard)
5. Klik **Add** → **Connect**
6. De TV vraagt om bevestiging — accepteer op de TV

### 3. Project importeren in Tizen Studio

1. **File → Import → Tizen → Tizen Project**
2. Kies **Import from directory**
3. Selecteer de map `overhead/tizen-tv/`
4. Klik **Finish**
5. Het project verschijnt in **Project Explorer** als `overhead` (of `tizen-tv`)

### 4. Icoon toevoegen (eenmalig)

Converteer `images/icon.svg` naar `images/icon.png` (128×128 px).
Zie `images/icon-placeholder.md` voor instructies.

> Tizen Studio geeft een waarschuwing zonder icon.png, maar de app draait gewoon.

---

## Bouwen en installeren

### Optie A — direct installeren op TV

1. Rechtsklik op het project in Project Explorer
2. Kies **Run As → Tizen Web Application**
3. Tizen Studio bouwt de app en installeert deze direct op de gekoppelde TV
4. De app start automatisch

### Optie B — .wgt pakket bouwen (voor lokale installatie)

1. Rechtsklik op het project
2. Kies **Export → Tizen → Tizen Web Application Package**
3. Kies een uitvoermap → **Finish**
4. Je hebt nu een `overhead.wgt` bestand

Het `.wgt` bestand installeren via de TV:
- Kopieer naar USB-stick (FAT32) → steek in TV → open via Tizen Package Manager
- Of stuur via sdb (Samsung Device Bridge):
  ```bash
  sdb connect <tv-ip>:26101
  sdb install overhead.wgt
  ```

---

## TV-bediening en bereik

Na publicatie opent ook de bestaande Tizen-launcher de nachtweergave via `/tv/index.html`. De lichte versie staat op `/tv/day.html` en het oorspronkelijke nachtontwerp op `/tv/night.html`.

- Gebruik de pijltjestoetsen en OK om een toestel op de kaart of in de lijst te kiezen. De laatste knop bladert door de lijst.
- De kaart toont een uitsnede rond Rotterdam. De lijst bevat de overige toestellen tot 125 km, ook buiten de kaart. Het geselecteerde toestel staat apart links.
- Binnen 50 km wisselt de selectie automatisch om de 20 seconden. Bij handmatige selectie verschijnen de positie en vluchtgegevens direct. De route volgt zodra die bekend is.
- De tv gebruikt dezelfde positieaanvraag als de Nest Hub. De server voegt 75 km toe aan de 50 km-zone bij `routes=1`. De kaart gebruikt `mapAircraft`.
- De oude lokale scripts in `tizen-tv/js` worden door de launcher niet geladen.
