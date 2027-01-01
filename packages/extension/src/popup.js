import { appState } from './app.js';

const byId = (id) => document.getElementById(id);

async function refresh() {
  const app = await appState().catch(() => null);
  byId('status').dataset.state = app ? 'on' : 'off';
  const text = app ? `Connectee a LiveMemes ${app.version}` : 'LiveMemes ne repond pas';
  // role=status relit le texte a chaque ecriture, meme identique.
  if (byId('status-text').textContent !== text) byId('status-text').textContent = text;
  byId('how').hidden = !app;
  byId('fix').hidden = Boolean(app);
  // La petite fenetre se met a jour seule des que l'app est ouverte.
  setTimeout(refresh, 1500);
}

refresh();
