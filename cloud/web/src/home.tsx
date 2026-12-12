import { createRoot } from 'react-dom/client';
import './shared/base.css';
import './home.css';
import { Logo } from './shared/Logo.tsx';

function Home() {
  return (
    <main className="home">
      <Logo className="home-logo" />
      <div className="home-links">
        <a href="/display" className="home-link tv">TV display<span>Open on the big screen</span></a>
        <a href="/admin" className="home-link admin">Admin<span>Races, videos, results &amp; live control</span></a>
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Home />);
