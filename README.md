# Kurbelwerk

Android-App (Capacitor, TypeScript, Preact) zum Fahren geplanter Einheiten von intervals.icu auf einem FTMS-Rollentrainer.

## Einrichten

1. **intervals.icu**: API-Schlüssel aus den Einstellungen („Developer Settings“) in der App eintragen.
2. **Strava**: unter <https://www.strava.com/settings/api> eine eigene Anwendung anlegen (setzt ein Strava-Abo voraus), Callback-Domain `localhost`. Client-ID und Client-Secret in der App eintragen und verbinden.
3. **Sensoren**: auf dem Startbildschirm Rollentrainer bzw. HF-Sensor antippen und koppeln. Danach verbindet die App selbst.

Zugangsdaten liegen nur im privaten Speicher der App, nicht im Projekt.

## Entwickeln

```powershell
npm run dev          # im Browser; Einstellungen > Demobetrieb simuliert Sensoren und Plan
npm test             # Ablauf, Regelung, Bluetooth-Formate, FIT-Datei, Uploads
npm run android:apk  # braucht JDK 21 und Android SDK (Plattform 37)
```

Java und SDK liegen auf diesem Rechner unter `dev-tools`. Vor dem APK-Build im selben Terminal setzen:

```powershell
$env:JAVA_HOME = (Get-Item "$HOME\dev-tools\jdk\jdk-21*").FullName
```

Die APK liegt danach unter `android/app/build/outputs/apk/debug/`.

## Verhalten

- **ERG**: Der Trainer bekommt die Zielleistung und hält sie unabhängig von der Trittfrequenz.
- **SIM, Steigung**: Die App schätzt den Gang aus Geschwindigkeit und Trittfrequenz, berechnet die Steigung, bei der das Ziel bei der Referenztrittfrequenz anliegt, und regelt Modellfehler des Trainers langsam aus.
- **SIM, Leistungskurve**: Ersatz für Trainer mit ungenauer Simulation. Das ERG-Ziel folgt der Trittfrequenz.
- **FTP-Anpassung** ändert nur die Ziele der restlichen Einheit. TSS rechnet weiter mit der FTP von intervals.icu.
- **Start und Pause** folgen dem Treten: Steht die Kurbel drei Sekunden, pausiert die Einheit, beim Weitertreten läuft sie weiter. Eine gedrückte Pause bleibt, bis Start gedrückt wird. Nach dem Plan läuft die Aufzeichnung mit 50 % FTP weiter, bis die Einheit beendet wird.
- **DFA α1** wird alle 5 s aus den letzten zwei Minuten RR-Intervallen berechnet (Boxgrößen 4 bis 16) und beginnt nach einer Pause neu. Die Grenzen 0,75 und 0,5 sind übliche Richtwerte, keine persönlichen Schwellen.
- Fahrten werden alle 15 s lokal gesichert. Fehlgeschlagene Uploads werden beim nächsten Start wiederholt.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/core` | Trainingsmodell, Ablauf, Kennzahlen, Widerstandsregelung |
| `src/ble` | Bluetooth-Formate, Verbindungen, Simulator |
| `src/services` | intervals.icu, Strava, FIT-Export, Speicher |
| `src/ui` | Oberfläche |
