import { useState } from 'preact/hooks';
import { explain } from '../services/http';
import { fetchFtp } from '../services/intervals';
import { saveSettings, settings, Settings } from '../services/settings';
import { startLogin } from '../services/strava';
import { Header } from './parts';
import { changed, state, useApp } from './state';

export function SettingsView() {
  useApp();
  const [icu, setIcu] = useState<{ ok: boolean; text: string } | null>(null);
  const save = (p: Partial<Settings>) => { saveSettings(p); changed(); };
  const testIcu = async () => {
    setIcu({ ok: true, text: 'Verbindung wird geprüft' });
    try { setIcu({ ok: true, text: `Verbunden, FTP ${await fetchFtp()} W` }); } catch (e) { setIcu({ ok: false, text: explain(e, 'intervals.icu') }); }
    changed();
  };
  const login = () => {
    state.stravaError = null;
    startLogin().catch(e => { state.stravaError = explain(e, 'Strava'); changed(); });
  };
  const text = (key: 'icuKey' | 'stravaId' | 'stravaSecret', label: string, secret: boolean) => {
    const common = {
      autocomplete: 'off', spellcheck: false, value: settings[key],
      onChange: (e: { currentTarget: HTMLInputElement }) => save({ [key]: e.currentTarget.value.trim() }),
    };
    return <label>{label}{secret ? <input type="password" {...common} /> : <input type="text" inputMode="numeric" {...common} />}</label>;
  };
  return (
    <main class="scroll">
      <Header title="Einstellungen" />
      <div class="settings">
        <section>
          <h2>intervals.icu</h2>
          <p>Den API-Schlüssel findest du bei intervals.icu in den Einstellungen unter „Developer Settings“.</p>
          {text('icuKey', 'API-Schlüssel', true)}
          <button disabled={!settings.icuKey} onClick={() => void testIcu()}>Verbindung prüfen</button>
          {icu && <p class={icu.ok ? '' : 'error'}>{icu.text}</p>}
        </section>
        <section>
          <h2>Strava</h2>
          {settings.strava ? (
            <>
              <p>Verbunden{settings.strava.athlete ? ` als ${settings.strava.athlete}` : ''}. Beendete Einheiten werden automatisch hochgeladen.</p>
              <button onClick={() => save({ strava: null })}>Verbindung trennen</button>
            </>
          ) : (
            <>
              <p>Lege unter strava.com/settings/api eine eigene Anwendung an und trage dort als Callback-Domain „localhost“ ein.</p>
              {text('stravaId', 'Client-ID', false)}
              {text('stravaSecret', 'Client-Secret', true)}
              <button disabled={!settings.stravaId || !settings.stravaSecret} onClick={login}>Mit Strava verbinden</button>
            </>
          )}
          {state.stravaError && <p class="error">{state.stravaError}</p>}
        </section>
        <section>
          <h2>Drehmoment-Modus</h2>
          <label>Trittfrequenz ohne Vorgabe (U/min)
            <input type="number" min={50} max={130} value={settings.defaultCadence}
              onChange={e => { const v = Math.round(+e.currentTarget.value); if (v >= 50 && v <= 130) save({ defaultCadence: v }); else e.currentTarget.value = String(settings.defaultCadence); }} /></label>
          <p>Der Widerstand bleibt gleich, egal wie schnell du trittst. Beispiel: Ein Ziel von 200 W bei 80 U/min ergibt 250 W bei 100 U/min. Gibt die Einheit eine Trittfrequenz vor, gilt diese.</p>
        </section>
        <section>
          <h2>Demobetrieb</h2>
          <p>Simuliert Trainer, Brustgurt und Trainingsplan. Demofahrten werden nie hochgeladen.</p>
          <button onClick={() => { save({ demo: !settings.demo }); location.reload(); }}>{settings.demo ? 'Demobetrieb beenden' : 'Demobetrieb starten'}</button>
        </section>
      </div>
    </main>
  );
}
