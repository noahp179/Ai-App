import { useRef, useState } from 'react';
import type { WorkPhoto } from '../../shared';
import { api } from '../api';
import { Err, useAction, sure } from '../ui';

const KEYS = ['²', '³', '√', 'π', '±', '×', '÷', '≤', '≥', '≠', '°', '→', '^', '(', ')'];

/** A row of math symbols that types into the field the student was just in. */
export function MathKeys({ onKey }: { onKey: (symbol: string) => void }) {
  return (
    <div className="math-keys" role="toolbar" aria-label="Math symbols">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          // Keep the cursor in the answer box.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onKey(k)}
        >
          {k}
        </button>
      ))}
    </div>
  );
}

/** Inserts text at the cursor of an input or textarea and returns the new value and cursor position. */
export function insertAt(el: HTMLInputElement | HTMLTextAreaElement, text: string): { value: string; cursor: number } {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  return { value: el.value.slice(0, start) + text + el.value.slice(end), cursor: start + text.length };
}

/** Shrinks a photo in the browser so uploads stay small on school Wi-Fi. */
async function shrink(file: File, max = 1280): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That file is not a photo we can read.'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Photos of a student's working on paper for one question. */
export function PhotoWork({ assignmentId, questionId, photos, editable, onChange }: { assignmentId: string; questionId: string; photos: WorkPhoto[]; editable: boolean; onChange: (p: WorkPhoto[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const a = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const mine = photos.filter((p) => p.questionId === questionId);
  if (!editable && !mine.length) return null;
  return (
    <div className="photo-work">
      {mine.length > 0 && (
        <div className="row wrap tight">
          {mine.map((p) => (
            <figure key={p.id} className="photo-thumb">
              <img src={p.dataUrl} alt="Photo of working" onClick={() => setOpen(p.dataUrl)} />
              {editable && (
                <button className="link danger small" onClick={() => sure('Remove this photo?', 'Remove photo', () => a.run(async () => (await api('DELETE', `/photos/${p.id}`), onChange(photos.filter((x) => x.id !== p.id)))))}>
                  Remove
                </button>
              )}
            </figure>
          ))}
        </div>
      )}
      {editable && mine.length < 3 && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void a.run(async () => {
                const dataUrl = await shrink(f);
                const p = await api<WorkPhoto>('POST', `/assignments/${assignmentId}/photos`, { questionId, dataUrl });
                onChange([...photos, p]);
              });
            }}
          />
          <button type="button" className="small-btn" disabled={a.busy} onClick={() => input.current?.click()}>
            {a.busy ? 'Uploading…' : mine.length ? 'Add another photo' : 'Add a photo of my working'}
          </button>
        </>
      )}
      <Err msg={a.error} />
      {open && (
        <div className="lightbox" onClick={() => setOpen(null)} role="dialog" aria-label="Photo of working">
          <img src={open} alt="Photo of working, full size" />
        </div>
      )}
    </div>
  );
}
