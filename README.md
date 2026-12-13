# PuzzleIsYou

Ein Generator für Wort-Regel-Rätsel auf einem Raster. Wörter wie `FLOWER IS WIN` bilden Regeln. Man schiebt die Wörter herum und ändert so die Regeln.

Der Generator baut zufällige Rätsel und löst sie. Er behält die interessantesten und räumt sie danach auf: Jede Wand und jedes Wort, das das Rätsel nicht braucht, wird wieder entfernt.

## Regeln

- Sätze werden von links nach rechts oder von oben nach unten gelesen.
- `NOUN IS PROPERTY` gibt allen Objekten dieser Art die Eigenschaft.
- `NOUN IS NOUN` verwandelt sie. Die erste solche Regel gilt, und `X IS X` schützt vor Verwandlung.
- Eigenschaften:
  - `YOU`: bewegt sich mit den Pfeiltasten.
  - `WIN`: Steht etwas, das YOU ist, darauf, ist das Rätsel gewonnen.
  - `STOP`: blockiert.
  - `PUSH`: wird geschoben.
- Wörter lassen sich immer schieben.
- Ist nichts mehr YOU, ist das Rätsel verloren.

## Dateien

| Datei | Inhalt |
|---|---|
| `engine.py` | Regeln und Löser (zählt Schübe wie ein Sokoban-Löser) |
| `generate.py` | Generator, Bewertung und Aufräumen |
| `jobs.json` | Aufträge für GitHub Actions |
| `results/` | Ergebnisse, eine JSON-Datei je Auftrag und Lauf |

## Lokal starten

```
python generate.py --minutes 10 --out test --size 6x5-8x7 --min-pushes 6
```

Alle Optionen stehen oben in `generate.py`.

## Auf GitHub laufen lassen

`jobs.json` ändern und hochladen. Um mit denselben Aufträgen nur neu zu rechnen, reicht es, `run` um eins zu erhöhen. Jeder Eintrag läuft auf einem eigenen Rechner, `minutes` gilt für alle. Danach werden die Ergebnisse automatisch nach `results/` committet. Von Hand geht es über Actions → „Generate puzzles“ → „Run workflow“.

## Ergebnisformat

Jedes Rätsel enthält:

| Feld | Bedeutung |
|---|---|
| `width`, `height` | Größe des Rasters |
| `map` | Zeilen mit Kürzeln: zwei Buchstaben für Wörter, ein Zeichen für Objekte, `.` für leer |
| `legend` | Was jedes Kürzel bedeutet |
| `solution` | Lösung als Zugfolge aus R/L/U/D |
| `pushes` | Wie viele Schübe die kürzeste Lösung braucht |
| `dead` | Anteil der Stellungen, aus denen man nicht mehr gewinnen kann |
| `rule_changes` | Wie oft sich die Regeln beim Lösen ändern |
| `score` | Gesamtbewertung |
| `recipe` | Die Grundidee des Rätsels |
