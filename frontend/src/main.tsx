import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/main.css';
import { App } from './App';

function setPixelJinxFavicon() {
  const mascot = new Image();
  mascot.onload = () => {
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return;

    context.fillStyle = '#08080b';
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2 - 0.5, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = '#24212b';
    context.stroke();
    context.save();
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    context.clip();
    // Crop transparent margins so Jinx fills the browser's small favicon area.
    context.drawImage(mascot, 320, 110, 840, 840, 2, 2, size - 4, size - 4);
    context.restore();

    const link = document.querySelector<HTMLLinkElement>('#pixel-jinx-favicon');
    if (link) link.href = canvas.toDataURL('image/png');
  };
  mascot.src = '/images/pixel-jinx-mascot.png';
}

setPixelJinxFavicon();

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
