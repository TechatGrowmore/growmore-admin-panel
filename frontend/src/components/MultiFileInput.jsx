import { useState } from 'react';
import { compressImage } from '../utils/compressImage';

export const MAX_FILES = 5; // keep in sync with MAX_DOC_FILES in backend/routes/employees.js
const MAX_SIZE = 10 * 1024 * 1024;

// File picker for documents that may need several images (front & back, multiple pages).
// Files can be added in one go or one at a time. onChange receives a state updater: prev => next.
export default function MultiFileInput({ id, files = [], onChange, disabled = false, inputStyle }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const addFiles = async (e) => {
    const input = e.target;
    const picked = [...input.files];
    input.value = ''; // lets the same file be picked again after removing it
    if (!picked.length) return;
    setBusy(true); setError('');
    const ready = await Promise.all(picked.map(f => compressImage(f)));
    setBusy(false);

    const valid = ready.filter(f => f.size <= MAX_SIZE);
    const room = MAX_FILES - files.length;
    if (valid.length < ready.length) setError('Each file must be smaller than 10MB');
    else if (valid.length > room) setError(`You can upload up to ${MAX_FILES} files`);
    onChange((prev = []) => [...prev, ...valid].slice(0, MAX_FILES));
  };

  return (
    <div>
      <input id={id} type="file" multiple accept="image/*,application/pdf" onChange={addFiles}
        disabled={disabled || busy || files.length >= MAX_FILES} style={inputStyle} />
      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4 }}>
        {busy ? 'Preparing files...' : `You can add up to ${MAX_FILES} images or PDFs (${files.length} added)`}
      </div>
      {error && <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: 4 }}>{error}</div>}
      {files.map((f, i) => (
        <div key={`${f.name}-${i}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4, fontSize: '0.78rem' }}>
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i + 1}. {f.name}</span>
          <button type="button" disabled={disabled} aria-label={`Remove ${f.name}`}
            onClick={() => { setError(''); onChange((prev = []) => prev.filter((_, n) => n !== i)); }}
            style={{ border: 'none', background: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: '0.78rem' }}>✕</button>
        </div>
      ))}
    </div>
  );
}
