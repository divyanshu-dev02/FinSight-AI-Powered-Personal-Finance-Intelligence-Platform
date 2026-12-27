import { useState } from 'react';
import { modes, preference, selectQuality, type Quality } from '@/lib/quality';

export function QualitySelect() {
  const [quality, setQuality] = useState(preference);
  return (
    <div className="mb-6">
      <label className="split">
        Visual quality
        <select
          className="quality-picker"
          value={quality}
          onChange={(event) => {
            const next = event.target.value as Quality;
            setQuality(next);
            selectQuality(next);
          }}
        >
          {modes.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <p className="muted mt-2 text-sm">
        Performance turns off decorative motion. Reduced motion always takes priority.
      </p>
    </div>
  );
}
