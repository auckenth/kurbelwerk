import { useState } from 'preact/hooks';
import { explain } from '../services/http';
import { fetchFtp } from '../services/intervals';
import { saveSettings, settings, Settings } from '../services/settings';
import { startLogin } from '../services/strava';
import { applyLanguage, LANGUAGE_NAMES, T } from '../i18n';
import { Header } from './parts';
import { changed, refresh, state, useApp } from './state';

export function SettingsView() {
  useApp();
  const [icu, setIcu] = useState<{ ok: boolean; text: string } | null>(null);
  const save = (p: Partial<Settings>) => { saveSettings(p); changed(); };
  const testIcu = async () => {
    setIcu({ ok: true, text: T.settings.checking });
    try { setIcu({ ok: true, text: T.settings.checked(await fetchFtp()) }); } catch (e) { setIcu({ ok: false, text: explain(e, 'intervals.icu') }); }
    changed();
  };
  const setLanguage = (language: string) => {
    saveSettings({ language });
    applyLanguage();
    // Stored messages are still in the previous language.
    setIcu(null);
    state.stravaError = null;
    if (state.planError) { state.planError = null; void refresh(); }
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
      <Header title={T.settings.title} />
      <div class="settings">
        <section>
          <h2>intervals.icu</h2>
          <p>{T.settings.icuHelp}</p>
          {text('icuKey', T.settings.apiKey, true)}
          <button disabled={!settings.icuKey} onClick={() => void testIcu()}>{T.settings.check}</button>
          {icu && <p class={icu.ok ? '' : 'error'}>{icu.text}</p>}
        </section>
        <section>
          <h2>Strava</h2>
          {settings.strava ? (
            <>
              <p>{T.settings.stravaConnected(settings.strava.athlete)}</p>
              <button onClick={() => save({ strava: null })}>{T.settings.disconnect}</button>
            </>
          ) : (
            <>
              <p>{T.settings.stravaHelp}</p>
              {text('stravaId', T.settings.clientId, false)}
              {text('stravaSecret', T.settings.clientSecret, true)}
              <button disabled={!settings.stravaId || !settings.stravaSecret} onClick={login}>{T.settings.stravaConnect}</button>
            </>
          )}
          {state.stravaError && <p class="error">{state.stravaError}</p>}
        </section>
        <section>
          <h2>{T.settings.torque}</h2>
          <label>{T.settings.defaultCadence}
            <input type="number" min={50} max={130} value={settings.defaultCadence}
              onChange={e => { const v = Math.round(+e.currentTarget.value); if (v >= 50 && v <= 130) save({ defaultCadence: v }); else e.currentTarget.value = String(settings.defaultCadence); }} /></label>
          <p>{T.settings.torqueHelp}</p>
        </section>
        <section>
          <h2>{T.settings.language}</h2>
          <select aria-label={T.settings.language} value={settings.language} onChange={e => setLanguage(e.currentTarget.value)}>
            <option value="auto">{T.settings.automatic}</option>
            {Object.entries(LANGUAGE_NAMES).map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}
          </select>
        </section>
      </div>
    </main>
  );
}
