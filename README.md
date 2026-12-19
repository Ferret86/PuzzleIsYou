# PuzzleIsYou

Ein Generator für Wort-Regel-Rätsel auf einem Raster. Wörter wie `FLOWER IS WIN` bilden Regeln. Man schiebt die Wörter herum und ändert so die Regeln.

Der Generator beginnt mit einem einfachen lösbaren Brett und verändert es Schritt für Schritt, bis ein kluges Rätsel daraus wird. Am Ende entfernt er alles, was das Rätsel nicht braucht.

## Was ein kluges Rätsel ist

Lange Lösungen zählen wenig. Entscheidend sind **nötige Ideen**: Eine Regel zählt nur, wenn das Rätsel ohne sie gar nicht zu gewinnen ist. Das wird an allen erreichbaren Stellungen geprüft. Zu den Ideen gehören:

- eine Regel bilden (zusätzlich belohnt, wenn man sie später wieder auflösen muss)
- eine vorhandene Regel zerstören
- eine Brücke ins Wasser bauen
- etwas schmelzen lassen

Pluspunkte gibt es außerdem für Sackgassen und für Abwechslung beim Schieben, Abzüge für viele Teile und für unübersichtlich viele Stellungen.

## Regeln

- Sätze werden von links nach rechts oder von oben nach unten gelesen: `NOUN (AND NOUN)* IS [NOT] WORD (AND [NOT] WORD)*`.
- `NOUN IS PROPERTY` gibt allen Objekten dieser Art die Eigenschaft, `NOT` nimmt sie weg und hat Vorrang.
- `NOUN IS NOUN` verwandelt sie. Die erste solche Regel gilt, und `X IS X` schützt vor Verwandlung.
- Eigenschaften:
  - `YOU`: bewegt sich mit den Pfeiltasten.
  - `WIN`: Steht etwas, das YOU ist, darauf, ist das Rätsel gewonnen.
  - `STOP`: blockiert.
  - `PUSH`: wird geschoben.
  - `SINK`: Was ins Wasser fällt, bleibt als begehbare Brücke liegen. Der Held ist dort verloren, das Wasser bleibt. Bei allem anderen als Wasser verschwinden beide.
  - `DEFEAT`: Was YOU ist und es berührt, ist verloren.
  - `HOT` und `MELT`: Was MELT ist, verschwindet auf einem Feld mit etwas, das HOT ist. Heißes darf auch in ein Feld, das nur etwas Schmelzendes versperrt.
- Wörter lassen sich immer schieben und schwimmen auf dem Wasser.
- Ist nichts mehr YOU, ist das Rätsel verloren.

## Dateien

| Datei | Inhalt |
|---|---|
| `engine.js` | Regeln und Löser (zählt Schübe wie ein Sokoban-Löser) |
| `generate.js` | Suche, Bewertung und Aufräumen |
| `decoys.js` | Legt falsche Fährten in fertige Rätsel, ohne eine Abkürzung zu öffnen |
| `recheck.js` | Bewertet gespeicherte Rätsel neu, nachdem sich Regeln oder Bewertung geändert haben |
| `jobs.json` | Aufträge für GitHub Actions |
| `results/` | Ergebnisse, eine JSON-Datei je Auftrag und Lauf |

## Lokal starten

Nötig ist nur Node.js ab Version 18.

```
node generate.js --minutes 10 --out test --need water,and --size 8x7-10x8
```

Alle Optionen stehen oben in `generate.js`.

## Auf GitHub laufen lassen

`jobs.json` ändern und hochladen. Um mit denselben Aufträgen nur neu zu rechnen, reicht es, `run` um eins zu erhöhen. Jeder Eintrag läuft auf einem eigenen Rechner, `minutes` gilt für alle. Danach werden die Ergebnisse automatisch nach `results/` committet. Von Hand geht es über Actions → „Generate puzzles“ → „Run workflow“.

## Ergebnisformat

| Feld | Bedeutung |
|---|---|
| `width`, `height` | Größe des Rasters |
| `map` | Zeilen mit Kürzeln: Wörter aus zwei Buchstaben oder `&`, Objekte aus einem Zeichen, `.` für leer |
| `legend` | Was jedes Kürzel bedeutet |
| `ideas` | Die nötigen Ideen |
| `solution` | Lösung als Zugfolge aus R/L/U/D |
| `pushes` | Wie viele Schübe die kürzeste Lösung braucht |
| `switches` | Wie oft man dabei das Wort oder die Richtung wechselt |
| `dead` | Anteil der Stellungen, aus denen man nicht mehr gewinnen kann |
| `positions` | Anzahl der erreichbaren Stellungen |
| `score` | Gesamtbewertung |

Die Dateien `*_r2.json` stammen vom früheren Generator und haben noch das alte Format.
