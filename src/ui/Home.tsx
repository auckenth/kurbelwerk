import { duration, Workout } from '../core/workout';
import { plannedTss } from '../core/session';
import { dayOffset, localDate } from '../services/intervals';
import { settings } from '../services/settings';
import { clock, Preview, SensorButton } from './parts';
import { completeRide, go, openWorkout, removeRide, useApp } from './state';

const dayName = (n: number) => n === 0 ? 'Heute' : n === 1 ? 'Morgen' : dayOffset(n).toLocaleDateString('de', { weekday: 'long' });

function Card({ w }: { w: Workout }) {
  return (
    <button class="card" onClick={() => openWorkout(w)}>
      <Preview workout={w} />
      <span class="card-name">{w.name}</span>
      <span class="card-meta"><span>{clock(duration(w))}</span><span>{Math.round(w.load ?? plannedTss(w))} TSS</span></span>
    </button>
  );
}

export function Home() {
  const { plan, loading, planError, rides } = useApp();
  const stale = rides.find(r => !r.finished);
  const failed = rides.filter(r => r.finished && Object.values(r.uploads).some(u => u.state === 'error')).length;
  const setup = !settings.icuKey && !settings.demo;
  return (
    <main class="home">
      <header class="bar">
        <h1 class="brand">Kurbelwerk</h1>
        <span class="ftp"><b>{settings.ftp} W</b> FTP{!settings.ftpSynced && !settings.demo && ' (Standardwert)'}</span>
        <div class="grow" />
        <SensorButton role="trainer" />
        <SensorButton role="heart" />
        <button onClick={() => go({ name: 'rides' })}>Fahrten{failed > 0 && <span class="badge">{failed}</span>}</button>
        <button onClick={() => go({ name: 'settings' })}>Einstellungen</button>
      </header>
      {stale && (
        <div class="notice">
          <span class="grow">„{stale.name}“ wurde nicht beendet ({clock(stale.samples.length)} aufgezeichnet).</span>
          <button onClick={() => void removeRide(stale.id)}>Verwerfen</button>
          <button class="primary" onClick={() => void completeRide(stale)}>Speichern und hochladen</button>
        </div>
      )}
      {planError && <div class="notice error"><span class="grow">{planError}{plan && ' Angezeigt wird der zuletzt geladene Plan.'}</span></div>}
      {setup ? (
        <section class="empty">
          <h2>Trainingsplan verbinden</h2>
          <p>Hinterlege deinen API-Schlüssel von intervals.icu. Danach erscheinen hier die Einheiten für heute und die nächsten zwei Tage.</p>
          <button class="primary" onClick={() => go({ name: 'settings' })}>Einstellungen öffnen</button>
        </section>
      ) : (
        <div class="days">
          {[0, 1, 2].map(n => {
            const date = localDate(dayOffset(n));
            const list = plan?.workouts.filter(w => w.date === date) ?? [];
            const plain = plan?.unstructured.filter(w => w.date === date) ?? [];
            return (
              <section class="day" key={date}>
                <h2>{dayName(n)} <small>{dayOffset(n).toLocaleDateString('de', { day: 'numeric', month: 'long' })}</small></h2>
                <div class="day-list">
                  {list.map(w => <Card key={w.id} w={w} />)}
                  {plain.map(p => <p class="plain" key={p.name}><b>{p.name}</b><br />Ohne Leistungsvorgaben, daher nicht steuerbar.</p>)}
                  {!list.length && !plain.length && <p class="plain">{loading || !plan ? 'Plan wird geladen' : 'Keine Radeinheit geplant'}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
