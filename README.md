# Low Poly Racer

Ein 3D-Rennspiel für den Browser im Stil von **Kenneys „Starter Kit Racing“**: Low-Poly-Trucks und ein Motorrad fahren auf Rundkursen aus **Streckenkacheln**, umgeben von **realistischer Natur** (Gras, Blumen, Bäume, Wasser, Licht und Schatten). Läuft auf **PC und Handy** und hat einen **Multiplayer für bis zu 8 Spieler**, der ohne eigenen Server funktioniert. Das Spiel ist so gebaut, dass du es kostenlos über **GitHub Pages** hosten kannst.

## Was drin ist

- **Kenneys System:** Die Strecken werden wie die GridMap im Kit aus Kacheln gelegt (Gerade, 90°-Kurve, Start/Ziel mit Torbogen). Dazu kommen Kenneys Bodenwellen und Zeltplätze.
- Jede Strecken-Nr. (1–99999) ist ein eigener Kurs. **Nr. 0** ist der **Original-Kurs aus dem Starter Kit**.
- **Fahrzeuge aus dem Kit:** Pickup, Rancher, Surfer, Kombi und Motorrad, jeweils in 10 Farben umfärbbar.
- **Fahrphysik wie im Kit:** Das Gas stellt eine Fahrstufe ein, das Fahrzeug dreht schnell und rutscht um die Ecken. Lange Drifts laden einen Boost auf.
- **Kenney-Kamera:** feste Schrägansicht von oben, die beim schnellen Fahren herauszoomt. Alternativ Verfolger-, Hoch- und Nahkamera.
- Kenneys Sounds für Motor, Reifenquietschen und Aufprall, dazu die typischen Rauchwolken.
- 5 Welten: Blumenwiese, Tropenstrand, Herbstwald, Winterland, Canyon.
- Tag, Abend oder Nacht (mit Scheinwerfern und Laternen). Wetter: klar, Regen, Gewitter, Schnee, Schneesturm oder Nebel, jeweils mit eigenen Effekten.
- KI-Gegner, Runden- und Bestzeiten, Minimap, Ergebnisliste.
- Touch-Steuerung mit **Richtungs-Joystick** (oder Pfeiltasten/Schieberegler), Auto-Gas, Lenkhilfe und Vibration. Dazu Tastatur und Controller.
- Die Grafikqualität passt sich automatisch an das Gerät an (Niedrig/Mittel/Hoch, dazu dynamische Auflösung).

## Auf GitHub veröffentlichen (GitHub Pages)

1. Melde dich bei [github.com](https://github.com) an (oder lege ein kostenloses Konto an).
2. Klicke oben rechts auf **+** → **New repository**. Gib einen Namen ein, z. B. `low-poly-racer`, wähle **Public** und klicke auf **Create repository**.
3. Entpacke die ZIP-Datei auf deinem Computer.
4. Klicke im neuen Repository auf **uploading an existing file** (oder **Add file → Upload files**). Ziehe **den Inhalt** des entpackten Ordners in das Fenster, also `index.html` und die Ordner `assets`, `css`, `js`, `kenney`, `lib` usw., nicht den äußeren Ordner selbst. Danach unten auf **Commit changes** klicken.
5. Gehe im Repository auf **Settings → Pages**. Wähle bei **Source** die Option **Deploy from a branch**, bei **Branch** `main` und `/ (root)`, und klicke auf **Save**.
6. Nach 1–2 Minuten ist das Spiel online unter:
   `https://DEIN-GITHUB-NAME.github.io/low-poly-racer/`

Diesen Link kannst du an Freunde schicken. Er funktioniert auf PC, Tablet und Handy.

> Tipp fürs Handy: Öffne den Link und wähle im Browser-Menü **„Zum Home-Bildschirm hinzufügen“**. Dann startet das Spiel wie eine App im Vollbild.

## Multiplayer

1. Ein Spieler tippt auf **Multiplayer → Raum erstellen** und bekommt einen 5-stelligen **Raum-Code**.
2. Mit **Link kopieren** oder **Teilen** schickt er den Einladungslink an die anderen. Alternativ geben sie den Code unter **Multiplayer → Beitreten** ein.
3. Der Host stellt Welt, Tageszeit, Wetter, Runden, KI-Gegner und Strecke ein und startet das Rennen.

**So funktioniert es:** GitHub Pages kann nur Dateien ausliefern und keinen Spielserver betreiben. Darum verbinden sich die Geräte direkt miteinander (WebRTC über die Bibliothek [PeerJS](https://peerjs.com)). Nur zum Finden der Mitspieler wird kurz der kostenlose öffentliche PeerJS-Vermittlungsserver benutzt. Die Spieldaten selbst laufen direkt zwischen den Geräten, der Host ist dabei der Mittelpunkt.

**Wenn das Verbinden nicht klappt:**
- Manche Firmen-, Schul- oder Hotelnetze blockieren WebRTC. Probiere es dann im WLAN zu Hause oder über mobile Daten.
- Alle Spieler müssen dieselbe Version des Spiels öffnen (gleicher Link).
- Ist der öffentliche PeerJS-Server einmal überlastet, kannst du einen eigenen betreiben: Auf einem Server mit Node.js `npx peer --port 9000` starten und in `js/config.js` bei `PEER_SERVER` z. B. `{ host: 'dein-server.de', port: 443, path: '/', secure: true }` eintragen.

## Steuerung

| Aktion | PC | Controller | Handy |
|---|---|---|---|
| Gas / Bremse (Rückwärts) | W / S oder ↑ / ↓ | RT / LT | Auto-Gas, BREMSE |
| Lenken | A / D oder ← / → | linker Stick | Joystick links |
| Driften | Leertaste | B | DRIFT |
| Kamera wechseln | C | Y | Pause-Menü |
| Zurück auf die Strecke | R | Back | – |
| Pause | Esc oder P | Start | Pause-Taste oben rechts |
| Ton an/aus | M | – | Einstellungen |

**Handy-Joystick:** Setze den Daumen irgendwo auf die linke Bildschirmhälfte und ziehe in die Richtung, in die das Fahrzeug auf dem Bildschirm fahren soll. Es lenkt dann selbst dorthin, egal wie es gerade steht. Wer lieber klassisch links/rechts lenkt, stellt unter **Einstellungen → Handy-Steuerung** auf Pfeiltasten oder Schieberegler um.

## Lokal testen

Weil das Spiel JavaScript-Module nutzt, funktioniert ein Doppelklick auf `index.html` nicht. Starte im Projektordner einen kleinen Webserver, zum Beispiel:

```bash
python3 -m http.server 8000
```

Dann im Browser `http://localhost:8000` öffnen.

## Anpassen

- `js/config.js`: Fahrzeuge (Tempo, Beschleunigung, Grip, Drehrate), Farben, Kachelgröße, Welten, Tageszeiten, Wetter und Grafikstufen.
- `js/track.js`: Streckengenerator. Der Original-Kurs steht dort als Liste von Rasterzellen (`KENNEY_CELLS`). So kannst du auch eigene Kurse eintragen.
- `tools/make_textures.py`: erzeugt die Landschafts-Texturen in `assets/` neu (benötigt Python mit `numpy`, `opencv-python` und `pillow`).

## Dateien

```
index.html            Startseite mit Menüs und HUD
css/style.css         Aussehen der Oberfläche
js/main.js            Start, Renderer, Bloom-Effekt
js/game.js            Spielablauf, Einzelspieler, Multiplayer-Logik
js/kenney.js          lädt Kenneys Modelle, färbt Fahrzeuge um, Vorschaubilder
js/track.js           Kachel-Streckengenerator, Kollisionsdaten, Kachel-Meshes
js/world.js           Gelände, Wasser, Himmel, Licht, Pflanzen, Deko
js/car.js             Fahrzeuge und Fahrphysik (nach Kenneys vehicle.gd)
js/camera.js          Kenney-Kamera und weitere Kameras
js/ai.js              KI-Fahrer
js/weather.js         Regen, Gewitter, Schnee, Nebel, Blätter, Glühwürmchen …
js/screenfx.js        Tropfen und Frost auf dem Bildschirm
js/vegetation.js      Bäume, Gras, Felsen
js/effects.js         Rauch, Funken, Reifenspuren
js/net.js             Multiplayer (PeerJS)
js/ui.js, input.js, audio.js, assets.js, util.js
kenney/               Modelle, Textur, Sounds und Rauch-Sprite aus dem Starter Kit Racing
lib/                  three.js und PeerJS (lokal eingebunden)
assets/               Landschafts-Texturen (prozedural erzeugt)
```

## Lizenzen

- Fahrzeuge, Streckenkacheln, Sounds und Rauch-Sprite: [Kenney – Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing), **CC0** (gemeinfrei, siehe `kenney/LICENSE.txt`). Die Fahrphysik und Kamera sind an den MIT-lizenzierten Code des Kits angelehnt.
- [three.js](https://threejs.org) – MIT-Lizenz (`lib/three-LICENSE.txt`)
- [PeerJS](https://peerjs.com) – MIT-Lizenz (`lib/peerjs-LICENSE.txt`)
- Die Landschafts-Texturen wurden mit `tools/make_textures.py` selbst erzeugt und dürfen frei verwendet werden.
