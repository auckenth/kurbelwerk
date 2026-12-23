import { plannedTss } from '../core/session';
import { duration, Workout } from '../core/workout';
import { dayOffset, FIRST_WEEK, LAST_WEEK, localDate, mondayOffset } from '../services/intervals';
import { canResume } from '../services/rides';
import { settings } from '../services/settings';
import { locale, T } from '../i18n';
import { Icon } from './Icon';
import { clock, Preview, SensorButton } from './parts';
import { changed, completeRide, go, openWorkout, removeRide, resumeRide, state, useApp } from './state';

const WEEKS = 2;
const hours = (s: number) => `${Math.floor(s / 3600)}:${String(Math.round(s / 60) % 60).padStart(2, '0')} h`;

function Card({ w }: { w: Workout }) {
  return (
    <button class="card" onClick={() => openWorkout(w)}>
      <span class="card-name" lang={locale}>{w.name}</span>
      <span class="card-meta"><span>{hours(Math.round(duration(w) / 60) * 60)}</span><span>{Math.round(w.load ?? plannedTss(w))} TSS</span></span>
      <Preview workout={w} />
    </button>
  );
}

function WeekNav() {
  const first = dayOffset(mondayOffset(state.week)), last = dayOffset(mondayOffset(state.week + WEEKS - 1) + 6);
  const label = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).formatRange(first, last);
  const set = (week: number) => { state.week = week; changed(); };
  return (
    <div class="week-nav">
      <button class="round quiet" aria-label={T.home.previousWeek} disabled={state.week <= FIRST_WEEK} onClick={() => set(state.week - 1)}><Icon name="back" /></button>
      <h2>{label}</h2>
      <button class="round quiet" aria-label={T.home.nextWeek} disabled={state.week + WEEKS - 1 >= LAST_WEEK} onClick={() => set(state.week + 1)}><Icon name="forward" /></button>
      {state.week !== 0 && <button class="quiet" onClick={() => set(0)}>{T.home.today}</button>}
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
        <span class="ftp">FTP <b>{settings.ftp} W</b>{!settings.ftpSynced && !settings.demo && ` ${T.home.defaultFtp}`}</span>
        <div class="grow" />
        {!setup && <WeekNav />}
        <div class="grow" />
        <SensorButton role="trainer" />
        <SensorButton role="heart" />
        <button class="round" aria-label={failed ? T.home.ridesFailed(failed) : T.home.rides} onClick={() => go({ name: 'rides' })}>
          <Icon name="rides" />{failed > 0 && <span class="badge">{failed}</span>}</button>
        <button class="round" aria-label={T.home.settings} onClick={() => go({ name: 'settings' })}><Icon name="settings" /></button>
      </header>
      {stale && (
        <div class="notice">
          <span class="grow">{T.home.unfinished(stale.name, clock(stale.samples.length))}</span>
          <button class="quiet" onClick={() => void removeRide(stale.id)}>{T.discard}</button>
          <button class={canResume(stale) ? '' : 'primary'} onClick={() => void completeRide(stale)}>{T.home.saveAndUpload}</button>
          {canResume(stale) && <button class="primary" onClick={() => resumeRide(stale)}>{T.home.resume}</button>}
        </div>
      )}
      {planError && <div class="notice error"><span class="grow">{planError}{plan && ` ${T.home.cachedPlan}`}</span></div>}
      {setup ? (
        <section class="empty">
          <h2>{T.home.connectTitle}</h2>
          <p>{T.home.connectText}</p>
          <button class="primary" onClick={() => go({ name: 'settings' })}>{T.home.openSettings}</button>
        </section>
      ) : (
        <div class="calendar" aria-busy={loading}>
          {Array.from({ length: 7 }, (_, i) => (
            <span class="weekday" key={i}>{dayOffset(monday + i).toLocaleDateString(locale, { weekday: 'short' })}</span>
          ))}
          {Array.from({ length: WEEKS * 7 }, (_, i) => {
            const offset = monday + i, day = dayOffset(offset), date = localDate(day);
            const list = plan?.workouts.filter(w => w.date === date) ?? [];
            const plain = plan?.unstructured.filter(w => w.date === date) ?? [];
            return (
              <section class={`day ${offset === 0 ? 'today' : offset < 0 ? 'past' : ''}`} key={date}
                aria-label={day.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}>
                <span class="date">{offset === 0 ? T.home.todayDate(day.getDate()) : day.getDate() === 1 ? day.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : T.home.date(day.getDate())}</span>
                <div class="day-list">
                  {list.map(w => <Card key={w.id} w={w} />)}
                  {plain.map(p => <p class="plain" key={p.name}>{p.name}<br />{T.home.notControllable}</p>)}
                  {offset === 0 && !list.length && !plain.length && <p class="plain">{plan ? T.home.noWorkout : T.home.loading}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
