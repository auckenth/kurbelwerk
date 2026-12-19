import { Cockpit } from './Cockpit';
import { Home } from './Home';
import { RideView, Rides } from './Rides';
import { SettingsView } from './SettingsView';
import { useApp } from './state';

export function Root() {
  const { screen, runner } = useApp();
  switch (screen.name) {
    case 'cockpit': return runner ? <Cockpit runner={runner} /> : <Home />;
    case 'ride': return <RideView id={screen.id} />;
    case 'rides': return <Rides />;
    case 'settings': return <SettingsView />;
    default: return <Home />;
  }
}
