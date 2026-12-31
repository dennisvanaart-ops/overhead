# Rustige Nest-kop en klokmarges

Op verzoek van Dennis: behoud de grote klok van 80 px, geef hem meer afstand tot de boven- en rechterrand en verwijder overbodige teksten.

De patch past alleen de gekende actuele Pi-renderer met de 80px-klok aan. Haal de actieve gekoppelde renderer eerst op en controleer de Docker-mount. Pas nooit een oudere volledige renderer over de huidige versie heen toe.

- Klok: rechteranker 976, baseline 82, grootte 80 px; plaats/straal links op x28.
- Appnaam, permanent Live ADS-B-label, bronnaam, statusstip en scheidingslijn weg.
- Bij verouderde gegevens blijft de leeftijd/waarschuwing zichtbaar. Bij laden, fout of leegte blijft één hoofdstatus; de decoratieve rustkop en herhaalde uitleg vervallen. Alleen bij vliegtuigen buiten de selectie blijft de tikaanwijzing.
- Vluchtgegevens, kaart, automatische koffie/Overhead-wisseling en Brew-by-Weight ongewijzigd.
- De kaartlaagtest controleert nu de behouden plaats/straaltekst in plaats van de verwijderde appnaam.

Controleer herkenning, idempotentie, Python-compilatie en de volledige ingebouwde rooktest met hetzelfde Docker-image vóór toepassing. Maak een reserve en controleer na herstart dat de container exact de gewijzigde renderer leest. Gebruik de omkeerbare installatieprocedure uit ../clock-2x/enlarge_clock.py. Geen Railway-deploy; geen machine- of malercommando's. Fysieke visuele controle blijft een aparte stap.

De patch bevat geen tokens, toegang, persoonsgegevens of ingebedde privérenderer.
