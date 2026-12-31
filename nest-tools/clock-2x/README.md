# Overhead op Nest · extra grote klok

Opdracht van Dennis: uitsluitend de klok op het Overhead-scherm van Nest Hub **Keuken** beter zichtbaar maken, duidelijk groter dan het eerdere voorstel van 56 px. Geen wijziging aan het koffiescherm of de Samsung-tv.

## Klaarstaande wijziging

- Klok: **28 → 80 px (ook upgrade vanaf 56 px)**, dezelfde donkere/lichte tekstkleur en rechts uitgelijnd.
- SVG-baseline:44 →60, gereserveerde breedte85 →245. Zo wordt de grotere klok niet automatisch terugverkleind.
- Plaatsnaam naar rechtsanker730, statusbreedte naar260: de informatie blijft buiten de klokruimte.
- De cijfers zijn vet en gebruiken de bestaande contrastrijke tekstkleur. De klok is bijna driemaal de oorspronkelijke maat en krijgt rechts een eigen vrije strook. De cijfers blijven binnen de bestaande kop; de kaart houdt zijn volledige ruimte.
- Geen wijziging aan kaart, vliegtuigen, data, geluid, Brew-by-Weight, machine of koffie/Overhead-wisseling.

`enlarge_clock.py` herkent de bekende Python-renderer en een bekende JavaScript-renderer die als Python-string is ingebed. Andere bronversies worden geweigerd voordat iets wijzigt. De huidige installatie op de Pi is nog niet uitgelezen; daarom is het script bewust streng. De lokale referentie van de bestaande installatie is wel herkend.

## Opdracht voor de Nest/Pi-conversatie

> Pas de Overhead-klok op Nest Hub Keuken aan met de voorbereide patch in `dennisvanaart-ops/overhead`, branch `codex/nest-clock-2x`, map `nest-tools/clock-2x`. Lees eerst deze README en het script. Gebruik de bestaande werkende Pi-toegang; vanuit de Espressolab-conversatie wordt `dennis@192.168.1.108` geweigerd. Geen wachtwoorden of sleutels in de chat of Git zetten.
>
> Haal alleen deze patch op, lees de werkelijk actieve renderer en controleer de Docker-mount van nest-keuken. Draai de zeven lokale tests en de droge controle op de Pi. Voer daarna zelf `python3 enlarge_clock.py --apply` uit als gebruiker dennis met bestaande sudo-toegang. Het script test eerst met hetzelfde Docker-image zonder netwerk, maakt een reserve, wijzigt uitsluitend de klokkop en herstart alleen de bestaande nest-keuken-container. Het controleert dat de container dezelfde gewijzigde renderer leest en herstelt de oude bron bij een mislukte herstart.
>
> Als de actuele bron afwijkt, voer dan geen blinde vervanging uit: pas dezelfde kleine klokwijziging op die actuele versie toe, behoud alle overige verschillen en test opnieuw. Controleer uiteindelijk op de echte Nest dat de klok 80 px groot, vet en volledig zichtbaar is en niets overlapt. Behoud de automatische koffie/Overhead-wisseling. Bedien de koffiemachine en maler niet, stop geen andere Pi-services en overschrijf geen actieve Cast-sessie voor de controle. Geen Railway-deploy: deze Nest-renderer wordt lokaal op de Pi uitgevoerd. Rapporteer pas ‘op Nest bijgewerkt’ na de echte schermcontrole.

## Gebruik door de beheeragent

Op Mac of Pi, zonder wijzigingen:

```sh
python3 -m unittest discover -s nest-tools/clock-2x -p test_clock.py -v
python3 nest-tools/clock-2x/enlarge_clock.py --check-file /pad/naar/actuele/overhead_switch.py
```

Op de Pi onder de bestaande installatiegebruiker:

```sh
python3 enlarge_clock.py          # actieve installatie herkennen, niets wijzigen
python3 enlarge_clock.py --apply  # rooktest, reserve, toepassen, herstart en controle
```

Het script gebruikt uitsluitend bestaande `sudo -n docker`-toegang. Als die toegang niet klaarstaat, laat de beheeragent de bestaande geautoriseerde toegang herstellen; verander geen sudo- of SSH-beveiliging voor deze taak. De reserve blijft naast de bron staan als `.bak-clock-<tijdstip>`.

## Verificatie en huidige status

Zeven tests geslaagd: exacte beperkte wijziging, tweemaal uitvoeren, onbekende/gedeeltelijke bron weigeren, ingebedde JS-string, upgrade vanaf de eerdere 56px-patch, ruimte rond de klok, behoud na rooktestfout en herstel na herstartfout. Controle op de lokale Python-referentie geslaagd. `preview.html` is alleen een illustratie van de kop, geen live Nest-scherm.

**Nog niet op de Pi/Nest toegepast.** De bestaande SSH-aanmelding wordt geweigerd. Een GitHub-branch is geen bewijs dat de Nest is bijgewerkt.
