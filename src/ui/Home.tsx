import { plannedTss } from '../core/session';
import { duration, Workout } from '../core/workout';
import { dayOffset, FIRST_WEEK, LAST_WEEK, localDate, mondayOffset } from '../services/intervals';
import { settings } from '../services/settings';
import { Icon } from './Icon';
import { clock, Preview, SensorButton } from './parts';
import { changed, completeRide, go, openWorkout, removeRide, state, useApp } from './state';

const WEEKS = 2;
const hours = (s: number) => `${Math.floor(s / 3600)}:${String(Math.round(s / 60) % 60).padStart(2, '0')} h`;

function Card({ w }: { w: Workout }) {
  return (
    <button class="card" onClick={() => openWorkout(w)}>
      <span class="card-name" lang="de">{w.name}</span>
      <span class="card-meta"><span>{hours(Math.round(duration(w) / 60) * 60)}</span><span>{Math.round(w.load ?? plannedTss(w))} TSS</span></span>
      <Preview workout={w} />
    </button>
  );
}

function WeekNav() {
  const first = dayOffset(mondayOffset(state.week)), last = dayOffset(mondayOffset(state.week + WEEKS - 1) + 6);
  const month = (d: Date) => d.toLocaleDateString('de', { month: 'short' });
  const label = `${first.getDate()}. ${first.getMonth() === last.getMonth() ? '' : month(first)} bis ${last.getDate()}. ${month(last)}`;
  const set = (week: number) => { state.week = week; changed(); };
  return (
    <div class="week-nav">
      <button class="round quiet" aria-label="Eine Woche zurück" disabled={state.week <= FIRST_WEEK} onClick={() => set(state.week - 1)}><Icon name="back" /></button>
      <h2>{label}</h2>
      <button class="round quiet" aria-label="Eine Woche vor" disabled={state.week + WEEKS - 1 >= LAST_WEEK} onClick={() => set(state.week + 1)}><Icon name="forward" /></button>
      {state.week !== 0 && <button class="quiet" onClick={() => set(0)}>Heute</button>}
    </div>
  );
}

export function Home() {
  const { plan, loading, planError, rides, week } = useApp();
  const stale = rides.find(r => !r.finished);
  const failed = rides.filter(r => r.finished && Object.values(r.uploads).some(u => u.state === 'error')).length;
  const setup = !settings.icuKey && !settings.demo;
  const monday = mondayOffset(week);
  return (
    <main class="home">
      <header class="bar">
        <h1>Kurbelwerk</h1>
        <span class="ftp">FTP <b>{settings.ftp} W</b>{!settings.ftpSynced && !settings.demo && ' (Standardwert)'}</span>
        <div class="grow" />
        {!setup && <WeekNav />}
        <div class="grow" />
        <SensorButton role="trainer" />
        <SensorButton role="heart" />
        <button class="round" aria-label={failed ? `Fahrten, ${failed} nicht hochgeladen` : 'Fahrten'} onClick={() => go({ name: 'rides' })}>
          <Icon name="rides" />{failed > 0 && <span class="badge">{failed}</span>}</button>
        <button class="round" aria-label="Einstellungen" onClick={() => go({ name: 'settings' })}><Icon name="settings" /></button>
      </header>
      {stale && (
        <div class="notice">
          <span class="grow">„{stale.name}“ wurde nicht beendet ({clock(stale.samples.length)} aufgezeichnet).</span>
          <button class="quiet" onClick={() => void removeRide(stale.id)}>Verwerfen</button>
          <button class="primary" onClick={() => void completeRide(stale)}>Speichern und hochladen</button>
        </div>
      )}
      {planError && <div class="notice error"><span class="grow">{planError}{plan && ' Angezeigt wird der zuletzt geladene Plan.'}</span></div>}
      {setup ? (
        <section class="empty">
          <h2>Trainingsplan verbinden</h2>
          <p>Hinterlege deinen API-Schlüssel von intervals.icu. Danach erscheinen deine geplanten Einheiten hier im Kalender.</p>
          <button class="primary" onClick={() => go({ name: 'settings' })}>Einstellungen öffnen</button>
        </section>
      ) : (
        <div class="calendar" aria-busy={loading}>
          {Array.from({ length: 7 }, (_, i) => (
            <span class="weekday" key={i}>{dayOffset(monday + i).toLocaleDateString('de', { weekday: 'short' })}</span>
          ))}
          {Array.from({ length: WEEKS * 7 }, (_, i) => {
            const offset = monday + i, day = dayOffset(offset), date = localDate(day);
            const list = plan?.workouts.filter(w => w.date === date) ?? [];
            const plain = plan?.unstructured.filter(w => w.date === date) ?? [];
            return (
              <section class={`day ${offset === 0 ? 'today' : offset < 0 ? 'past' : ''}`} key={date}
                aria-label={day.toLocaleDateString('de', { weekday: 'long', day: 'numeric', month: 'long' })}>
                <span class="date">{offset === 0 ? `Heute, ${day.getDate()}.` : day.getDate() === 1 ? day.toLocaleDateString('de', { day: 'numeric', month: 'short' }) : `${day.getDate()}.`}</span>
                <div class="day-list">
                  {list.map(w => <Card key={w.id} w={w} />)}
                  {plain.map(p => <p class="plain" key={p.name}>{p.name}<br />nicht steuerbar</p>)}
                  {offset === 0 && !list.length && !plain.length && <p class="plain">{plan ? 'Keine Einheit' : 'Plan wird geladen'}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
