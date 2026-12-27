import { ChartColumn, FileCheck2, Goal, Sparkles, Wifi } from 'lucide-react';
import './wallet.css';

export default function WalletArt({ step }: { step: number }) {
  const Icon = [FileCheck2, ChartColumn, Sparkles][step] ?? FileCheck2;
  return (
    <div className="wallet-art" aria-hidden="true">
      <div className="orbit" />
      <div className="wallet-model" data-step={step}>
        <div className="wallet-back" />
        <div className="wallet-front">
          <svg viewBox="0 0 360 210" preserveAspectRatio="none">
            {Array.from({ length: 26 }, (_, i) => (
              <path
                key={i}
                d={`M -10 ${124 + i * 5} C 146 ${248 + i * 3} 212 ${-32 + i * 7} 380 ${71 + i * 6}`}
              />
            ))}
          </svg>
          <span className="wallet-name">
            <img width="28" height="28" src="/mark.svg" alt="" /> FinSight
          </span>
          <Wifi size={26} className="contactless" />
          <i className="wallet-chip" />
          <span className="wallet-mask">•••• •••• ••••</span>
        </div>
        <div className="art-note">
          <Icon size={22} />
          <span>{['Statement review', 'Cash flow', 'Ask Copilot'][step]}</span>
        </div>
        <div className="art-goal">
          <Goal size={26} />
          <span>Savings goals</span>
        </div>
      </div>
    </div>
  );
}
