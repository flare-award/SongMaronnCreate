import { useEffect } from 'react';
import { useStore } from '../state/store';
import { HomeScreen } from './HomeScreen';
import { StudioScreen } from './StudioScreen';

export function App() {
  const screen = useStore((s) => s.screen);
  const toast = useStore((s) => s.toast);
  const init = useStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="app">
      {screen === 'home' ? <HomeScreen /> : <StudioScreen />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
